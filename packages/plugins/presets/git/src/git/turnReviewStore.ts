import { readJsonFile, writeJsonFile } from "@astravia-org/plugin-sdk";
import { getStorageApi, reviewStateKey } from "./runtime";
import { type SnapshotRepo, snapshotGit } from "./snapshotRepo";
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

/**
 * 一份审阅最多留多久。审阅回答的是「上一轮改了什么」，隔了一周的记录再出现只会误导：
 * 那些文件早就不在那次改动之前的样子了。过期记录在读回时就被丢掉，并顺手把文件改写干净。
 */
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const FILE_VERSION = 1;

interface SavedReview extends Omit<TurnReview, "reverted" | "repo"> {
	reverted: string[];
	savedAt: number;
	repo?: SnapshotRepo;
	/** 影子仓库出现之前的存档：那时只可能是 Git 仓库根。 */
	root?: string;
}

interface SavedFile {
	version: number;
	reviews: SavedReview[];
}

/** 没写保存时间的旧条目按「现在」算，不能因为缺字段就把想留的记录清掉。 */
function isFresh(entry: { savedAt?: number }, now: number): boolean {
	const savedAt = typeof entry.savedAt === "number" && Number.isFinite(entry.savedAt) ? entry.savedAt : now;
	return now - savedAt <= MAX_AGE_MS;
}

function toSaved(review: TurnReview, savedAt: number): SavedReview {
	return { ...review, reverted: [...review.reverted], savedAt };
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
	if (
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
	};
}

/**
 * Snapshot trees are loose objects no ref points at, so `git gc` prunes them
 * after its grace period (two weeks by default); a shadow repository drops them
 * once a later turn replaces the review. A review whose trees are gone can no
 * longer show a diff or put anything back, and is dropped.
 */
async function treesExist(review: TurnReview): Promise<boolean> {
	try {
		for (const tree of [review.before, review.after]) {
			const res = await snapshotGit(review.repo, ["cat-file", "-e", `${tree}^{tree}`]);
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
	const fresh = file.reviews.filter((entry) => isFresh(entry, Date.now()));
	const candidates = fresh.map(fromSaved).filter((review): review is TurnReview => review !== null);
	const alive = await Promise.all(candidates.map(treesExist));
	candidates.forEach((review, i) => {
		if (alive[i]) result.set(reviewStateKey(review.cwd), review);
	});
	return result;
}

/**
 * 抹掉落盘的审阅记录。插件自己的存储条目，不做这件事就只能等用户删插件；
 * 清空后内存里仍活着的审阅不受影响（它们会在下一次保存时重新写回）。
 */
export async function clearSavedReviews(): Promise<void> {
	try {
		await getStorageApi().writeFile(REVIEWS_PATH, "", "utf8");
	} catch {
		// 清理失败不值得抛给调用方：最多是旧记录多留一会儿。
	}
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
				if (typeof entry?.cwd === "string" && !changedAt.has(reviewStateKey(entry.cwd))) merged.set(reviewStateKey(entry.cwd), entry);
			}
		}
		for (const [cwd, at] of changedAt) {
			const review = reviews.get(cwd);
			if (review) merged.set(reviewStateKey(cwd), toSaved(review, at));
		}
		const now = Date.now();
		const kept = [...merged.values()]
			.filter((entry) => isFresh(entry, now))
			.sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0))
			.slice(0, MAX_SAVED);
		await writeJsonFile(storage, REVIEWS_PATH, { version: FILE_VERSION, reviews: kept } satisfies SavedFile);
	} catch {
		// See the doc comment.
	}
}
