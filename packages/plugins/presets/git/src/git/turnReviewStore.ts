import { readJsonFile, writeJsonFile } from "@astravia-org/plugin-sdk";
import { getGitCommand, getStorageApi } from "./runtime";
import type { SnapshotRepo } from "./snapshotRepo";
import type { ReviewComment, TurnReview } from "./turnReview";

/**
 * Turn reviews on disk, so the turn card and the panel's review view survive an
 * app restart instead of vanishing with the renderer's memory.
 *
 * Plugin storage is global rather than per-project, so entries are keyed like the
 * reviews in memory: by conversation, or by cwd. Only the most recent few are
 * kept: a review belongs to "the last turn" of a conversation, nothing older.
 *
 * Version 1 kept one review per directory, keyed by cwd. Its entries are read
 * back under their cwd, the key a review gets when no conversation is named, so
 * every conversation in that directory sees the old card until one of them runs
 * a turn there; they are rewritten as version 2 on the next save.
 */

const REVIEWS_PATH = "turn-reviews.json";

/** Conversations remembered at most; the oldest saves fall off first. */
const MAX_SAVED = 50;

const FILE_VERSION = 2;

interface SavedReview extends Omit<TurnReview, "reverted" | "repo" | "key" | "sessionPath"> {
	/** Missing in version 1, which kept reviews by cwd. */
	key?: string;
	sessionPath?: string | null;
	reverted: string[];
	savedAt: number;
	repo?: SnapshotRepo;
	/** Written before shadow repositories existed: always a Git repository root. */
	root?: string;
}

interface SavedFile {
	version: number;
	reviews: SavedReview[];
}

function toSaved(review: TurnReview, savedAt: number): SavedReview {
	return { ...review, reverted: [...review.reverted], savedAt };
}

function savedKey(saved: SavedReview): string | null {
	if (typeof saved?.key === "string" && saved.key) return saved.key;
	return typeof saved?.cwd === "string" ? saved.cwd : null;
}

/** The file's entries, version 1 included; nothing for a file this version cannot read. */
function savedEntries(file: SavedFile | null): SavedReview[] {
	if (!file || (file.version !== 1 && file.version !== FILE_VERSION) || !Array.isArray(file.reviews)) return [];
	return file.reviews;
}

function savedRepo(saved: SavedReview): SnapshotRepo | null {
	const repo = saved.repo;
	if (repo?.kind === "repo" && typeof repo.root === "string") return { kind: "repo", root: repo.root };
	if (repo?.kind === "shadow" && typeof repo.root === "string" && typeof repo.gitDir === "string") {
		return { kind: "shadow", root: repo.root, gitDir: repo.gitDir };
	}
	return typeof saved.root === "string" ? { kind: "repo", root: saved.root } : null;
}

function fromSaved(saved: SavedReview): TurnReview | null {
	const repo = saved ? savedRepo(saved) : null;
	const key = savedKey(saved);
	if (
		!key ||
		typeof saved?.cwd !== "string" ||
		!repo ||
		typeof saved.before !== "string" ||
		typeof saved.after !== "string" ||
		!Array.isArray(saved.files) ||
		saved.files.length === 0
	) {
		return null;
	}
	const comments: ReviewComment[] = Array.isArray(saved.comments) ? saved.comments : [];
	return {
		key,
		sessionPath: typeof saved.sessionPath === "string" ? saved.sessionPath : null,
		cwd: saved.cwd,
		repo,
		before: saved.before,
		after: saved.after,
		files: saved.files,
		additions: Number(saved.additions) || 0,
		deletions: Number(saved.deletions) || 0,
		reverted: new Set(Array.isArray(saved.reverted) ? saved.reverted : []),
		comments,
		note: typeof saved.note === "string" ? saved.note : "",
		// Saved before attribution existed: every file was taken as the turn's own.
		unverified: saved.unverified === true,
	};
}

/**
 * In a Git repository snapshot trees are loose objects no ref points at, so
 * `git gc` prunes them after its grace period (two weeks by default); a shadow
 * repository drops them once a later turn replaces the review. A review whose
 * trees are gone can no longer show a diff or put anything back, and is dropped.
 *
 * The directory itself may be gone too, typically a removed worktree. A process
 * cannot start in a missing directory, which the host reports as git missing, on
 * every start for every such review. `-C` leaves it to git, which just exits
 * non-zero. A remote directory stays the cwd: it decides which machine runs git.
 */
async function treesExist(review: TurnReview): Promise<boolean> {
	const { repo } = review;
	const remote = repo.root.startsWith("ssh://");
	const prefix = [
		...(remote ? [] : ["-C", repo.root]),
		...(repo.kind === "shadow" ? [`--git-dir=${repo.gitDir}`] : []),
	];
	try {
		for (const tree of [review.before, review.after]) {
			const args = [...prefix, "cat-file", "-e", `${tree}^{tree}`];
			const res = await getGitCommand().run("git", args, remote ? { cwd: repo.root } : undefined);
			if (res.exitCode !== 0) return false;
		}
		return true;
	} catch {
		return false;
	}
}

/** Saved reviews that can still be shown, by {@link TurnReview.key}. Never throws. */
export async function loadSavedReviews(): Promise<Map<string, TurnReview>> {
	const result = new Map<string, TurnReview>();
	let file: SavedFile | null;
	try {
		file = await readJsonFile<SavedFile>(getStorageApi(), REVIEWS_PATH);
	} catch {
		return result;
	}
	const candidates = savedEntries(file)
		.map(fromSaved)
		.filter((review): review is TurnReview => review !== null);
	const alive = await Promise.all(candidates.map(treesExist));
	candidates.forEach((review, i) => {
		if (alive[i]) result.set(review.key, review);
	});
	return result;
}

/**
 * Write the current reviews. `changedAt` holds every key this process changed
 * (set or cleared) and when; entries for other keys are carried over from the
 * file as they were, so one conversation's turn does not erase what another saved.
 * Never throws: losing the review is a nuisance, failing the user's action over
 * it is worse.
 */
export async function saveReviews(
	reviews: ReadonlyMap<string, TurnReview>,
	changedAt: ReadonlyMap<string, number>,
): Promise<void> {
	try {
		const storage = getStorageApi();
		const previous = await readJsonFile<SavedFile>(storage, REVIEWS_PATH).catch(() => null);
		const merged = new Map<string, SavedReview>();
		for (const entry of savedEntries(previous)) {
			const key = savedKey(entry);
			if (key && !changedAt.has(key)) merged.set(key, { ...entry, key });
		}
		for (const [key, at] of changedAt) {
			const review = reviews.get(key);
			if (review) merged.set(key, toSaved(review, at));
		}
		const kept = [...merged.values()].sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0)).slice(0, MAX_SAVED);
		await writeJsonFile(storage, REVIEWS_PATH, { version: FILE_VERSION, reviews: kept } satisfies SavedFile);
	} catch {
		// See the doc comment.
	}
}
