import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { WorktreeCleanupSettings } from "../../shared/worktrees-ipc.js";
import { getAppLogger } from "../logger.js";
import { isManagedWorktree, real } from "./worktree-git.js";
import { isInside } from "./worktree-model.js";
import { removeWorktree } from "./worktree-service.js";
import { createdWorktrees, projectOfWorktree } from "./worktree-state.js";

/**
 * Automatic cleanup of the worktrees Astravia made (openastravia/open-astravia#165),
 * so worktrees do not keep piling up. The user picks how many to keep per
 * repository and how long one may sit idle. A worktree with a running or pinned
 * session is never touched; every removal keeps a snapshot first, and its sessions
 * stay, so opening one brings the worktree back.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const FIRST_RUN_DELAY_MS = 2 * 60 * 1000;
const INTERVAL_MS = 60 * 60 * 1000;

const log = getAppLogger("worktrees");

/** A worktree Astravia made, as cleanup sees it. */
export interface CleanupCandidate {
	path: string;
	/** The repository's main checkout: the limit on how many to keep is per repository. */
	repo: string;
	/** Last time anything happened in it: a session's last message, or git touching its index. */
	lastActive: number;
	/** A session in it is running or pinned: never removed, though it counts toward the limit. */
	protected: boolean;
}

/** Which worktrees to remove: idle for too long, then the least recently used beyond the limit. */
export function planWorktreeCleanup(
	candidates: readonly CleanupCandidate[],
	policy: WorktreeCleanupSettings,
	now: number,
): string[] {
	const remove = new Set<string>();
	if (policy.idleDays !== null) {
		const cutoff = now - policy.idleDays * DAY_MS;
		for (const item of candidates) if (!item.protected && item.lastActive < cutoff) remove.add(item.path);
	}
	if (policy.maxKept !== null) {
		const byRepo = new Map<string, CleanupCandidate[]>();
		for (const item of candidates) {
			if (remove.has(item.path)) continue;
			byRepo.set(item.repo, [...(byRepo.get(item.repo) ?? []), item]);
		}
		for (const items of byRepo.values()) {
			const newestFirst = [...items].sort((a, b) => b.lastActive - a.lastActive);
			let kept = newestFirst.filter((item) => item.protected).length;
			for (const item of newestFirst) {
				if (item.protected) continue;
				if (kept < policy.maxKept) kept++;
				else remove.add(item.path);
			}
		}
	}
	return candidates.filter((item) => remove.has(item.path)).map((item) => item.path);
}

/** A session as the project's session list has it. */
export interface CleanupSession {
	path: string;
	cwd: string;
	modifiedAt: number;
}

export interface WorktreeCleanupDeps {
	policy(): Promise<WorktreeCleanupSettings>;
	/** The sessions listed under a project, those running in its worktrees included. */
	sessionsOf(projectCwd: string): Promise<readonly CleanupSession[]>;
	runningSessionPaths(): readonly string[];
	pinnedSessionPaths(): ReadonlySet<string>;
	now?(): number;
}

async function mtimeOf(path: string): Promise<number> {
	try {
		return (await stat(path)).mtimeMs;
	} catch {
		return 0;
	}
}

async function candidatesOf(deps: WorktreeCleanupDeps): Promise<CleanupCandidate[]> {
	const running = new Set(deps.runningSessionPaths());
	const pinned = deps.pinnedSessionPaths();
	const sessionsByProject = new Map<string, readonly CleanupSession[]>();
	const candidates: CleanupCandidate[] = [];
	for (const [rawPath, created] of createdWorktrees()) {
		const path = real(rawPath);
		if (!isManagedWorktree(path, real(created.repo)) || !existsSync(path)) continue;
		const project = projectOfWorktree(path);
		let sessions: readonly CleanupSession[] = [];
		if (project) {
			if (!sessionsByProject.has(project)) {
				sessionsByProject.set(project, await deps.sessionsOf(project).catch(() => []));
			}
			sessions = (sessionsByProject.get(project) ?? []).filter((session) => isInside(path, session.cwd));
		}
		const touched = Math.max(await mtimeOf(join(path, ".git")), await gitIndexMtime(path));
		candidates.push({
			path,
			repo: real(created.repo),
			lastActive: Math.max(touched, ...sessions.map((session) => session.modifiedAt)),
			protected: sessions.some((session) => running.has(session.path) || pinned.has(session.path)),
		});
	}
	return candidates;
}

/** A linked worktree's `.git` is a file pointing at its own git directory, whose index moves with git use. */
async function gitIndexMtime(worktree: string): Promise<number> {
	try {
		const pointer = (await readFile(join(worktree, ".git"), "utf8")).match(/^gitdir:\s*(.+)$/m)?.[1]?.trim();
		return pointer ? await mtimeOf(join(resolve(worktree, pointer), "index")) : 0;
	} catch {
		return 0;
	}
}

let running: Promise<string[]> | null = null;

/**
 * Remove the worktrees the policy says to, each with a snapshot. Returns the removed
 * paths. Does nothing while cleanup is off; a run in progress is shared, not repeated.
 */
export function runWorktreeAutoCleanup(deps: WorktreeCleanupDeps): Promise<string[]> {
	running ??= (async () => {
		const policy = await deps.policy();
		if (policy.maxKept === null && policy.idleDays === null) return [];
		const plan = planWorktreeCleanup(await candidatesOf(deps), policy, deps.now?.() ?? Date.now());
		const removed: string[] = [];
		for (const path of plan) {
			try {
				await removeWorktree(path, true, undefined, true);
				removed.push(path);
			} catch (error) {
				// A worktree that cannot be snapshotted stays: cleanup never loses changes to save space.
				log.warn("worktree auto cleanup skipped a worktree", { path, error: String(error) });
			}
		}
		if (removed.length > 0) log.info("worktree auto cleanup removed worktrees", { count: removed.length });
		return removed;
	})().finally(() => {
		running = null;
	});
	return running;
}

/** Run cleanup a little after start-up and then every hour. Returns a stop function. */
export function startWorktreeAutoCleanup(deps: WorktreeCleanupDeps): () => void {
	const run = (): void => {
		void runWorktreeAutoCleanup(deps).catch((error: unknown) =>
			log.warn("worktree auto cleanup failed", { error: String(error) }),
		);
	};
	const first = setTimeout(run, FIRST_RUN_DELAY_MS);
	const interval = setInterval(run, INTERVAL_MS);
	first.unref?.();
	interval.unref?.();
	return () => {
		clearTimeout(first);
		clearInterval(interval);
	};
}
