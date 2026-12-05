import type { ConversationEvent } from "@astravia-org/plugin-sdk";
import { resolveRepoRoot } from "./run";
import { emitRefreshSignal, turnReviewSlot } from "./runtime";
import type { TurnFileChange } from "./turnSnapshot";
import { applyTreeToPaths, diffSnapshots, pathsChangedSince, snapshotWorktree, touchedPaths } from "./turnSnapshot";
import { loadSavedReviews, saveReviews } from "./turnReviewStore";

/**
 * 仓库根目录在 Map 里的键。
 *
 * 同一个目录可能以两种写法到达这里：会话给的 `C:\\repo`（反斜杠）与 git
 * `rev-parse --show-toplevel` 回的 `C:/repo`（正斜杠）。两者是同一个仓库，
 * 用原字符串做键会让写入与读取落在两个槽上（表现为「本轮改了什么」永远是空的）。
 * 只归一化分隔符，不改大小写：大小写敏感的文件系统上后者是不同目录。
 */
function reviewKey(cwd: string): string {
	return cwd.replace(/\\/g, "/");
}

/**
 * What the last agent turn changed in a working directory, and what the user is
 * doing about it: files put back, line comments waiting to be sent.
 *
 * Owned here rather than by the turn card, so the card, the panel's review view
 * and the conversation-event wiring in `activate` all read one source. State is
 * keyed by conversation cwd and survives session switches and remounts; it is
 * also saved to plugin storage (see `turnReviewStore`) and read back on start,
 * so an app restart does not take the card and the review view with it.
 */

/** Batch saves: typing a note or toggling several files writes the file once. */
const SAVE_DEBOUNCE_MS = 300;

/** Which side of a diff a comment points at: the new text, or text the turn removed. */
export type ReviewSide = "additions" | "deletions";

export interface ReviewComment {
	id: string;
	/** Destination path of the change the comment belongs to. */
	path: string;
	side: ReviewSide;
	/** Inclusive line range on `side`'s numbering. */
	start: number;
	end: number;
	body: string;
	/** The lines the comment covers, captured when it was written. */
	excerpt: string[];
}

export interface TurnReview {
	cwd: string;
	root: string;
	/** Snapshot tree from before the turn. */
	before: string;
	/** Snapshot tree from after the turn. */
	after: string;
	files: TurnFileChange[];
	additions: number;
	deletions: number;
	/** `TurnFileChange.path`s whose content is currently put back to `before`. */
	reverted: ReadonlySet<string>;
	comments: readonly ReviewComment[];
	/** Free-form remark sent along with the line comments. */
	note: string;
}

interface Snapshot {
	root: string;
	tree: string;
}

interface PendingTurn {
	cwd: string;
	before: Promise<Snapshot | null>;
}

interface ReviewState {
	reviews: Map<string, TurnReview>;
	listeners: Set<() => void>;
	activeCwd: string | null;
	pending: PendingTurn | null;
	/** Latest snapshot known per cwd: the fallback baseline when turn-start was missed. */
	lastKnown: Map<string, Promise<Snapshot | null>>;
	reviewRequests: Set<() => void>;
	/** Latest unanswered "show the review" request; the panel may not be mounted yet. */
	pendingRequest: { cwd: string; path: string | null } | null;
	nextCommentId: number;
	/** cwds whose review this process set or cleared, and when; saved reviews never override them. */
	changedAt: Map<string, number>;
	saveTimer: ReturnType<typeof setTimeout> | null;
	/** Tail of the save chain, so two saves never interleave their read-modify-write. */
	saving: Promise<void>;
	hydration: Promise<void> | null;
}

function state(): ReviewState {
	return turnReviewSlot<ReviewState>(() => ({
		reviews: new Map(),
		listeners: new Set(),
		activeCwd: null,
		pending: null,
		lastKnown: new Map(),
		reviewRequests: new Set(),
		pendingRequest: null,
		nextCommentId: 1,
		changedAt: new Map(),
		saveTimer: null,
		saving: Promise.resolve(),
		hydration: null,
	}));
}

function scheduleSave(): void {
	const s = state();
	if (s.saveTimer !== null) clearTimeout(s.saveTimer);
	s.saveTimer = setTimeout(() => {
		s.saveTimer = null;
		const reviews = new Map(s.reviews);
		const changedAt = new Map(s.changedAt);
		s.saving = s.saving.then(() => saveReviews(reviews, changedAt));
	}, SAVE_DEBOUNCE_MS);
}

function publish(cwd: string, review: TurnReview | null): void {
	const s = state();
	// Marked even when there was nothing to clear: a turn that started here must
	// not have an older saved review resurrected under it by a late hydration.
	s.changedAt.set(reviewKey(cwd), Date.now());
	if (review) s.reviews.set(reviewKey(cwd), review);
	else if (!s.reviews.delete(reviewKey(cwd))) return;
	scheduleSave();
	for (const listener of s.listeners) listener();
}

/**
 * Read saved reviews back (once per process; wired from `activate`). A directory
 * whose review already changed in this process keeps the newer state.
 */
export function hydrateTurnReviews(): Promise<void> {
	const s = state();
	if (!s.hydration) {
		s.hydration = loadSavedReviews().then((saved) => {
			let added = false;
			for (const [cwd, review] of saved) {
				if (s.changedAt.has(reviewKey(cwd)) || s.reviews.has(reviewKey(cwd))) continue;
				s.reviews.set(reviewKey(cwd), review);
				added = true;
				for (const comment of review.comments) {
					const n = Number(/^c(\d+)$/.exec(comment.id)?.[1]);
					if (n >= s.nextCommentId) s.nextCommentId = n + 1;
				}
			}
			if (added) for (const listener of s.listeners) listener();
		});
	}
	return s.hydration;
}

/** Test hook: resolves once pending saves have been written. */
export async function flushTurnReviewSaves(): Promise<void> {
	const s = state();
	if (s.saveTimer !== null) {
		clearTimeout(s.saveTimer);
		s.saveTimer = null;
		const reviews = new Map(s.reviews);
		const changedAt = new Map(s.changedAt);
		s.saving = s.saving.then(() => saveReviews(reviews, changedAt));
	}
	await s.saving;
}

function update(cwd: string, change: (review: TurnReview) => TurnReview): void {
	const current = state().reviews.get(reviewKey(cwd));
	if (current) publish(cwd, change(current));
}

export function getTurnReview(cwd: string | null | undefined): TurnReview | null {
	return cwd ? (state().reviews.get(reviewKey(cwd)) ?? null) : null;
}

/** Subscribe to review changes (for `useSyncExternalStore`). */
export function subscribeTurnReviews(listener: () => void): () => void {
	const listeners = state().listeners;
	listeners.add(listener);
	return () => listeners.delete(listener);
}

async function takeSnapshot(cwd: string): Promise<Snapshot | null> {
	try {
		const root = await resolveRepoRoot(cwd);
		if (!root) return null;
		return { root, tree: await snapshotWorktree(root) };
	} catch {
		// Snapshots are best effort: a failure costs the review of one turn, never the turn.
		return null;
	}
}

async function finishTurn(cwd: string, beforePromise: Promise<Snapshot | null>): Promise<void> {
	const afterPromise = takeSnapshot(cwd);
	state().lastKnown.set(cwd, afterPromise);
	const [before, after] = await Promise.all([beforePromise, afterPromise]);
	// A newer turn has started meanwhile; its own end will publish.
	if (state().pending?.cwd === cwd) return;
	if (!before || !after || before.root !== after.root) {
		publish(cwd, null);
		return;
	}
	let files: TurnFileChange[];
	try {
		files = await diffSnapshots(after.root, before.tree, after.tree);
	} catch {
		files = [];
	}
	if (state().pending?.cwd === cwd) return;
	if (files.length === 0) {
		publish(cwd, null);
		return;
	}
	publish(cwd, {
		cwd,
		root: after.root,
		before: before.tree,
		after: after.tree,
		files,
		additions: files.reduce((sum, f) => sum + f.additions, 0),
		deletions: files.reduce((sum, f) => sum + f.deletions, 0),
		reverted: new Set(),
		comments: [],
		note: "",
	});
}

/**
 * Feed conversation events in (wired once from `activate`). Resolves when the
 * work an event started is done, so tests can await it; production ignores it.
 */
export function handleConversationEvent(event: ConversationEvent): Promise<void> {
	const s = state();
	if (event.type === "conversation-changed") {
		const cwd = event.conversation.cwd;
		s.activeCwd = cwd;
		// Prime the private index for this directory so the turn-start snapshot is
		// a stat sweep rather than a full hash of the repository.
		if (cwd && !s.lastKnown.has(cwd)) {
			const snap = takeSnapshot(cwd);
			s.lastKnown.set(cwd, snap);
			return snap.then(() => undefined);
		}
		return Promise.resolve();
	}
	if (event.type === "turn-start") {
		const cwd = s.activeCwd;
		if (!cwd) return Promise.resolve();
		// The card belongs under the turn that made the changes; a new turn hides it.
		publish(cwd, null);
		const before = takeSnapshot(cwd);
		s.pending = { cwd, before };
		return before.then(() => undefined);
	}
	if (event.type === "turn-end") {
		const pending = s.pending;
		s.pending = null;
		const cwd = pending?.cwd ?? s.activeCwd;
		if (!cwd) return Promise.resolve();
		const before = pending?.before ?? s.lastKnown.get(cwd);
		if (!before) {
			// Never saw this directory before: this end becomes the next turn's baseline.
			s.lastKnown.set(cwd, takeSnapshot(cwd));
			return Promise.resolve();
		}
		return finishTurn(cwd, before);
	}
	return Promise.resolve();
}

/** Outcome of putting files back (or forward): paths edited since, when it was refused. */
export type ApplyResult = { status: "done" } | { status: "conflict"; paths: string[] };

/**
 * Put the given turn files back to how they were before the turn (`direction:
 * "revert"`), or forward again to how the turn left them (`"restore"`).
 *
 * Files edited after the turn ended — by the user or by another turn — are
 * reported instead of overwritten, unless `force` says the user has seen them.
 */
export async function applyTurnFiles(
	cwd: string,
	paths: readonly string[],
	direction: "revert" | "restore",
	force = false,
): Promise<ApplyResult> {
	const review = getTurnReview(cwd);
	if (!review) return { status: "done" };
	const wanted = new Set(paths);
	const changes = review.files.filter(
		(file) => wanted.has(file.path) && review.reverted.has(file.path) === (direction === "restore"),
	);
	if (changes.length === 0) return { status: "done" };
	const touched = touchedPaths(changes);
	const [expected, target] = direction === "revert" ? [review.after, review.before] : [review.before, review.after];
	if (!force) {
		const edited = await pathsChangedSince(review.root, expected, touched);
		if (edited.length > 0) return { status: "conflict", paths: edited };
	}
	await applyTreeToPaths(review.root, target, touched);
	update(cwd, (current) => {
		const reverted = new Set(current.reverted);
		for (const change of changes) {
			if (direction === "revert") reverted.add(change.path);
			else reverted.delete(change.path);
		}
		return { ...current, reverted };
	});
	emitRefreshSignal();
	return { status: "done" };
}

export function addReviewComment(cwd: string, comment: Omit<ReviewComment, "id">): void {
	const id = `c${state().nextCommentId++}`;
	update(cwd, (review) => ({ ...review, comments: [...review.comments, { ...comment, id }] }));
}

export function removeReviewComment(cwd: string, id: string): void {
	update(cwd, (review) => ({ ...review, comments: review.comments.filter((comment) => comment.id !== id) }));
}

export function setReviewNote(cwd: string, note: string): void {
	update(cwd, (review) => (review.note === note ? review : { ...review, note }));
}

/** Drop sent feedback; the changes themselves stay reviewable. */
export function clearReviewFeedback(cwd: string): void {
	update(cwd, (review) => ({ ...review, comments: [], note: "" }));
}

/**
 * Ask the Git panel to show the review view, optionally focused on one file.
 *
 * Opening the panel mounts it asynchronously, so the request is parked until a
 * panel for that cwd takes it ({@link takeReviewRequest}) — on mount or when
 * notified, whichever comes first.
 */
export function requestReview(cwd: string, path: string | null = null): void {
	const s = state();
	s.pendingRequest = { cwd, path };
	for (const listener of s.reviewRequests) listener();
}

/** Claim a parked request for `cwd`; `undefined` when there is none. */
export function takeReviewRequest(cwd: string | null | undefined): { path: string | null } | undefined {
	const s = state();
	if (!cwd || s.pendingRequest?.cwd !== cwd) return undefined;
	const { path } = s.pendingRequest;
	s.pendingRequest = null;
	return { path };
}

export function onReviewRequest(listener: () => void): () => void {
	const requests = state().reviewRequests;
	requests.add(listener);
	return () => requests.delete(listener);
}

/** Test hook: forget every review and tracking state. */
export function resetTurnReviews(): void {
	const s = state();
	s.reviews.clear();
	s.lastKnown.clear();
	s.pending = null;
	s.pendingRequest = null;
	s.activeCwd = null;
	s.changedAt.clear();
	s.hydration = null;
	if (s.saveTimer !== null) clearTimeout(s.saveTimer);
	s.saveTimer = null;
	for (const listener of s.listeners) listener();
}
