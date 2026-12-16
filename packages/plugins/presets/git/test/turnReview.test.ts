import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PluginCommandApi } from "@astravia-org/plugin-sdk";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { awaitCommandsIdle, gitAsync, gitOk } from "./git-run";
import { setGitCommand, setStorageApi } from "../src/git/runtime";
import { DEFAULT_SETTINGS, saveSettings } from "../src/git/settings";
import {
	addReviewComment,
	applyTurnFiles,
	flushTurnReviewSaves,
	getTurnReview,
	handleConversationEvent,
	hydrateTurnReviews,
	resetTurnReviews,
	settleTurnReviews,
	setReviewNote,
	type TurnReview,
} from "../src/git/turnReview";
import { parseNumstatZ, snapshotFileDiff } from "../src/git/turnSnapshot";
import { saveReviews } from "../src/git/turnReviewStore";

const PREFIX = join(tmpdir(), "astravia-git-turn-");
let root: string;
/** Plugin storage kept in memory; it outlives `resetTurnReviews`, as the disk outlives a restart. */
const storageFiles = new Map<string, string>();

const git = (...args: string[]): Promise<string> => gitOk(args, { cwd: root });
const write = (path: string, content: string): void => writeFileSync(join(root, path), content);
const read = (path: string): string => readFileSync(join(root, path), "utf8");

/** Runs real git inside the fixture repository, honouring `env` like the host does. */
function fixtureCommand(): PluginCommandApi {
	return {
		appIcon: async () => null,
		spawn: async () => {
			throw new Error("not used");
		},
		run: async (_file, args = [], options) => {
			// 同一个仓库可能以两种分隔符写法到达：会话给的 `C:\\repo` 与 git 自己回的
			// `C:/repo`。它们指向同一个目录，不能因此判为「逃出临时仓库」。
			const sameRepo = (a: string | undefined): boolean =>
				a !== undefined && a.replace(/\\/g, "/").toLowerCase() === root.replace(/\\/g, "/").toLowerCase();
			if (!sameRepo(options?.cwd)) throw new Error("Fixture command escaped temporary repository");
			return gitAsync(args, { cwd: root, env: { ...process.env, ...options.env } });
		},
	};
}

async function startTurn(): Promise<void> {
	await handleConversationEvent({ type: "turn-start" });
}

async function endTurn(): Promise<void> {
	await handleConversationEvent({ type: "turn-end", stopReason: "stop" });
}

beforeEach(async () => {
	root = realpathSync(mkdtempSync(PREFIX));
	await git("init", "-b", "main");
	await git("config", "user.name", "Fixture");
	await git("config", "user.email", "fixture@example.com");
	await git("config", "core.hooksPath", join(root, "no-hooks"));
	await git("config", "commit.gpgsign", "false");
	await git("config", "core.autocrlf", "false");
	write("app.ts", "one\ntwo\nthree\n");
	write("old-name.ts", "keep me\n");
	write("gone.ts", "bye\n");
	await git("add", "--", "app.ts", "old-name.ts", "gone.ts");
	await git("commit", "-m", "initial");
	setGitCommand(fixtureCommand());
	storageFiles.clear();
	setStorageApi({
		readFile: async (path: string) => storageFiles.get(path) ?? null,
		writeFile: async (path: string, data: string) => {
			storageFiles.set(path, data);
			return { revision: "1", changedPaths: [path] };
		},
	} as never);
	resetTurnReviews();
	await handleConversationEvent({
		type: "conversation-changed",
		conversation: { id: "s1", cwd: root, sessionPath: null, model: null, isStreaming: false },
	});
});

afterEach(async () => {
	await settleTurnReviews();
	resetTurnReviews();
	await awaitCommandsIdle();
	if (root.startsWith(realpathSync(tmpdir()))) rmSync(root, { recursive: true, force: true, maxRetries: 60, retryDelay: 100 });
});

describe("turn review over real snapshots", () => {
	// 设置里把本轮改动卡关掉、再改回来：卡片是「上一轮」的，不应就此永久消失。
	it("brings the card back when the setting allows it again", async () => {
		await hydrateTurnReviews();
		await startTurn();
		write("app.ts", "one\nchanged\nthree\n");
		await endTurn();
		expect(getTurnReview(root)?.files.map((file) => file.path)).toEqual(["app.ts"]);

		await saveSettings({ ...DEFAULT_SETTINGS, turnReview: "off" });
		expect(getTurnReview(root)).toBeNull();

		await saveSettings({ ...DEFAULT_SETTINGS, turnReview: "all" });
		expect(getTurnReview(root)?.files.map((file) => file.path)).toEqual(["app.ts"]);
	});

	it("keeps the next turn comparable after the setting came back", async () => {
		await hydrateTurnReviews();
		await startTurn();
		write("app.ts", "one\nchanged\nthree\n");
		await endTurn();

		await saveSettings({ ...DEFAULT_SETTINGS, turnReview: "git" });
		await saveSettings({ ...DEFAULT_SETTINGS, turnReview: "all" });

		// 基线跟着回来：下一轮只需要看到自己那一笔改动，不会把上一轮的也算进去。
		await startTurn();
		write("app.ts", "one\nchanged\nthree\nfour\n");
		await endTurn();

		expect(getTurnReview(root)?.files).toEqual([
			expect.objectContaining({ path: "app.ts", code: "M", additions: 1, deletions: 0 }),
		]);
	});

	it("a newer turn replaces what the setting had hidden", async () => {
		await hydrateTurnReviews();
		await startTurn();
		write("app.ts", "one\nfirst\nthree\n");
		await endTurn();
		await saveSettings({ ...DEFAULT_SETTINGS, turnReview: "off" });

		// 关着的一轮：不采集，也不该把旧的放回去冒充它。
		await saveSettings({ ...DEFAULT_SETTINGS, turnReview: "all" });
		await startTurn();
		write("app.ts", "one\nsecond\nthree\n");
		await endTurn();

		const review = getTurnReview(root);
		expect(review?.files.map((file) => file.path)).toEqual(["app.ts"]);
		const patch = await snapshotFileDiff(review!.repo, review!.before, review!.after, review!.files[0]!);
		expect(patch).toContain("+second");
		expect(patch).not.toContain("+first");
	});

	it("lists what the turn changed even in files that were already modified", async () => {
		// The user had unfinished work in app.ts before asking the agent anything.
		write("app.ts", "one\nTWO (user)\nthree\n");
		await startTurn();
		write("app.ts", "one\nTWO (user)\nthree\nfour (agent)\n");
		await endTurn();

		const review = getTurnReview(root);
		expect(review?.files).toEqual([
			expect.objectContaining({ path: "app.ts", code: "M", additions: 1, deletions: 0 }),
		]);
		// The diff is the turn's own edit, not the user's earlier one.
		const patch = await snapshotFileDiff(review!.repo, review!.before, review!.after, review!.files[0]!);
		expect(patch).toContain("+four (agent)");
		expect(patch).not.toContain("+TWO (user)");
	});

	it("reverts a whole turn and restores it again without touching the index", async () => {
		write("staged-by-user.ts", "mine\n");
		await git("add", "--", "staged-by-user.ts");
		await startTurn();
		write("app.ts", "one\nchanged\nthree\n");
		await git("mv", "old-name.ts", "new-name.ts");
		rmSync(join(root, "gone.ts"));
		write("fresh.ts", "brand new\n");
		await endTurn();

		const review = getTurnReview(root)!;
		const listed = review.files.map((file) => `${file.code} ${file.origPath ? `${file.origPath} -> ` : ""}${file.path}`);
		expect(listed.sort()).toEqual(["A fresh.ts", "D gone.ts", "M app.ts", "R old-name.ts -> new-name.ts"]);
		const indexBefore = await git("diff", "--cached", "--name-status");

		const all = review.files.map((file) => file.path);
		expect(await applyTurnFiles(root, all, "revert")).toEqual({ status: "done" });
		expect(read("app.ts")).toBe("one\ntwo\nthree\n");
		expect(read("gone.ts")).toBe("bye\n");
		expect(read("old-name.ts")).toBe("keep me\n");
		expect(existsSync(join(root, "new-name.ts"))).toBe(false);
		expect(existsSync(join(root, "fresh.ts"))).toBe(false);
		// Work the user staged before the turn is untouched, and so is the index.
		expect(read("staged-by-user.ts")).toBe("mine\n");
		expect(await git("diff", "--cached", "--name-status")).toBe(indexBefore);
		expect(getTurnReview(root)?.reverted.size).toBe(4);

		expect(await applyTurnFiles(root, all, "restore")).toEqual({ status: "done" });
		expect(read("app.ts")).toBe("one\nchanged\nthree\n");
		expect(read("fresh.ts")).toBe("brand new\n");
		expect(read("new-name.ts")).toBe("keep me\n");
		expect(existsSync(join(root, "gone.ts"))).toBe(false);
		expect(getTurnReview(root)?.reverted.size).toBe(0);
	});

	it("refuses to overwrite edits made after the turn unless forced", async () => {
		await startTurn();
		write("app.ts", "agent\n");
		await endTurn();
		write("app.ts", "user fixed it afterwards\n");

		expect(await applyTurnFiles(root, ["app.ts"], "revert")).toEqual({ status: "conflict", paths: ["app.ts"] });
		expect(read("app.ts")).toBe("user fixed it afterwards\n");

		expect(await applyTurnFiles(root, ["app.ts"], "revert", true)).toEqual({ status: "done" });
		expect(read("app.ts")).toBe("one\ntwo\nthree\n");
	});

	it("shows nothing for a turn that changed no files, and hides the card while a turn runs", async () => {
		await startTurn();
		write("app.ts", "edited\n");
		await endTurn();
		expect(getTurnReview(root)).not.toBeNull();

		await startTurn();
		expect(getTurnReview(root)).toBeNull();
		await endTurn();
		expect(getTurnReview(root)).toBeNull();
	});

	it("never leaves the snapshot in git's own index", async () => {
		await startTurn();
		write("untracked.ts", "x\n");
		await endTurn();
		expect(getTurnReview(root)?.files.map((file) => file.path)).toEqual(["untracked.ts"]);
		expect(await git("status", "--porcelain")).toBe("?? untracked.ts");
	});

	// 用户开着 Word 时，Office 会在文档旁放一个 `~$report.docx`：它出现在快照里，
	// 但不是 agent 改的东西，不能计入「本轮改了哪些文件」。
	it("leaves Office lock files out of the turn's files", async () => {
		await startTurn();
		write("app.ts", "one\nchanged\nthree\n");
		write("~$report.docx", "owner\n");
		write("~WRL0001.tmp", "autosave\n");
		await endTurn();

		expect(getTurnReview(root)?.files.map((file) => file.path)).toEqual(["app.ts"]);
	});
});

describe("turn review across an app restart", () => {
	/** Forget everything in memory, as quitting the app does, and read the saved state back. */
	async function restart(): Promise<void> {
		await flushTurnReviewSaves();
		resetTurnReviews();
		await hydrateTurnReviews();
	}

	it("brings back the files, what was put back and the unsent comments", async () => {
		await startTurn();
		write("app.ts", "one\nchanged\nthree\n");
		write("fresh.ts", "brand new\n");
		await endTurn();
		expect(await applyTurnFiles(root, ["fresh.ts"], "revert")).toEqual({ status: "done" });
		addReviewComment(root, { path: "app.ts", side: "additions", start: 2, end: 2, body: "why?", excerpt: ["changed"] });
		setReviewNote(root, "overall");

		await restart();

		const review = getTurnReview(root);
		expect(review?.files.map((file) => file.path).sort()).toEqual(["app.ts", "fresh.ts"]);
		expect([...review!.reverted]).toEqual(["fresh.ts"]);
		expect(review?.comments).toEqual([expect.objectContaining({ id: "c1", body: "why?" })]);
		expect(review?.note).toBe("overall");
		// The restored review still drives the worktree: put the reverted file forward again.
		expect(await applyTurnFiles(root, ["fresh.ts"], "restore")).toEqual({ status: "done" });
		expect(read("fresh.ts")).toBe("brand new\n");
		// Ids keep counting past the saved ones, so removing one never removes another.
		addReviewComment(root, { path: "app.ts", side: "additions", start: 1, end: 1, body: "more", excerpt: ["one"] });
		expect(getTurnReview(root)?.comments.map((comment) => comment.id)).toEqual(["c1", "c2"]);
	});

	it("does not bring back a review the next turn already replaced", async () => {
		await startTurn();
		write("app.ts", "edited\n");
		await endTurn();
		await flushTurnReviewSaves();
		resetTurnReviews();
		await handleConversationEvent({
			type: "conversation-changed",
			conversation: { id: "s1", cwd: root, sessionPath: null, model: null, isStreaming: false },
		});
		// A turn starts before the saved state has been read back.
		await startTurn();
		await hydrateTurnReviews();
		expect(getTurnReview(root)).toBeNull();
	});

	it("drops a saved review whose snapshots git no longer has", async () => {
		await startTurn();
		write("app.ts", "edited\n");
		await endTurn();
		await flushTurnReviewSaves();
		const saved = storageFiles.get("turn-reviews.json")!;
		const missing = "0".repeat(40);
		storageFiles.set("turn-reviews.json", saved.replaceAll(getTurnReview(root)!.before, missing));

		resetTurnReviews();
		await hydrateTurnReviews();
		expect(getTurnReview(root)).toBeNull();
	});
});

describe("落盘审阅的键", () => {
	it("同一目录的两种写法只留一份，不因分隔符不同重复累积", async () => {
		const raw = "C:\\repo";
		const saved: TurnReview = {
			cwd: raw,
			repo: { kind: "repo", root: raw },
			before: "a".repeat(40),
			after: "b".repeat(40),
			files: [{ path: "x.ts", code: "M", additions: 1, deletions: 0, binary: false }],
			additions: 1,
			deletions: 0,
			reverted: new Set(),
			comments: [],
			note: "",
		};
		// 上一版存档用反斜杠作键；这次保存用归一化后的写法。
		storageFiles.set(
			"turn-reviews.json",
			JSON.stringify({ version: 1, reviews: [{ ...saved, reverted: [], repo: undefined, root: raw, savedAt: Date.now() }] }),
		);
		await saveReviews(new Map([["C:/repo", saved]]), new Map([["C:/repo", Date.now()]]));

		const file = JSON.parse(storageFiles.get("turn-reviews.json")!) as { reviews: unknown[] };
		expect(file.reviews).toHaveLength(1);
	});
});

describe("parseNumstatZ", () => {
	it("reads plain rows, renames and binary files", () => {
		const raw = "2\t1\tsrc/a.ts\0" + "0\t0\t\0old.ts\0new.ts\0" + "-\t-\timg.png\0";
		expect([...parseNumstatZ(raw)]).toEqual([
			["src/a.ts", { additions: 2, deletions: 1, binary: false }],
			["new.ts", { additions: 0, deletions: 0, binary: false }],
			["img.png", { additions: 0, deletions: 0, binary: true }],
		]);
	});
});
