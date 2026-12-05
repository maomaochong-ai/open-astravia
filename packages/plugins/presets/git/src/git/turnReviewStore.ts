import { readJsonFile, writeJsonFile } from "@astravia-org/plugin-sdk";
import { getGitCommand, getStorageApi } from "./runtime";
import type { ReviewComment, TurnReview } from "./turnReview";

/**
 * Turn reviews on disk, so the turn card and the panel's review view survive an
 * app restart instead of vanishing with the renderer's memory.
 *
 * Plugin storage is global rather than per-project, so entries are keyed by the
 * conversation cwd, like the reviews in memory. Only the most recent few are
 * kept: a review belongs to "the last turn" of a directory, nothing older.
 */

const REVIEWS_PATH = "turn-reviews.json";

/** Directories remembered at most; the oldest saves fall off first. */
const MAX_SAVED = 30;

const FILE_VERSION = 1;

interface SavedReview extends Omit<TurnReview, "reverted"> {
	reverted: string[];
	savedAt: number;
}

interface SavedFile {
	version: number;
	reviews: SavedReview[];
}

function toSaved(review: TurnReview, savedAt: number): SavedReview {
	return { ...review, reverted: [...review.reverted], savedAt };
}

function fromSaved(saved: SavedReview): TurnReview | null {
	if (
		typeof saved?.cwd !== "string" ||
		typeof saved.root !== "string" ||
		typeof saved.before !== "string" ||
		typeof saved.after !== "string" ||
		!Array.isArray(saved.files) ||
		saved.files.length === 0
	) {
		return null;
	}
	const comments: ReviewComment[] = Array.isArray(saved.comments) ? saved.comments : [];
	return {
		cwd: saved.cwd,
		root: saved.root,
		before: saved.before,
		after: saved.after,
		files: saved.files,
		additions: Number(saved.additions) || 0,
		deletions: Number(saved.deletions) || 0,
		reverted: new Set(Array.isArray(saved.reverted) ? saved.reverted : []),
		comments,
		note: typeof saved.note === "string" ? saved.note : "",
	};
}

/**
 * Snapshot trees are loose objects no ref points at, so `git gc` prunes them
 * after its grace period (two weeks by default). A review whose trees are gone
 * can no longer show a diff or put anything back, and is dropped.
 */
async function treesExist(review: TurnReview): Promise<boolean> {
	try {
		for (const tree of [review.before, review.after]) {
			const res = await getGitCommand().run("git", ["cat-file", "-e", `${tree}^{tree}`], { cwd: review.root });
			if (res.exitCode !== 0) return false;
		}
		return true;
	} catch {
		return false;
	}
}

/** Saved reviews that can still be shown, keyed by cwd. Never throws. */
export async function loadSavedReviews(): Promise<Map<string, TurnReview>> {
	const result = new Map<string, TurnReview>();
	let file: SavedFile | null;
	try {
		file = await readJsonFile<SavedFile>(getStorageApi(), REVIEWS_PATH);
	} catch {
		return result;
	}
	if (!file || file.version !== FILE_VERSION || !Array.isArray(file.reviews)) return result;
	const candidates = file.reviews.map(fromSaved).filter((review): review is TurnReview => review !== null);
	const alive = await Promise.all(candidates.map(treesExist));
	candidates.forEach((review, i) => {
		if (alive[i]) result.set(review.cwd, review);
	});
	return result;
}

/**
 * Write the current reviews. `changedAt` holds every cwd this process changed
 * (set or cleared) and when; entries for other cwds are carried over from the
 * file as they were, so one directory's turn does not erase what another saved.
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
		if (previous?.version === FILE_VERSION && Array.isArray(previous.reviews)) {
			for (const entry of previous.reviews) {
				if (typeof entry?.cwd === "string" && !changedAt.has(entry.cwd)) merged.set(entry.cwd, entry);
			}
		}
		for (const [cwd, at] of changedAt) {
			const review = reviews.get(cwd);
			if (review) merged.set(cwd, toSaved(review, at));
		}
		const kept = [...merged.values()].sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0)).slice(0, MAX_SAVED);
		await writeJsonFile(storage, REVIEWS_PATH, { version: FILE_VERSION, reviews: kept } satisfies SavedFile);
	} catch {
		// See the doc comment.
	}
}
