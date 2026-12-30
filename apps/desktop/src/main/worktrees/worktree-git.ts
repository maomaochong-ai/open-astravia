import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { appendFile, copyFile, mkdir, readFile, realpath, stat, utimes } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { NESTED_WORKTREES_DIR } from "../../shared/worktrees-ipc.js";
import { isInside, parseWorktreeList, repoDirName, type WorktreeEntry } from "./worktree-model.js";
import { worktreesRoot } from "./worktree-state.js";

/**
 * Git plumbing shared by the worktree features : running git, finding
 * the checkout a directory is in, and capturing a worktree's files as a tree.
 */

const GIT_TIMEOUT_MS = 60_000;

type WorktreesChangedListener = () => void;
const changeListeners = new Set<WorktreesChangedListener>();

/** A worktree was created, removed or had its branch renamed; open views list them again. */
export function onWorktreesChanged(listener: WorktreesChangedListener): () => void {
	changeListeners.add(listener);
	return () => {
		changeListeners.delete(listener);
	};
}

export function notifyChanged(): void {
	for (const listener of changeListeners) {
		try {
			listener();
		} catch {
			// A view failing to refresh must not fail the git operation that already happened.
		}
	}
}

export interface GitResult<T extends string | Buffer = string> {
	code: number;
	stdout: T;
	stderr: string;
}

export function git(cwd: string, args: readonly string[], env?: NodeJS.ProcessEnv): Promise<GitResult>;
export function git(
	cwd: string,
	args: readonly string[],
	env: NodeJS.ProcessEnv | undefined,
	raw: true,
): Promise<GitResult<Buffer>>;
export function git(
	cwd: string,
	args: readonly string[],
	env?: NodeJS.ProcessEnv,
	raw?: true,
): Promise<GitResult<string | Buffer>> {
	return new Promise((done) => {
		execFile(
			"git",
			[...args],
			{
				cwd,
				env: { ...process.env, ...env, GIT_TERMINAL_PROMPT: "0" },
				encoding: raw ? "buffer" : "utf8",
				maxBuffer: 512 * 1024 * 1024,
				timeout: GIT_TIMEOUT_MS,
				windowsHide: true,
			},
			(error, stdout, stderr) => {
				const failure = error as (NodeJS.ErrnoException & { code?: number | string }) | null;
				done({
					code: failure ? (typeof failure.code === "number" ? failure.code : 1) : 0,
					stdout: stdout as string | Buffer,
					stderr: String(stderr ?? ""),
				});
			},
		);
	});
}

/**
 * Git reports real paths; `~/.astravia` or a temp directory may sit behind a symlink.
 * The native lookup also expands Windows short names (`RUNNER~1`) and corrects letter
 * case, as Git does; the plain one keeps both, and such a path never matches Git's.
 */
export function real(path: string): string {
	try {
		return realpathSync.native(path);
	} catch {
		return resolve(path);
	}
}

/** The worktrees folder inside the repository whose main checkout is `main`. */
export function nestedWorktreesDir(main: string): string {
	return join(main, ...NESTED_WORKTREES_DIR.split("/"));
}

/**
 * Where Astravia creates this repository's worktrees: inside its main checkout. A bare
 * repository has none (`main` is then just one of the user's worktrees, which may go
 * away and take nested ones with it), so its worktrees go to the shared folder.
 */
export function newWorktreesDir(checkout: Checkout): string {
	return checkout.bareRepo
		? join(real(worktreesRoot()), repoDirName(checkout.bareRepo))
		: nestedWorktreesDir(checkout.main);
}

/**
 * Keep the repository's worktrees folder out of its own `git status` and `git add`,
 * through `info/exclude` rather than `.gitignore`: nothing for the user to commit.
 */
export async function excludeNestedWorktrees(main: string): Promise<void> {
	const file = resolve(main, (await gitOk(main, ["rev-parse", "--git-path", "info/exclude"])).trim());
	const pattern = `/${NESTED_WORKTREES_DIR}/`;
	const current = (await readIfExists(file))?.toString("utf8") ?? "";
	if (current.split(/\r?\n/).some((line) => line.trim() === pattern)) return;
	await mkdir(dirname(file), { recursive: true });
	await appendFile(file, `${current === "" || current.endsWith("\n") ? "" : "\n"}${pattern}\n`);
}

/** Created by Astravia: in the repository's worktrees folder, or the shared one earlier versions used. */
export function isManagedWorktree(path: string, main: string): boolean {
	return isInside(nestedWorktreesDir(main), path) || isInside(real(worktreesRoot()), path);
}

/**
 * 把 git 的 stderr 收敛成一条可读错误：进度输出（Updating files: 12% ... 等）
 * 按回车拆段丢弃，只保留真正的失败原因并限制长度，避免大仓库把整段进度塞进对话框。
 */
export function conciseGitError(stderr: string, fallback: string): string {
	const lines = stderr
		.replace(/\r/g, "\n")
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean)
		.filter(
			(line) =>
				!/^(Updating files|Receiving objects|Resolving deltas|Counting objects|Compressing objects|Writing objects|Checking out files|Preparing worktree|Enumerating objects|Unpacking objects):\s/i.test(
					line,
				) && !/\d+%\s*\(\d+\/\d+\)/.test(line),
		);
	const text = lines.join("\n").trim();
	if (!text) return fallback;
	return text.length > 400 ? `${text.slice(0, 397)}…` : text;
}

export async function gitOk(cwd: string, args: readonly string[], env?: NodeJS.ProcessEnv): Promise<string> {
	const result = await git(cwd, args, env);
	if (result.code !== 0) throw new Error(conciseGitError(result.stderr, `git ${args[0]} failed`));
	return result.stdout;
}

export interface Checkout {
	realProject: string;
	toplevel: string;
	/** The repository's main worktree: the first `git worktree list` entry. */
	main: string;
	entries: WorktreeEntry[];
	/** The bare repository the worktrees belong to; null when it has a main checkout. */
	bareRepo: string | null;
}

export async function locate(projectCwd: string, options?: { prune?: boolean }): Promise<Checkout | null> {
	let realProject: string;
	try {
		realProject = await realpath(projectCwd);
	} catch {
		return null;
	}
	const top = await git(realProject, ["rev-parse", "--show-toplevel"]);
	if (top.code !== 0) return null;
	const toplevel = resolve(top.stdout.trim());
	if (options?.prune !== false) await git(toplevel, ["worktree", "prune"]);
	const list = await git(toplevel, ["worktree", "list", "--porcelain"]);
	if (list.code !== 0) return null;
	const listed = parseWorktreeList(list.stdout);
	const bare = listed.find((entry) => entry.bare);
	const entries = listed
		.filter((entry) => !entry.bare && !entry.prunable)
		.map((entry) => ({ ...entry, path: real(entry.path) }));
	const main = entries[0]?.path;
	if (!main) return null;
	return { realProject, toplevel: real(toplevel), main, entries, bareRepo: bare ? real(bare.path) : null };
}

export function contentId(content: Buffer | null): string | null {
	return content ? createHash("sha1").update(content).digest("hex") : null;
}

export async function readIfExists(path: string): Promise<Buffer | null> {
	try {
		return await readFile(path);
	} catch {
		return null;
	}
}

/**
 * The worktree as it is now, uncommitted and untracked files included, as a tree.
 * A copy of its index keeps git's stat cache, so this is not a full rehash.
 */
export async function snapshotTree(worktree: string, temp: string): Promise<string> {
	const index = join(temp, "index");
	const realIndex = resolve(worktree, (await gitOk(worktree, ["rev-parse", "--git-path", "index"])).trim());
	if (existsSync(realIndex)) {
		await copyFile(realIndex, index);
		// Keep the index's own mtime. Git trusts cached stat data only for files older
		// than the index; a copy stamped "now" hides a same-size edit made in the same
		// second as the checkout.
		const { atime, mtime } = await stat(realIndex);
		await utimes(index, atime, mtime);
	}
	const env = { GIT_INDEX_FILE: index };
	await gitOk(worktree, ["add", "-A"], env);
	return (await gitOk(worktree, ["write-tree"], env)).trim();
}
