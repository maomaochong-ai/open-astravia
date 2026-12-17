import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { getAstraviaHomePath } from "@astravia/action-rpc";
import { isInside, type PendingFile } from "./worktree-model.js";

/**
 * What the main process remembers about worktree sessions , in
 * `~/.astravia/worktrees/state.json`:
 *
 * - `sessions`: run directory → project directory. Several places find a
 *   session's project from its cwd (`resolveSessionListCwd`) and must do so
 *   synchronously, so the mapping is kept here instead of asking git.
 * - `created`: worktrees Astravia created, with the branch it made and the commit
 *   it started from, so removing one can tell whether the branch is still empty;
 *   and whether the branch still waits for a name from the first message.
 * - `approvedSetup`: per repository, the hash of the `.astravia/worktrees.json`
 *   the user allowed to run.
 * - `applied`: per worktree, its last apply to the project directory: the tree it
 *   applied, so a later look can tell whether the worktree changed since.
 * - `snapshots`: per removed worktree, what it held when Astravia removed it, so a
 *   session that ran in it can bring it back.
 */

export interface CreatedWorktree {
	repo: string;
	branch: string;
	startCommit: string;
	createdBranch: boolean;
	/** Created on a placeholder branch that the first message renames. Cleared once renamed or tried. */
	autoName?: boolean;
	/** Checked out from this pull request. */
	pullRequest?: number;
}

export interface AppliedRecord {
	/** The worktree as a tree when it was applied. */
	tree: string;
	at: number;
	/** The repository's main checkout it was applied to. */
	projectRoot: string;
	/** Files the apply left for the user or an agent to merge. */
	pending: PendingFile[];
	/** Pending files remain and nobody was told yet that they were all dealt with. */
	awaiting: boolean;
	/** What the apply overwrote in the project directory, to undo it once; absent once undone. */
	undo?: ApplyUndoFile[];
}

/** One project-directory file an apply wrote or deleted. */
export interface ApplyUndoFile {
	/** Relative to the repository's main checkout. */
	path: string;
	/** Blob of the file before the apply (kept in the repository); null when it did not exist. */
	before: string | null;
	/** The file was executable before. */
	executable: boolean;
	/** Content id of what the apply left there; null when it deleted the file. */
	after: string | null;
}

/** A removed worktree's files, kept as a commit under a ref of its repository. */
export interface WorktreeSnapshot {
	/** The repository's main checkout; the ref lives there. */
	repo: string;
	/** `refs/astravia/snapshots/…`: keeps the commit (and the HEAD it sits on) from garbage collection. */
	ref: string;
	/** Commit of the worktree's files, uncommitted and untracked ones included; its parent is `head`. */
	commit: string;
	/** The commit the worktree had checked out. */
	head: string;
	/** The branch it had checked out; null when detached. */
	branch: string | null;
	at: number;
	/** What Astravia remembered about creating it, restored with it. */
	created?: CreatedWorktree;
}

interface WorktreeStateFile {
	version: 1;
	sessions: Record<string, string>;
	created: Record<string, CreatedWorktree>;
	approvedSetup: Record<string, string>;
	applied: Record<string, AppliedRecord>;
	snapshots: Record<string, WorktreeSnapshot>;
}

export function worktreesRoot(): string {
	return join(getAstraviaHomePath(), "worktrees");
}

function statePath(): string {
	return join(worktreesRoot(), "state.json");
}

let cache: { path: string; state: WorktreeStateFile } | null = null;

function empty(): WorktreeStateFile {
	return { version: 1, sessions: {}, created: {}, approvedSetup: {}, applied: {}, snapshots: {} };
}

function record(value: unknown): Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};
}

function pendingFile(value: unknown): PendingFile[] {
	const item = record(value);
	return typeof item.path === "string" && (item.kind === "conflict" || item.kind === "unmerged")
		? [{ path: item.path, kind: item.kind, contentId: typeof item.contentId === "string" ? item.contentId : null }]
		: [];
}

function undoFile(value: unknown): ApplyUndoFile[] {
	const item = record(value);
	const nullableString = (field: unknown): field is string | null => field === null || typeof field === "string";
	return typeof item.path === "string" && nullableString(item.before) && nullableString(item.after)
		? [{ path: item.path, before: item.before, executable: item.executable === true, after: item.after }]
		: [];
}

function createdWorktreeOf(value: unknown): CreatedWorktree | null {
	const item = record(value);
	if (typeof item.repo !== "string" || typeof item.branch !== "string" || typeof item.startCommit !== "string") {
		return null;
	}
	return {
		repo: item.repo,
		branch: item.branch,
		startCommit: item.startCommit,
		createdBranch: item.createdBranch === true,
		...(item.autoName === true ? { autoName: true } : {}),
		...(typeof item.pullRequest === "number" ? { pullRequest: item.pullRequest } : {}),
	};
}

function snapshotOf(value: unknown): WorktreeSnapshot | null {
	const item = record(value);
	if (
		typeof item.repo !== "string" ||
		typeof item.ref !== "string" ||
		typeof item.commit !== "string" ||
		typeof item.head !== "string" ||
		typeof item.at !== "number"
	) {
		return null;
	}
	const created = createdWorktreeOf(item.created);
	return {
		repo: item.repo,
		ref: item.ref,
		commit: item.commit,
		head: item.head,
		branch: typeof item.branch === "string" ? item.branch : null,
		at: item.at,
		...(created ? { created } : {}),
	};
}

function load(): WorktreeStateFile {
	const path = statePath();
	if (cache?.path === path) return cache.state;
	let state = empty();
	try {
		const raw = record(JSON.parse(readFileSync(path, "utf8")));
		state = {
			version: 1,
			sessions: Object.fromEntries(
				Object.entries(record(raw.sessions)).filter(
					(entry): entry is [string, string] => typeof entry[1] === "string",
				),
			),
			created: Object.fromEntries(
				Object.entries(record(raw.created)).flatMap(([key, value]) => {
					const created = createdWorktreeOf(value);
					return created ? [[key, created]] : [];
				}),
			),
			approvedSetup: Object.fromEntries(
				Object.entries(record(raw.approvedSetup)).filter(
					(entry): entry is [string, string] => typeof entry[1] === "string",
				),
			),
			applied: Object.fromEntries(
				Object.entries(record(raw.applied)).flatMap(([key, value]) => {
					const item = record(value);
					return typeof item.tree === "string" && typeof item.at === "number"
						? [
								[
									key,
									{
										tree: item.tree,
										at: item.at,
										projectRoot: typeof item.projectRoot === "string" ? item.projectRoot : "",
										pending: Array.isArray(item.pending) ? item.pending.flatMap(pendingFile) : [],
										awaiting: item.awaiting === true,
										...(Array.isArray(item.undo) ? { undo: item.undo.flatMap(undoFile) } : {}),
									},
								],
							]
						: [];
				}),
			),
			snapshots: Object.fromEntries(
				Object.entries(record(raw.snapshots)).flatMap(([key, value]) => {
					const snapshot = snapshotOf(value);
					return snapshot ? [[key, snapshot]] : [];
				}),
			),
		};
	} catch {
		// Missing or unreadable: start over. Losing it costs the session → project
		// mapping of worktree sessions, which only affects list refreshes.
	}
	cache = { path, state };
	return state;
}

function save(state: WorktreeStateFile): void {
	const path = statePath();
	mkdirSync(dirname(path), { recursive: true });
	const temp = `${path}.${process.pid}.tmp`;
	writeFileSync(temp, `${JSON.stringify(state, null, "\t")}\n`);
	renameSync(temp, path);
	cache = { path, state };
}

/** Remember that sessions of `projectCwd` run in `sessionCwd`. */
export function rememberWorktreeSession(sessionCwd: string, projectCwd: string): void {
	const state = load();
	if (state.sessions[resolve(sessionCwd)] === projectCwd) return;
	save({ ...state, sessions: { ...state.sessions, [resolve(sessionCwd)]: projectCwd } });
}

/** Where the sessions of `projectCwd` that run in a worktree run. */
export function worktreeSessionCwdsOf(projectCwd: string): string[] {
	const project = resolve(projectCwd);
	return Object.entries(load().sessions)
		.filter(([, owner]) => resolve(owner) === project)
		.map(([sessionCwd]) => sessionCwd);
}

/** The project a worktree session belongs to; undefined for any other cwd. */
export function projectCwdForWorktreeSession(sessionCwd: string): string | undefined {
	return load().sessions[resolve(sessionCwd)];
}

/** The project whose sessions run in this worktree; undefined when none ever did. */
export function projectOfWorktree(worktreePath: string): string | undefined {
	return Object.entries(load().sessions).find(([sessionCwd]) => isInside(worktreePath, sessionCwd))?.[1];
}

export function rememberCreatedWorktree(worktreePath: string, created: CreatedWorktree): void {
	const state = load();
	save({ ...state, created: { ...state.created, [resolve(worktreePath)]: created } });
}

/** Every worktree Astravia created and has not seen removed. */
export function createdWorktrees(): Array<[worktreePath: string, created: CreatedWorktree]> {
	return Object.entries(load().created);
}

export function createdWorktree(worktreePath: string): CreatedWorktree | undefined {
	return load().created[resolve(worktreePath)];
}

export function updateCreatedWorktree(worktreePath: string, patch: Partial<CreatedWorktree>): void {
	const state = load();
	const current = state.created[resolve(worktreePath)];
	if (!current) return;
	const next = { ...current, ...patch };
	if (!next.autoName) delete next.autoName;
	save({ ...state, created: { ...state.created, [resolve(worktreePath)]: next } });
}

/** The worktree `sessionCwd` runs in when its branch still waits for a name; synchronous, for the prompt path. */
export function autoNamedWorktreeOf(sessionCwd: string): string | undefined {
	for (const [path, created] of Object.entries(load().created)) {
		if (created.autoName && isInside(path, sessionCwd)) return path;
	}
	return undefined;
}

/**
 * Drop what Astravia remembered about creating a removed worktree. Which project its
 * sessions belong to stays: they keep their place in the project's list, where
 * opening one explains the worktree is gone and offers to delete it.
 */
export function forgetWorktree(worktreePath: string): void {
	const state = load();
	const { [resolve(worktreePath)]: _dropped, ...created } = state.created;
	const { [resolve(worktreePath)]: _applied, ...applied } = state.applied;
	save({ ...state, created, applied });
}

export function rememberApplied(worktreePath: string, applied: AppliedRecord): void {
	const state = load();
	save({ ...state, applied: { ...state.applied, [resolve(worktreePath)]: applied } });
}

export function appliedRecordOf(worktreePath: string): AppliedRecord | undefined {
	return load().applied[resolve(worktreePath)];
}

/** Worktrees whose last apply left files to merge and nobody was told they are done. */
export function awaitingMerges(): Array<[worktreePath: string, applied: AppliedRecord]> {
	return Object.entries(load().applied).filter(([, applied]) => applied.awaiting);
}

export function settleMerge(worktreePath: string): void {
	const state = load();
	const current = state.applied[resolve(worktreePath)];
	if (!current?.awaiting) return;
	save({ ...state, applied: { ...state.applied, [resolve(worktreePath)]: { ...current, awaiting: false } } });
}

/** Forget the last apply after it was undone: the project directory no longer has the worktree's changes. */
export function forgetApplied(worktreePath: string): void {
	const state = load();
	if (!state.applied[resolve(worktreePath)]) return;
	const { [resolve(worktreePath)]: _dropped, ...applied } = state.applied;
	save({ ...state, applied });
}

export function approvedSetupHash(repo: string): string | undefined {
	return load().approvedSetup[resolve(repo)];
}

export function approveSetup(repo: string, hash: string): void {
	const state = load();
	save({ ...state, approvedSetup: { ...state.approvedSetup, [resolve(repo)]: hash } });
}

export function rememberSnapshot(worktreePath: string, snapshot: WorktreeSnapshot): void {
	const state = load();
	save({ ...state, snapshots: { ...state.snapshots, [resolve(worktreePath)]: snapshot } });
}

/** What a removed worktree held; undefined when Astravia kept nothing of it. */
export function worktreeSnapshotOf(worktreePath: string): WorktreeSnapshot | undefined {
	return load().snapshots[resolve(worktreePath)];
}

/** The snapshot of the removed worktree `sessionCwd` ran in, with that worktree's path. */
export function snapshotForSessionCwd(
	sessionCwd: string,
): { worktreePath: string; snapshot: WorktreeSnapshot } | undefined {
	for (const [worktreePath, snapshot] of Object.entries(load().snapshots)) {
		if (isInside(worktreePath, sessionCwd)) return { worktreePath, snapshot };
	}
	return undefined;
}

export function forgetSnapshot(worktreePath: string): void {
	const state = load();
	if (!state.snapshots[resolve(worktreePath)]) return;
	const { [resolve(worktreePath)]: _dropped, ...snapshots } = state.snapshots;
	save({ ...state, snapshots });
}

/** Test hook: read the file again on next access. */
export function resetWorktreeStateCache(): void {
	cache = null;
}
