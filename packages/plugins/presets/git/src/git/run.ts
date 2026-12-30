import type { PluginCommandRunResult } from "@astravia-org/plugin-sdk";
import { enqueueWrite, getGitCommand } from "./runtime";
import type { ChangeEntry, ChangeSection } from "./types";
import { parseNumstatZ } from "./turnSnapshot";
import { rebaseOntoWorkspace } from "./workspacePath";

/** Max git processes in flight for a per-file fan-out (one `git diff` each). */
const FANOUT_CONCURRENCY = 8;

/**
 * Untracked files to line-count in {@link diffStat}. Each one costs a `git diff
 * --no-index` process, and `--no-index` takes exactly two paths so there is no
 * batch form; a repo without a `.gitignore` (node_modules checked in) would
 * otherwise spawn thousands of processes on every refresh. Past the cap the
 * total is reported as approximate.
 */
const UNTRACKED_STAT_LIMIT = 50;

function git(
	cwd: string,
	args: string[],
	options?: { env?: Record<string, string> },
): Promise<PluginCommandRunResult> {
	return getGitCommand().run("git", args, { cwd, ...options });
}

/** Private index file inside the worktree's git dir used to diff untracked directory symlinks. */
const UNTRACKED_DIFF_INDEX_NAME = "astravia-untracked-diff.index";

let untrackedDiffQueue: Promise<void> = Promise.resolve();

function enqueueUntrackedDiff<T>(task: () => Promise<T>): Promise<T> {
	const result = untrackedDiffQueue.then(task, task);
	untrackedDiffQueue = result.then(
		() => undefined,
		() => undefined,
	);
	return result;
}

/**
 * Fallback for untracked directory symlinks: `git diff --no-index -- /dev/null <path>`
 * dereferences `<path>` as a directory and fails with exit code 1 and empty stdout.
 * Staging the path into a private index lets git emit the real `120000` symlink patch
 * without touching the repository's own index.
 */
function untrackedSymlinkDiff(root: string, path: string): Promise<string> {
	return enqueueUntrackedDiff(async () => {
		const dirRes = await git(root, ["rev-parse", "--absolute-git-dir"]);
		if (dirRes.exitCode !== 0) return "";
		const gitDir = dirRes.stdout.trim();
		if (!gitDir) return "";
		const env = { GIT_INDEX_FILE: `${gitDir}/${UNTRACKED_DIFF_INDEX_NAME}` };
		try {
			const reset = await git(root, ["read-tree", "--empty"], { env });
			if (reset.exitCode !== 0) return "";
			const add = await git(root, ["add", "--", path], { env });
			if (add.exitCode !== 0) return "";
			const diff = await git(root, ["diff", "--cached", "--", path], { env });
			return diff.exitCode === 0 || diff.exitCode === 1 ? diff.stdout : "";
		} finally {
			await git(root, ["read-tree", "--empty"], { env }).catch(() => undefined);
		}
	});
}

/** `Promise.all(items.map(fn))` with a ceiling on how many run at once. */
async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
	const out = new Array<R>(items.length);
	let next = 0;
	const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
		for (;;) {
			const index = next++;
			if (index >= items.length) return;
			out[index] = await fn(items[index] as T);
		}
	});
	await Promise.all(workers);
	return out;
}

/** Resolve the working tree root for a directory, or null when it is not a repo. */
export async function resolveRepoRoot(cwd: string): Promise<string | null> {
	try {
		const res = await git(cwd, ["rev-parse", "--show-toplevel"]);
		if (res.exitCode === 0 && res.stdout.trim().length > 0) return rebaseOntoWorkspace(cwd, res.stdout.trim());
		return null;
	} catch {
		return null;
	}
}

/**
 * 仓库根 + 该目录在仓库内的相对前缀。文件树的标记要按「工作区根」拼路径，而 git 只给
 * 仓库相对路径，两者未必是同一个目录。`--show-prefix` 由 git 自己算，因此软链接、
 * Windows 短名这类两边写法不同的情况也不会错位。
 */
export async function resolveRepoAnchor(cwd: string): Promise<{ root: string; prefix: string } | null> {
	try {
		const res = await git(cwd, ["rev-parse", "--show-toplevel", "--show-prefix"]);
		if (res.exitCode !== 0) return null;
		const [root = "", prefix = ""] = res.stdout.split("\n");
		if (root.trim().length === 0) return null;
		return { root: rebaseOntoWorkspace(cwd, root.trim()), prefix: prefix.trim() };
	} catch {
		return null;
	}
}

/**
 * 一次 `git status` 里最多逐条列出的未跟踪文件数。
 *
 * 没被 `.gitignore` 忽略的依赖目录（拉取后残留的 `node_modules` 等）能让
 * `--untracked-files=all` 返回数万条记录；面板会为每一条渲染列表行和差异段，
 * 把这些东西全画出来会卡死渲染进程。超过上限就退回 git 的目录折叠模式，
 * 每个未跟踪目录只占一行，仍然可以整体暂存、忽略或丢弃。
 */
export const MAX_UNTRACKED_FILES = 1000;

/** 是否已经超过未跟踪文件数上限；命中即返回，不扫完整个输出。 */
function exceedsUntrackedLimit(raw: string, limit: number): boolean {
	let count = 0;
	let start = 0;
	while (start < raw.length) {
		const end = raw.indexOf("\0", start);
		const stop = end === -1 ? raw.length : end;
		const kind = raw.charCodeAt(start);
		if (kind === 50 /* "2": rename/copy，下一段是原路径 */) {
			if (end === -1) break;
			const origEnd = raw.indexOf("\0", end + 1);
			if (origEnd === -1) break;
			start = origEnd + 1;
			continue;
		}
		if (kind === 63 /* "?" */ && raw.charCodeAt(start + 1) === 32) {
			count += 1;
			if (count > limit) return true;
		}
		start = stop + 1;
	}
	return false;
}

function statusWithUntrackedMode(root: string, mode: "all" | "normal"): Promise<PluginCommandRunResult> {
	return git(root, ["status", "--porcelain=v2", "-z", `--untracked-files=${mode}`]);
}

/** Raw `git status --porcelain=v2 -z` output (working tree + index + untracked). */
export async function statusPorcelain(root: string): Promise<string> {
	let full: PluginCommandRunResult;
	try {
		full = await statusWithUntrackedMode(root, "all");
	} catch (error) {
		// 宿主会截断超限的命令输出（10MB）。未跟踪文件极多时别让整块面板报错，
		// 改用目录折叠再拿一次状态。
		const collapsed = await statusWithUntrackedMode(root, "normal").catch(() => null);
		if (collapsed?.exitCode === 0) return collapsed.stdout;
		throw error;
	}
	if (full.exitCode !== 0) {
		throw new Error(full.stderr.trim() || `git status failed (exit ${full.exitCode})`);
	}
	if (!exceedsUntrackedLimit(full.stdout, MAX_UNTRACKED_FILES)) return full.stdout;
	const collapsed = await statusWithUntrackedMode(root, "normal");
	return collapsed.exitCode === 0 ? collapsed.stdout : full.stdout;
}

/** Initialize a repository at the given directory. */
export function initRepo(cwd: string): Promise<void> {
	return enqueueWrite(async () => {
		const res = await git(cwd, ["init"]);
		if (res.exitCode !== 0) {
			throw new Error(res.stderr.trim() || `git init failed (exit ${res.exitCode})`);
		}
	});
}

/**
 * Unified diff text for one changed file, scoped to the section it was selected
 * in: the staged list diffs the index against HEAD (`--cached`), the unstaged
 * list diffs the worktree against the index. Showing `diff HEAD` for both would
 * misreport what staging or discarding is about to act on.
 *
 * Untracked files are synthesized as an addition via `--no-index`; conflicts get
 * the worktree diff, which carries git's `<<<<<<<` markers.
 */
export async function fileDiff(root: string, entry: ChangeEntry, section: ChangeSection): Promise<string> {
	if (entry.code === "U") {
		// --no-index: 0 = identical, 1 = differs (the normal case), >1 = real error.
		const res = await git(root, ["diff", "--no-index", "--", "/dev/null", entry.path]);
		if (res.exitCode !== 0 && res.exitCode !== 1) {
			throw new Error(res.stderr.trim() || `git diff failed (exit ${res.exitCode})`);
		}
		if (res.stdout.length === 0 && res.stderr.trim().length > 0) {
			return untrackedSymlinkDiff(root, entry.path);
		}
		return res.stdout;
	}
	// Renames: pass both paths so git pairs them instead of showing a lone add.
	const paths = entry.origPath ? [entry.origPath, entry.path] : [entry.path];
	const args = section === "staged" ? ["diff", "--cached", "--", ...paths] : ["diff", "--", ...paths];
	const res = await git(root, args);
	if (res.exitCode === 0 || res.exitCode === 1) return res.stdout;
	throw new Error(res.stderr.trim() || `git diff failed (exit ${res.exitCode})`);
}

/** Current branch name, or null on a detached HEAD / unborn branch. */
export async function currentBranch(root: string): Promise<string | null> {
	const res = await git(root, ["branch", "--show-current"]);
	if (res.exitCode !== 0) return null;
	const name = res.stdout.trim();
	return name.length > 0 ? name : null;
}

/**
 * Whether the current branch has an upstream configured.
 *
 * Distinct from {@link aheadBehind} returning null, which also covers plain
 * failures — pushing needs to know specifically that the branch was never
 * published, so it can offer `--set-upstream` instead of failing with git's
 * "has no upstream branch" error.
 */
export async function hasUpstream(root: string): Promise<boolean> {
	const res = await git(root, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"]);
	return res.exitCode === 0 && res.stdout.trim().length > 0;
}

/** Remote to publish a new branch to: `origin` when present, else the first one. */
export async function defaultRemote(root: string): Promise<string | null> {
	const res = await git(root, ["remote"]);
	if (res.exitCode !== 0) return null;
	const remotes = res.stdout
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean);
	if (remotes.length === 0) return null;
	return remotes.includes("origin") ? "origin" : (remotes[0] as string);
}

/** Commits the upstream is ahead/behind by, or null when there is no upstream. */
export async function aheadBehind(root: string): Promise<{ ahead: number; behind: number } | null> {
	const res = await git(root, ["rev-list", "--left-right", "--count", "@{upstream}...HEAD"]);
	if (res.exitCode !== 0) return null;
	const [behind, ahead] = res.stdout.trim().split(/\s+/).map(Number);
	if (!Number.isFinite(ahead) || !Number.isFinite(behind)) return null;
	return { ahead, behind };
}

/** Sum the +/- columns of `--numstat` output (binary rows show "-" and are skipped). */
function sumNumstat(out: string, addsOnly = false): { a: number; d: number } {
	let a = 0;
	let d = 0;
	for (const line of out.split("\n")) {
		if (!line.trim()) continue;
		const parts = line.split("\t");
		if (parts.length < 2) continue;
		const na = Number(parts[0]);
		const nd = Number(parts[1]);
		if (Number.isFinite(na)) a += na;
		if (!addsOnly && Number.isFinite(nd)) d += nd;
	}
	return { a, d };
}

/**
 * Added/deleted line totals across all uncommitted changes, including untracked
 * files. `untrackedTruncated` marks the totals as a lower bound: more untracked
 * files existed than {@link UNTRACKED_STAT_LIMIT} allowed us to count.
 */
export async function diffStat(root: string): Promise<{ additions: number; deletions: number; untrackedTruncated: boolean }> {
	let additions = 0;
	let deletions = 0;

	const head = await git(root, ["diff", "HEAD", "--numstat"]);
	if (head.exitCode === 0) {
		const s = sumNumstat(head.stdout);
		additions += s.a;
		deletions += s.d;
	} else {
		// No HEAD yet: combine staged + unstaged.
		const cached = sumNumstat((await git(root, ["diff", "--cached", "--numstat"])).stdout);
		const unstaged = sumNumstat((await git(root, ["diff", "--numstat"])).stdout);
		additions += cached.a + unstaged.a;
		deletions += cached.d + unstaged.d;
	}

	// Untracked files: every line counts as an addition (one --no-index diff each),
	// capped and rate-limited — see UNTRACKED_STAT_LIMIT.
	const others = await git(root, ["ls-files", "--others", "--exclude-standard", "-z"]);
	const files = others.stdout.split("\0").filter(Boolean);
	const counted = files.slice(0, UNTRACKED_STAT_LIMIT);
	const adds = await mapLimit(counted, FANOUT_CONCURRENCY, (f) =>
		git(root, ["diff", "--no-index", "--numstat", "--", "/dev/null", f])
			.then((r) => sumNumstat(r.stdout, true).a)
			.catch(() => 0),
	);
	additions += adds.reduce((sum, n) => sum + n, 0);

	return { additions, deletions, untrackedTruncated: files.length > counted.length };
}


/**
 * 指定条目的增删行数：把本轮真正变过的文件挑出来只 diff 它们。
 *
 * 全量 {@link diffStat} 算的是工作区总账，用在「本轮改了什么」上会把上一轮的改动
 * 也算进去；这里按路径逐个取 numstat。未跟踪文件没有 HEAD 版本，改用 --no-index
 * 与 /dev/null 对比，每行都算新增——与 {@link diffStat} 的处理一致。
 */
export async function diffStatForEntries(
	root: string,
	entries: readonly ChangeEntry[],
): Promise<{ additions: number; deletions: number }> {
	let additions = 0;
	let deletions = 0;
	if (entries.length === 0) return { additions, deletions };

	// 未跟踪文件在 porcelain 里是 `??`，`mapCode` 已把它归成 "A"，并且没有 origPath；
	// 它们没有 HEAD 版本，走 `git diff HEAD` 会报 untracked，必须单独数。
	const isUntracked = (entry: ChangeEntry): boolean => entry.code === "A" && entry.origPath === undefined;
	const untracked = entries.filter(isUntracked).map((entry) => entry.path);
	const tracked = entries.filter((entry) => !isUntracked(entry)).map((entry) => entry.path);

	if (tracked.length > 0) {
		// 一次传全部路径：git 会在一次调用里逐个输出，比每文件一次快得多。
		const result = await git(root, ["diff", "HEAD", "--numstat", "--", ...tracked]);
		if (result.exitCode === 0) {
			const s = sumNumstat(result.stdout);
			additions += s.a;
			deletions += s.d;
		}
	}

	if (untracked.length > 0) {
		const counted = untracked.slice(0, UNTRACKED_STAT_LIMIT);
		const adds = await mapLimit(counted, FANOUT_CONCURRENCY, (f) =>
			git(root, ["diff", "--no-index", "--numstat", "--", "/dev/null", f])
				.then((r) => sumNumstat(r.stdout, true).a)
				.catch(() => 0),
		);
		additions += adds.reduce((sum, n) => sum + n, 0);
	}

	return { additions, deletions };
}
export interface FileLineCounts {
	additions: number;
	deletions: number;
}

/** Key of a file's line counts: the same path can be changed on both sides, each with its own numbers. */
export function lineCountKey(section: ChangeSection, path: string): string {
	return `${section}:${path}`;
}

/**
 * Line counts of every staged and unstaged file, in two git calls whatever the
 * number of files. Untracked, conflicting and binary files have none.
 */
export async function fileLineCounts(root: string): Promise<Map<string, FileLineCounts>> {
	const out = new Map<string, FileLineCounts>();
	const sides = [
		["staged", ["diff", "--cached", "--numstat", "-z"]],
		["unstaged", ["diff", "--numstat", "-z"]],
	] as const;
	await Promise.all(
		sides.map(async ([section, args]) => {
			const res = await git(root, [...args]);
			if (res.exitCode !== 0) return;
			for (const [path, counts] of parseNumstatZ(res.stdout)) {
				if (!counts.binary) out.set(lineCountKey(section, path), { additions: counts.additions, deletions: counts.deletions });
			}
		}),
	);
	return out;
}

/**
 * Run a mutating git command. NOT queued — callers inside an {@link enqueueWrite}
 * task must use this one, since enqueuing from within a queued task would wait
 * on the chain that is itself waiting on that task.
 */
async function runGitRaw(root: string, args: string[]): Promise<void> {
	const res = await getGitCommand().run("git", args, { cwd: root, timeoutMs: 60_000 });
	if (res.exitCode !== 0) throw new Error(res.stderr.trim() || `git ${args[0]} failed (exit ${res.exitCode})`);
}

/** Run a mutating git command, serialized against every other write. */
function runGit(root: string, args: string[]): Promise<void> {
	return enqueueWrite(() => runGitRaw(root, args));
}

/** Fetch from all remotes. */
export function gitFetch(root: string): Promise<void> {
	return runGit(root, ["fetch", "--all"]);
}

/** Pull the current branch (honors the user's pull config, never opens an editor). */
export function gitPull(root: string): Promise<void> {
	return runGit(root, ["pull", "--no-edit"]);
}

/** Push the current branch (requires an upstream; see {@link gitPublishBranch}). */
export function gitPush(root: string): Promise<void> {
	return runGit(root, ["push"]);
}

/**
 * Publish a branch that has no upstream: `push -u <remote> <branch>`.
 *
 * Kept separate from {@link gitPush} on purpose — `-u` writes the tracking
 * config into `.git/config`, so it is a persistent side effect the user
 * confirms rather than something we slip in on a failed push.
 */
export function gitPublishBranch(root: string, remote: string, branch: string): Promise<void> {
	return runGit(root, ["push", "-u", remote, branch]);
}

/** Sync = pull then push (push only if the pull succeeds), as one queued unit. */
export function gitSync(root: string): Promise<void> {
	return enqueueWrite(async () => {
		await runGitRaw(root, ["pull", "--no-edit"]);
		await runGitRaw(root, ["push"]);
	});
}

/**
 * Stage paths. Also the "mark as resolved" action for conflicts — git models
 * resolution as "the worktree content is now what I want in the index".
 */
export function stagePaths(root: string, paths: readonly string[]): Promise<void> {
	return runGit(root, ["add", "--", ...paths]);
}

/** Stage everything, including untracked files (`add -A`). */
export function stageAll(root: string): Promise<void> {
	return runGit(root, ["add", "-A"]);
}

/**
 * Unstage paths, keeping the worktree untouched.
 *
 * `restore --staged` needs HEAD to restore the index entry from, so a repo
 * without any commit falls back to `rm --cached`, which just drops the entry.
 */
export function unstagePaths(root: string, paths: readonly string[]): Promise<void> {
	return enqueueWrite(async () => {
		const res = await getGitCommand().run("git", ["restore", "--staged", "--", ...paths], { cwd: root, timeoutMs: 60_000 });
		if (res.exitCode === 0) return;
		await runGitRaw(root, ["rm", "--cached", "-q", "--", ...paths]);
	});
}

/** Unstage everything (index back to HEAD), keeping the worktree untouched. */
export function unstageAll(root: string): Promise<void> {
	return runGit(root, ["reset", "-q"]);
}

/**
 * Discard worktree changes. Destructive and unrecoverable — callers confirm
 * first.
 *
 * Tracked paths are restored from the index; untracked ones have no stored
 * content to restore, so they are removed with `clean -f` (git's own delete,
 * rather than us unlinking files behind its back).
 */
export function discardPaths(root: string, tracked: readonly string[], untracked: readonly string[]): Promise<void> {
	return enqueueWrite(async () => {
		if (tracked.length > 0) await runGitRaw(root, ["restore", "--", ...tracked]);
		if (untracked.length > 0) await runGitRaw(root, ["clean", "-f", "-q", "--", ...untracked]);
	});
}

/** Which side of a conflict to keep wholesale. */
export type ConflictSide = "ours" | "theirs";

/** Resolve conflicts by taking one side verbatim, then staging the result. */
export function resolveWithSide(root: string, side: ConflictSide, paths: readonly string[]): Promise<void> {
	return enqueueWrite(async () => {
		await runGitRaw(root, ["checkout", `--${side}`, "--", ...paths]);
		await runGitRaw(root, ["add", "--", ...paths]);
	});
}

/**
 * Commit timeout. Far longer than other commands because `git commit` runs the
 * repository's pre-commit hook, and a monorepo's lint/typecheck hook routinely
 * takes minutes — the honest fix is to wait for it, never `--no-verify`.
 */
const COMMIT_TIMEOUT_MS = 600_000;

export interface CommitOptions {
	/** Stage every change first (`add -A`), for the empty-index shortcut. */
	stageAll?: boolean;
	/** Rewrite the previous commit instead of creating a new one. */
	amend?: boolean;
}

/**
 * Create (or amend) a commit, as one queued unit so nothing slips between the
 * optional `add -A` and the commit itself.
 *
 * The message goes through a single `-m`: git treats it as the whole message
 * (first line as subject), and passing several `-m` values would silently insert
 * blank lines into what the user typed. Arguments never touch a shell, so
 * newlines, quotes and backticks are safe as-is.
 *
 * Failures reject with git's full stderr — a hook's output is the only thing the
 * user can act on, so it must not be truncated.
 */
export function gitCommit(root: string, message: string, options: CommitOptions = {}): Promise<void> {
	return enqueueWrite(async () => {
		if (options.stageAll) await runGitRaw(root, ["add", "-A"]);
		const args = ["commit", ...(options.amend ? ["--amend"] : []), "-m", message];
		const res = await getGitCommand().run("git", args, { cwd: root, timeoutMs: COMMIT_TIMEOUT_MS });
		if (res.exitCode === 0) return;
		const detail = [res.stderr, res.stdout].map((part) => part.trim()).filter(Boolean).join("\n\n");
		throw new Error(detail || `git commit failed (exit ${res.exitCode})`);
	});
}

/** Subject + body of HEAD, used to prefill the box when amending. */
export async function headCommitMessage(root: string): Promise<string> {
	const res = await git(root, ["log", "-1", "--pretty=%B"]);
	if (res.exitCode !== 0) return "";
	return res.stdout.replace(/\n+$/, "");
}

/**
 * Switch branches. No automatic stashing: git refuses when local changes would
 * be overwritten, and its own message is more accurate than anything we could
 * invent — silently moving the user's work into the stash is worse than an error.
 */
export function checkoutBranch(root: string, name: string): Promise<void> {
	return runGit(root, ["checkout", name]);
}

/** Create a branch at HEAD and switch to it. */
export function createBranch(root: string, name: string): Promise<void> {
	return runGit(root, ["checkout", "-b", name]);
}
