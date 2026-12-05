import type { PluginCommandRunResult } from "@astravia-org/plugin-sdk";
import { parseNameStatus } from "./parseLog";
import { enqueueSnapshot, enqueueWrite, getGitCommand, snapshotIndexCache } from "./runtime";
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
}

function git(root: string, args: string[], env?: Record<string, string>, timeoutMs?: number): Promise<PluginCommandRunResult> {
	return getGitCommand().run("git", args, { cwd: root, ...(env ? { env } : {}), ...(timeoutMs ? { timeoutMs } : {}) });
}

function failure(res: PluginCommandRunResult, what: string): Error {
	return new Error(res.stderr.trim() || `git ${what} failed (exit ${res.exitCode})`);
}

async function snapshotIndexFile(root: string): Promise<string> {
	const cache = snapshotIndexCache();
	const known = cache.get(root);
	if (known) return known;
	// The absolute git dir is per worktree, so linked worktrees keep separate
	// snapshot indexes instead of fighting over one lock.
	const res = await git(root, ["rev-parse", "--absolute-git-dir"]);
	if (res.exitCode !== 0) throw failure(res, "rev-parse");
	const path = `${res.stdout.trim()}/${SNAPSHOT_INDEX_NAME}`;
	cache.set(root, path);
	return path;
}

/** Record the working tree of `root` as a tree object and return its id. */
export function snapshotWorktree(root: string): Promise<string> {
	return enqueueSnapshot(async () => {
		const env = { GIT_INDEX_FILE: await snapshotIndexFile(root) };
		const add = await git(root, ["add", "-A", "--", "."], env, SNAPSHOT_TIMEOUT_MS);
		if (add.exitCode !== 0) throw failure(add, "add");
		const tree = await git(root, ["write-tree"], env, SNAPSHOT_TIMEOUT_MS);
		if (tree.exitCode !== 0) throw failure(tree, "write-tree");
		const id = tree.stdout.trim();
		if (!/^[0-9a-f]{40,64}$/.test(id)) throw new Error(`Unexpected git write-tree output: ${id}`);
		return id;
	});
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

/** Files that differ between two snapshots, with per-file line counts. */
export async function diffSnapshots(root: string, before: string, after: string): Promise<TurnFileChange[]> {
	if (before === after) return [];
	const base = ["-c", "core.quotePath=false", "diff-tree", "-r", "-z", "--find-renames", "--no-color"];
	const [names, stats] = await Promise.all([
		git(root, [...base, "--name-status", before, after]),
		git(root, [...base, "--numstat", before, after]),
	]);
	if (names.exitCode !== 0) throw failure(names, "diff-tree");
	if (stats.exitCode !== 0) throw failure(stats, "diff-tree");
	const counts = parseNumstatZ(stats.stdout);
	return parseNameStatus(names.stdout).map((entry) => {
		const c = counts.get(entry.path);
		return { ...entry, additions: c?.additions ?? 0, deletions: c?.deletions ?? 0, binary: c?.binary ?? false };
	});
}

/** Unified diff of one file between two snapshots (renames paired). */
export async function snapshotFileDiff(root: string, before: string, after: string, entry: ChangeEntry): Promise<string> {
	const paths = entry.origPath ? [entry.origPath, entry.path] : [entry.path];
	const res = await git(root, [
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
export async function pathsChangedSince(root: string, expected: string, paths: readonly string[]): Promise<string[]> {
	if (paths.length === 0) return [];
	const now = await snapshotWorktree(root);
	if (now === expected) return [];
	const res = await git(root, [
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

async function pathsInTree(root: string, tree: string, paths: readonly string[]): Promise<Set<string>> {
	const res = await git(root, ["--literal-pathspecs", "ls-tree", "-r", "-z", "--name-only", tree, "--", ...paths]);
	if (res.exitCode !== 0) throw failure(res, "ls-tree");
	return new Set(res.stdout.split("\0").filter(Boolean));
}

async function pathsInIndex(root: string, paths: readonly string[]): Promise<Set<string>> {
	const res = await git(root, ["--literal-pathspecs", "ls-files", "-z", "--", ...paths]);
	if (res.exitCode !== 0) throw failure(res, "ls-files");
	return new Set(res.stdout.split("\0").filter(Boolean));
}

async function runRaw(root: string, args: string[]): Promise<void> {
	const res = await getGitCommand().run("git", args, { cwd: root, timeoutMs: 60_000 });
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
export function applyTreeToPaths(root: string, tree: string, paths: readonly string[]): Promise<void> {
	return enqueueWrite(async () => {
		if (paths.length === 0) return;
		const present = await pathsInTree(root, tree, paths);
		const absent = paths.filter((path) => !present.has(path));
		const indexed = absent.length > 0 ? await pathsInIndex(root, absent) : new Set<string>();
		const restore = [...present, ...absent.filter((path) => indexed.has(path))];
		const untracked = absent.filter((path) => !indexed.has(path));
		if (restore.length > 0) await runRaw(root, ["--literal-pathspecs", "restore", `--source=${tree}`, "--worktree", "--", ...restore]);
		if (untracked.length > 0) await runRaw(root, ["--literal-pathspecs", "clean", "-f", "-q", "--", ...untracked]);
	});
}
