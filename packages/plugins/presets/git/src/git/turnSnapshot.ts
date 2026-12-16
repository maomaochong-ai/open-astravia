import { parseNameStatus } from "./parseLog";
import { enqueueSnapshot, enqueueWrite, snapshotIndexCache } from "./runtime";
import {
	assertShadowEnabled,
	disableShadowRepo,
	evictLargeFiles,
	gitFailure as failure,
	keepTree,
	listNewFiles,
	nestedRepoExcludes,
	pruneShadowRepo,
	SHADOW_PATHSPEC,
	SKIPPED_BLOB,
	ShadowRepoDisabled,
	type SnapshotRepo,
	snapshotGit,
} from "./snapshotRepo";
import type { ChangeEntry } from "./types";

/**
 * Turn snapshots: the content of the working tree (tracked + untracked, minus
 * ignored files) recorded as a git tree object at the start and end of a turn.
 *
 * The turn card used to diff two `git status` listings, which compares status
 * letters rather than content: a file that was already modified before the turn
 * and modified again by the agent stayed " M" and simply vanished from "this
 * turn". Two trees answer the real question — what bytes changed during the
 * turn — and also give an exact source to put a file back from.
 *
 * Snapshots are written through a private index file (`GIT_INDEX_FILE`), so the
 * user's staging area, branches and refs are never touched. The private index is
 * kept between snapshots, which lets git reuse its stat cache: only the first
 * snapshot of a repository hashes every file, later ones rehash what changed.
 *
 * 不是 Git 仓库的目录改用影子仓库（见 `snapshotRepo.ts`）。这里的每个函数都接收
 * 要用的存储，因此 diff、撤回与逐行留言对两者是同一套实现。
 */

/** Name of the private index file inside the repository's git dir. */
const SNAPSHOT_INDEX_NAME = "astravia-turn-snapshot.index";

/** A first snapshot of a big repository hashes everything; give it room. */
const SNAPSHOT_TIMEOUT_MS = 120_000;

/** One file changed during a turn, with its line counts between the two snapshots. */
export interface TurnFileChange extends ChangeEntry {
	additions: number;
	deletions: number;
	/** Git could not produce a text diff (images, archives …). */
	binary: boolean;
	/** 影子快照没收进来的大文件：内容未知，不能撤回。 */
	skipped?: boolean;
}

async function snapshotIndexFile(root: string): Promise<string> {
	const cache = snapshotIndexCache();
	const known = cache.get(root);
	if (known) return known;
	// The absolute git dir is per worktree, so linked worktrees keep separate
	// snapshot indexes instead of fighting over one lock.
	const res = await snapshotGit({ kind: "repo", root }, ["rev-parse", "--absolute-git-dir"]);
	if (res.exitCode !== 0) throw failure(res, "rev-parse");
	const path = `${res.stdout.trim()}/${SNAPSHOT_INDEX_NAME}`;
	cache.set(root, path);
	return path;
}

function treeId(stdout: string): string {
	const id = stdout.trim();
	if (!/^[0-9a-f]{40,64}$/.test(id)) throw new Error(`Unexpected git write-tree output: ${id}`);
	return id;
}

async function snapshotRepository(root: string): Promise<string> {
	const repo: SnapshotRepo = { kind: "repo", root };
	const env = { GIT_INDEX_FILE: await snapshotIndexFile(root) };
	const add = await snapshotGit(repo, ["add", "-A", "--", "."], { env, timeoutMs: SNAPSHOT_TIMEOUT_MS });
	if (add.exitCode !== 0) throw failure(add, "add");
	const tree = await snapshotGit(repo, ["write-tree"], { env, timeoutMs: SNAPSHOT_TIMEOUT_MS });
	if (tree.exitCode !== 0) throw failure(tree, "write-tree");
	return treeId(tree.stdout);
}

async function snapshotShadow(repo: SnapshotRepo & { kind: "shadow" }): Promise<string> {
	await assertShadowEnabled(repo);
	const added = await listNewFiles(repo, SNAPSHOT_TIMEOUT_MS);
	const add = await snapshotGit(repo, ["add", "-A", "--", ...SHADOW_PATHSPEC, ...nestedRepoExcludes(added.nestedRepos)], {
		timeoutMs: SNAPSHOT_TIMEOUT_MS,
	});
	// 超时被杀：目录慢到不足以每轮取一次快照。
	if (add.exitCode === null) throw await disableShadowRepo(repo);
	if (add.exitCode !== 0) throw failure(add, "add");
	const evicted = await evictLargeFiles(repo, added.files);
	// 占位 blob 只在真丢过文件时才需要写进对象库。
	const tree = await snapshotGit(repo, ["write-tree", "--missing-ok"]);
	if (tree.exitCode !== 0) throw failure(tree, "write-tree");
	const id = treeId(tree.stdout);
	await keepTree(repo, id);
	// 被丢掉的大文件内容已经在对象库里：现在就回收，而不是等两周。
	if (evicted) await snapshotGit(repo, ["prune", "--expire=now"]);
	return id;
}

/** Record the working tree as a tree object and return its id. */
export function snapshotWorktree(repo: SnapshotRepo): Promise<string> {
	return enqueueSnapshot(() => (repo.kind === "repo" ? snapshotRepository(repo.root) : snapshotShadow(repo)));
}

/**
 * Free a shadow repository of snapshots no longer needed (no-op for a Git
 * repository, whose own gc handles it). Queued with the snapshots so it never
 * sees a tree that is written but not yet pinned. Resolves to false when the
 * store grew too big and was switched off: `inUse` trees are then gone too.
 */
export async function releaseSnapshots(repo: SnapshotRepo, inUse: readonly string[]): Promise<boolean> {
	if (repo.kind !== "shadow") return true;
	try {
		await enqueueSnapshot(() => pruneShadowRepo(repo, new Set(inUse)));
		return true;
	} catch (error) {
		if (error instanceof ShadowRepoDisabled) return false;
		throw error;
	}
}

interface LineCounts {
	additions: number;
	deletions: number;
	binary: boolean;
}

/**
 * Parse `diff-tree --numstat -z`. A plain row is `A\tD\tpath\0`; a rename leaves
 * the path empty and follows with `old\0new\0`. Binary files report `-\t-`.
 * Keyed by the destination path, which is what name-status reports as `path`.
 */
export function parseNumstatZ(raw: string): Map<string, LineCounts> {
	const out = new Map<string, LineCounts>();
	const fields = raw.split("\0");
	for (let i = 0; i < fields.length; ) {
		const head = fields[i++];
		if (!head) continue;
		const [adds = "", dels = "", path = ""] = head.split("\t");
		let target = path;
		if (path === "") {
			i++; // original path of a rename
			target = fields[i++] ?? "";
		}
		if (!target) continue;
		const binary = adds === "-" || dels === "-";
		out.set(target, {
			additions: binary ? 0 : Number(adds) || 0,
			deletions: binary ? 0 : Number(dels) || 0,
			binary,
		});
	}
	return out;
}

/**
 * 两份快照里 blob 是大文件占位符的路径。只有影子快照会有占位符；项目里真有一个空文件，
 * 靠影子索引里占位符的 skip-worktree 标记区分。
 */
async function skippedPaths(repo: SnapshotRepo, paths: readonly string[]): Promise<Set<string>> {
	if (repo.kind !== "shadow" || paths.length === 0) return new Set();
	const res = await snapshotGit(repo, ["--literal-pathspecs", "-c", "core.quotePath=false", "ls-files", "-v", "-z", "--", ...paths]);
	if (res.exitCode !== 0) throw failure(res, "ls-files");
	return new Set(
		res.stdout
			.split("\0")
			.filter((line) => line.startsWith("S "))
			.map((line) => line.slice(2)),
	);
}

/**
 * Office 套装会在打开的文档旁留下锁文件：Word / Excel / PowerPoint 的属主文件
 * （`~$report.docx`）、Word 的自动保存临时文件（`~WRL0001.tmp`）与 LibreOffice 的
 * 锁文件（`.~lock.report.docx#`）。它们随文档的开关出现和消失，从来不是 agent 改的
 * 东西，因此不该出现在「本轮改了什么」里。
 */
export function isOfficeLockFile(path: string): boolean {
	const name = path.slice(path.lastIndexOf("/") + 1);
	return name.startsWith("~$") || /^~WR[LD]\d*\.tmp$/i.test(name) || (name.startsWith(".~lock.") && name.endsWith("#"));
}

/** Files that differ between two snapshots, with per-file line counts. */
export async function diffSnapshots(repo: SnapshotRepo, before: string, after: string): Promise<TurnFileChange[]> {
	if (before === after) return [];
	const base = ["-c", "core.quotePath=false", "diff-tree", "-r", "-z", "--find-renames", "--no-color"];
	const [names, stats, raw] = await Promise.all([
		snapshotGit(repo, [...base, "--name-status", before, after]),
		snapshotGit(repo, [...base, "--numstat", before, after]),
		repo.kind === "shadow" ? snapshotGit(repo, [...base, "--raw", "--no-renames", before, after]) : null,
	]);
	if (names.exitCode !== 0) throw failure(names, "diff-tree");
	if (stats.exitCode !== 0) throw failure(stats, "diff-tree");
	if (raw && raw.exitCode !== 0) throw failure(raw, "diff-tree");
	const counts = parseNumstatZ(stats.stdout);
	const skipped = raw ? await skippedPaths(repo, placeholderPaths(raw.stdout)) : new Set<string>();
	const changes = parseNameStatus(names.stdout).filter((entry) => !isOfficeLockFile(entry.path));
	return changes.map((entry) => {
		const c = counts.get(entry.path);
		const change: TurnFileChange = { ...entry, additions: c?.additions ?? 0, deletions: c?.deletions ?? 0, binary: c?.binary ?? false };
		return skipped.has(entry.path) ? { ...change, binary: true, skipped: true } : change;
	});
}

/**
 * Paths in `diff-tree --raw -z` output whose new blob is the placeholder. A row
 * is `:mode mode old new status\0path\0`.
 */
export function placeholderPaths(raw: string): string[] {
	const out: string[] = [];
	const fields = raw.split("\0");
	for (let i = 0; i + 1 < fields.length; i += 2) {
		const meta = fields[i] ?? "";
		const path = fields[i + 1] ?? "";
		const [, , , newBlob] = meta.split(" ");
		if (path && newBlob === SKIPPED_BLOB) out.push(path);
	}
	return out;
}

/** Unified diff of one file between two snapshots (renames paired). */
export async function snapshotFileDiff(repo: SnapshotRepo, before: string, after: string, entry: ChangeEntry): Promise<string> {
	const paths = entry.origPath ? [entry.origPath, entry.path] : [entry.path];
	const res = await snapshotGit(repo, [
		"--literal-pathspecs",
		"-c",
		"core.quotePath=false",
		"diff",
		"--no-color",
		"--find-renames",
		before,
		after,
		"--",
		...paths,
	]);
	if (res.exitCode !== 0 && res.exitCode !== 1) throw failure(res, "diff");
	return res.stdout;
}

/** Every path a change touches: renames involve both the old and the new name. */
export function touchedPaths(changes: readonly ChangeEntry[]): string[] {
	const out = new Set<string>();
	for (const change of changes) {
		out.add(change.path);
		if (change.origPath) out.add(change.origPath);
	}
	return [...out];
}

/** Paths among `paths` whose content now differs from `expected` (a snapshot tree). */
export async function pathsChangedSince(repo: SnapshotRepo, expected: string, paths: readonly string[]): Promise<string[]> {
	if (paths.length === 0) return [];
	const now = await snapshotWorktree(repo);
	if (now === expected) return [];
	const res = await snapshotGit(repo, [
		"--literal-pathspecs",
		"-c",
		"core.quotePath=false",
		"diff-tree",
		"-r",
		"-z",
		"--no-renames",
		"--name-only",
		expected,
		now,
		"--",
		...paths,
	]);
	if (res.exitCode !== 0) throw failure(res, "diff-tree");
	return res.stdout.split("\0").filter(Boolean);
}

async function pathsInTree(repo: SnapshotRepo, tree: string, paths: readonly string[]): Promise<Set<string>> {
	const res = await snapshotGit(repo, ["--literal-pathspecs", "ls-tree", "-r", "-z", "--name-only", tree, "--", ...paths]);
	if (res.exitCode !== 0) throw failure(res, "ls-tree");
	return new Set(res.stdout.split("\0").filter(Boolean));
}

async function pathsInIndex(repo: SnapshotRepo, paths: readonly string[]): Promise<Set<string>> {
	const res = await snapshotGit(repo, ["--literal-pathspecs", "ls-files", "-z", "--", ...paths]);
	if (res.exitCode !== 0) throw failure(res, "ls-files");
	return new Set(res.stdout.split("\0").filter(Boolean));
}

async function runRaw(repo: SnapshotRepo, args: string[]): Promise<void> {
	const res = await snapshotGit(repo, args, { timeoutMs: 60_000 });
	if (res.exitCode !== 0) throw failure(res, args[0] ?? "");
}

/**
 * Make the working-tree content of `paths` match `tree`: paths present in the
 * tree are written from it, paths absent from it are removed. Undo restores the
 * turn's starting snapshot; redo the turn's ending one.
 *
 * Only the working tree changes. `restore --worktree` leaves the index alone, so
 * whatever the user staged stays staged. Removal has two cases because git only
 * knows how to remove what it tracks: a path the index knows is removed by
 * restoring from a tree that lacks it, an untracked one through `clean`.
 */
export function applyTreeToPaths(repo: SnapshotRepo, tree: string, paths: readonly string[]): Promise<void> {
	// `restore` 会锁索引。Git 仓库里那是用户的索引，和其它写入共用；影子仓库里就是快照索引。
	const enqueue = repo.kind === "shadow" ? enqueueSnapshot : enqueueWrite;
	return enqueue(async () => {
		if (paths.length === 0) return;
		const present = await pathsInTree(repo, tree, paths);
		const absent = paths.filter((path) => !present.has(path));
		const indexed = absent.length > 0 ? await pathsInIndex(repo, absent) : new Set<string>();
		const restore = [...present, ...absent.filter((path) => indexed.has(path))];
		const untracked = absent.filter((path) => !indexed.has(path));
		if (restore.length > 0) await runRaw(repo, ["--literal-pathspecs", "restore", `--source=${tree}`, "--worktree", "--", ...restore]);
		if (untracked.length > 0) await runRaw(repo, ["--literal-pathspecs", "clean", "-f", "-q", "--", ...untracked]);
	});
}
