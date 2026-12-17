import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
	excludeNestedWorktrees,
	git,
	gitOk,
	locate,
	nestedWorktreesDir,
	notifyChanged,
	real,
	snapshotTree,
} from "./worktree-git.js";
import { isInside } from "./worktree-model.js";
import {
	type CreatedWorktree,
	forgetSnapshot,
	rememberCreatedWorktree,
	rememberSnapshot,
	snapshotForSessionCwd,
	type WorktreeSnapshot,
	worktreeSnapshotOf,
} from "./worktree-state.js";

/**
 * Snapshots of removed worktrees (openastravia/open-astravia#165): before
 * Astravia removes a worktree it made, everything in it — committed, uncommitted and
 * untracked, but not ignored — becomes a commit under `refs/astravia/snapshots/`.
 * A session that ran there can later bring the worktree back at the same path and
 * carry on. Ignored files (`.env`, dependencies) are not kept; the worktree setup
 * brings them back as it does for a new worktree.
 */

const SNAPSHOT_REF_PREFIX = "refs/astravia/snapshots/";

/** Snapshot commits are internal: they need an identity even where the user has none configured. */
const SNAPSHOT_IDENTITY = {
	GIT_AUTHOR_NAME: "Astravia",
	GIT_AUTHOR_EMAIL: "astravia@localhost",
	GIT_COMMITTER_NAME: "Astravia",
	GIT_COMMITTER_EMAIL: "astravia@localhost",
};

function snapshotRef(worktreePath: string): string {
	return `${SNAPSHOT_REF_PREFIX}${createHash("sha256").update(worktreePath).digest("hex").slice(0, 16)}`;
}

/**
 * Keep what the linked worktree at `worktreePath` holds, to restore it after it is
 * removed. Must run before removal. Replaces an earlier snapshot of the same path.
 */
export async function snapshotWorktree(worktreePath: string, created?: CreatedWorktree): Promise<WorktreeSnapshot> {
	const path = real(worktreePath);
	const checkout = await locate(path);
	if (!checkout || checkout.toplevel !== path || checkout.toplevel === checkout.main) {
		throw new Error(`Not a linked worktree: ${path}`);
	}
	const entry = checkout.entries.find((item) => item.path === path);
	const head = (await gitOk(path, ["rev-parse", "HEAD"])).trim();
	const temp = await mkdtemp(join(tmpdir(), "astravia-worktree-snapshot-"));
	try {
		const tree = await snapshotTree(path, temp);
		const commit = (
			await gitOk(path, ["commit-tree", tree, "-p", head, "-m", `Astravia snapshot of ${path}`], SNAPSHOT_IDENTITY)
		).trim();
		const ref = snapshotRef(path);
		await gitOk(checkout.main, ["update-ref", ref, commit]);
		const snapshot: WorktreeSnapshot = {
			repo: checkout.main,
			ref,
			commit,
			head,
			branch: entry?.branch ?? null,
			at: Date.now(),
			...(created ? { created } : {}),
		};
		rememberSnapshot(path, snapshot);
		return snapshot;
	} finally {
		await rm(temp, { recursive: true, force: true });
	}
}

/** A removed worktree a session can bring back, as the renderer shows it. */
export interface WorktreeSnapshotInfo {
	worktreePath: string;
	branch: string | null;
	at: number;
}

/** The snapshot of the removed worktree a session ran in; null when there is none or its repository is gone. */
export function describeWorktreeSnapshot(sessionCwd: string): WorktreeSnapshotInfo | null {
	const found = snapshotForSessionCwd(sessionCwd);
	if (!found || !existsSync(found.snapshot.repo)) return null;
	return { worktreePath: found.worktreePath, branch: found.snapshot.branch, at: found.snapshot.at };
}

/** Let go of a snapshot: nobody will restore it (its sessions were deleted). */
export async function discardWorktreeSnapshot(worktreePath: string): Promise<void> {
	const snapshot = worktreeSnapshotOf(worktreePath);
	if (!snapshot) return;
	if (existsSync(snapshot.repo)) await git(snapshot.repo, ["update-ref", "-d", snapshot.ref]);
	forgetSnapshot(worktreePath);
}

export interface RestoredWorktree {
	worktreePath: string;
	/** The branch it is on now; null when detached. */
	branch: string | null;
}

/**
 * Bring a removed worktree back at its old path, so the sessions that ran there
 * open as before. Its branch is checked out again when it still points where it
 * did (or recreated when it is gone); a branch that moved on, or is checked out
 * elsewhere, is left alone and the worktree goes on a new branch next to it.
 * Files come back as they were, as uncommitted changes.
 */
export async function restoreWorktreeSnapshot(worktreePath: string): Promise<RestoredWorktree> {
	const snapshot = worktreeSnapshotOf(worktreePath);
	if (!snapshot) throw new Error(`No snapshot of ${worktreePath}`);
	if (existsSync(worktreePath)) throw new Error(`Something is already at ${worktreePath}`);
	const checkout = await locate(snapshot.repo);
	if (!checkout) throw new Error(`The repository is gone: ${snapshot.repo}`);
	const plan = await checkoutPlan(checkout.main, snapshot, checkout.entries);
	if (!checkout.bareRepo && isInside(nestedWorktreesDir(checkout.main), worktreePath)) {
		await excludeNestedWorktrees(checkout.main);
	}
	await mkdir(dirname(worktreePath), { recursive: true });
	await gitOk(checkout.main, ["worktree", "add", ...plan.args(worktreePath)]);
	try {
		// Index and files to the snapshot, then the index back to HEAD: the changes are uncommitted again.
		await gitOk(worktreePath, ["read-tree", "-u", "--reset", `${snapshot.commit}^{tree}`]);
		await gitOk(worktreePath, ["reset", "-q"]);
	} catch (error) {
		await git(checkout.main, ["worktree", "remove", "--force", "--force", worktreePath]);
		throw error;
	}
	const path = real(worktreePath);
	if (plan.branch) {
		rememberCreatedWorktree(path, {
			repo: checkout.main,
			branch: plan.branch,
			startCommit: snapshot.created?.startCommit ?? snapshot.head,
			createdBranch: plan.createdBranch,
			...(snapshot.created?.pullRequest !== undefined ? { pullRequest: snapshot.created.pullRequest } : {}),
		});
	}
	await git(checkout.main, ["update-ref", "-d", snapshot.ref]);
	forgetSnapshot(worktreePath);
	notifyChanged();
	return { worktreePath: path, branch: plan.branch };
}

interface CheckoutPlan {
	branch: string | null;
	/** Astravia made the branch it ends up on (now or when it first created the worktree). */
	createdBranch: boolean;
	args(path: string): string[];
}

async function checkoutPlan(
	main: string,
	snapshot: WorktreeSnapshot,
	entries: ReadonlyArray<{ branch: string | null }>,
): Promise<CheckoutPlan> {
	const { branch, head } = snapshot;
	if (!branch) return { branch: null, createdBranch: false, args: (path) => ["--detach", path, head] };
	const tip = await git(main, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}^{commit}`]);
	if (tip.code !== 0) {
		return { branch, createdBranch: true, args: (path) => ["-b", branch, path, head] };
	}
	const busy = entries.some((entry) => entry.branch === branch);
	if (!busy && tip.stdout.trim() === head) {
		return { branch, createdBranch: snapshot.created?.createdBranch ?? false, args: (path) => [path, branch] };
	}
	const taken = new Set((await gitOk(main, ["for-each-ref", "--format=%(refname:short)", "refs/heads"])).split("\n"));
	let next = `${branch}-restored`;
	for (let n = 2; taken.has(next); n++) next = `${branch}-restored-${n}`;
	return { branch: next, createdBranch: true, args: (path) => ["-b", next, path, head] };
}
