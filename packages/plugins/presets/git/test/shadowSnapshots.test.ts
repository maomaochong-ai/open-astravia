import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { PluginCommandApi } from "@astravia-org/plugin-sdk";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setGitCommand, setStorageApi } from "../src/git/runtime";
import { DEFAULT_SETTINGS, saveSettings } from "../src/git/settings";
import {
	parseIndexSizes,
	parseObjectStoreBytes,
	SHADOW_LARGE_FILE_BYTES,
	SHADOW_MAX_NEW_FILES,
	shadowRepoName,
} from "../src/git/snapshotRepo";
import {
	applyTurnFiles,
	flushTurnReviewSaves,
	getTurnReview,
	handleConversationEvent,
	hydrateTurnReviews,
	resetTurnReviews,
	settleTurnReviews,
} from "../src/git/turnReview";
import { snapshotFileDiff } from "../src/git/turnSnapshot";
import { awaitCommandsIdle, gitAsync, gitOk } from "./git-run";

/** 一个不受 git 管理的项目目录（SVN 检出，或普通文件夹）。 */
let root: string;
/** 顶替用户 home：影子仓库落在 `<home>/.astravia/turn-snapshots`。 */
let home: string;
const storageFiles = new Map<string, string>();

const write = (path: string, content: string | Buffer): void => {
	mkdirSync(dirname(join(root, path)), { recursive: true });
	writeFileSync(join(root, path), content);
};
const read = (path: string): string => readFileSync(join(root, path), "utf8");

function shadowDir(): string {
	return join(home, ".astravia", "turn-snapshots", shadowRepoName(root));
}

const shadowGit = (...args: string[]): Promise<string> =>
	gitOk([`--git-dir=${shadowDir()}`, ...args]);

/** 真实 git，带上夹具 home，并且只允许在项目目录里跑。 */
function fixtureCommand(): PluginCommandApi {
	return {
		appIcon: async () => null,
		spawn: async () => {
			throw new Error("not used");
		},
		run: async (_file, args = [], options) => {
			if (options?.cwd !== root) throw new Error("Fixture command escaped the project directory");
			return gitAsync(args, {
				cwd: root,
				env: { ...process.env, HOME: home, USERPROFILE: home, GIT_CONFIG_NOSYSTEM: "1", ...options.env },
			});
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
	root = realpathSync(mkdtempSync(join(tmpdir(), "astravia-shadow-project-")));
	home = realpathSync(mkdtempSync(join(tmpdir(), "astravia-shadow-home-")));
	write("app.ts", "one\ntwo\nthree\n");
	write("gone.ts", "bye\n");
	write(".svn/wc.db", "svn bookkeeping\n");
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
	rmSync(root, { recursive: true, force: true, maxRetries: 60, retryDelay: 100 });
	rmSync(home, { recursive: true, force: true });
}, 120_000);

describe("不是 Git 仓库的目录里的本轮审阅", () => {
	it("能列出、diff、撤回与恢复本轮文件，且不给项目添任何东西", async () => {
		await startTurn();
		write("app.ts", "one\nchanged\nthree\n");
		write("fresh.ts", "brand new\n");
		rmSync(join(root, "gone.ts"));
		await endTurn();

		const review = getTurnReview(root);
		expect(review?.repo.kind).toBe("shadow");
		expect(review?.files.map((file) => `${file.code} ${file.path}`).sort()).toEqual(["A fresh.ts", "D gone.ts", "M app.ts"]);
		const app = review!.files.find((file) => file.path === "app.ts")!;
		expect(await snapshotFileDiff(review!.repo, review!.before, review!.after, app)).toContain("+changed");

		const all = review!.files.map((file) => file.path);
		expect(await applyTurnFiles(root, all, "revert")).toEqual({ status: "done" });
		expect(read("app.ts")).toBe("one\ntwo\nthree\n");
		expect(read("gone.ts")).toBe("bye\n");
		expect(existsSync(join(root, "fresh.ts"))).toBe(false);

		expect(await applyTurnFiles(root, all, "restore")).toEqual({ status: "done" });
		expect(read("app.ts")).toBe("one\nchanged\nthree\n");
		expect(read("fresh.ts")).toBe("brand new\n");
		expect(existsSync(join(root, "gone.ts"))).toBe(false);

		// 项目里不会多出 `.git`；快照住在数据目录下。
		expect(readdirSync(root).sort()).toEqual([".svn", "app.ts", "fresh.ts"]);
		expect(existsSync(join(shadowDir(), "HEAD"))).toBe(true);
	});

	it("不把其它版本控制的记账目录与依赖目录收进来", async () => {
		await startTurn();
		write(".svn/wc.db", "svn rewrote this\n");
		write("node_modules/lib/index.js", "installed\n");
		write("src/feature.ts", "export {};\n");
		await endTurn();

		expect(getTurnReview(root)?.files.map((file) => file.path)).toEqual(["src/feature.ts"]);
	});

	it("列出新出现的大文件但不存内容，因此也撤不回", async () => {
		await startTurn();
		write("assets/video.bin", Buffer.alloc(SHADOW_LARGE_FILE_BYTES, 7));
		write("app.ts", "edited\n");
		await endTurn();

		const review = getTurnReview(root)!;
		const video = review.files.find((file) => file.path === "assets/video.bin");
		expect(video).toMatchObject({ code: "A", skipped: true });
		expect(await applyTurnFiles(root, ["assets/video.bin"], "revert")).toEqual({ status: "done" });
		expect(existsSync(join(root, "assets/video.bin"))).toBe(true);
		expect(getTurnReview(root)?.reverted.has("assets/video.bin")).toBe(false);
		// 它的字节不会留在存储里。
		expect(Number(/size: (\d+)/.exec(await shadowGit("count-objects", "-v"))?.[1]) * 1024).toBeLessThan(
			SHADOW_LARGE_FILE_BYTES,
		);

		// 后续轮次既不重新哈希它，也不把它报成改动。
		await startTurn();
		write("assets/video.bin", Buffer.alloc(SHADOW_LARGE_FILE_BYTES + 1, 8));
		write("app.ts", "edited again\n");
		await endTurn();
		expect(getTurnReview(root)?.files.map((file) => file.path)).toEqual(["app.ts"]);
	});

	it("只留最新一份审阅需要的东西", async () => {
		await startTurn();
		write("app.ts", "first turn\n");
		await endTurn();
		const first = getTurnReview(root)!;

		await startTurn();
		write("app.ts", "second turn\n");
		await endTurn();
		await startTurn();
		write("app.ts", "third turn\n");
		await endTurn();

		const latest = getTurnReview(root)!;
		await expect(shadowGit("cat-file", "-e", `${first.before}^{tree}`)).rejects.toThrow();
		expect(await shadowGit("cat-file", "-t", latest.before)).toBe("tree");
		expect(await shadowGit("cat-file", "-t", latest.after)).toBe("tree");
	});

	it("重启后仍在", async () => {
		await startTurn();
		write("app.ts", "edited\n");
		await endTurn();
		await flushTurnReviewSaves();
		resetTurnReviews();
		await hydrateTurnReviews();

		const review = getTurnReview(root);
		// gitDir 由 git 展开的 home 拼出，Windows 上是正斜杠；只比较来源与位置。
		expect(review?.repo).toMatchObject({ kind: "shadow", root });
		expect(existsSync(join(shadowDir(), "HEAD"))).toBe(true);
		expect(await applyTurnFiles(root, ["app.ts"], "revert")).toEqual({ status: "done" });
		expect(read("app.ts")).toBe("one\ntwo\nthree\n");
	});

	it("目录里嵌套的 Git 仓库（哪怕没有提交）也不参与快照", async () => {
		write("tools/sub/readme.md", "inner\n");
		await gitOk(["init", "-q"], { cwd: join(root, "tools/sub") });
		await startTurn();
		write("tools/sub/readme.md", "inner, edited\n");
		write("app.ts", "edited\n");
		await endTurn();

		expect(getTurnReview(root)?.files.map((file) => file.path)).toEqual(["app.ts"]);
	});

	it("目录被停用后审阅立刻下线", async () => {
		await startTurn();
		write("app.ts", "edited\n");
		await endTurn();
		expect(getTurnReview(root)).not.toBeNull();

		// 用户塞进一个巨大的目录：下一次快照（撤回前的冲突检查）就会放弃。
		for (let i = 0; i <= SHADOW_MAX_NEW_FILES; i++) write(`many/${i}.txt`, "");
		await expect(applyTurnFiles(root, ["app.ts"], "revert")).rejects.toThrow();

		expect(getTurnReview(root)).toBeNull();
		expect(read("app.ts")).toBe("edited\n");
		// 永久停用：后续轮次不再取快照。
		await startTurn();
		write("app.ts", "edited again\n");
		await endTurn();
		expect(getTurnReview(root)).toBeNull();
		expect(await shadowGit("for-each-ref", "refs/astravia/")).toBe("");
	}, 120_000);

	it("设置 → 存储空间删掉快照后会自动重建", async () => {
		await startTurn();
		write("app.ts", "edited\n");
		await endTurn();
		rmSync(join(home, ".astravia", "turn-snapshots"), { recursive: true, force: true });

		// 目录被删时正在跑的那一轮丢掉审阅；下一轮重新建好。
		await startTurn();
		write("app.ts", "edited again\n");
		await endTurn();
		await startTurn();
		write("app.ts", "edited a third time\n");
		await endTurn();

		expect(getTurnReview(root)?.files.map((file) => file.path)).toEqual(["app.ts"]);
		expect(existsSync(join(shadowDir(), "HEAD"))).toBe(true);
	});

	it("不碰 Astravia 自己的对话目录", async () => {
		root = join(home, ".astravia", "conversation", "c1");
		mkdirSync(root, { recursive: true });
		await handleConversationEvent({
			type: "conversation-changed",
			conversation: { id: "s2", cwd: root, sessionPath: null, model: null, isStreaming: false },
		});
		await startTurn();
		write("notes.md", "written by the agent\n");
		await endTurn();

		expect(getTurnReview(root)).toBeNull();
		expect(existsSync(join(shadowDir()))).toBe(false);
	});

	it("设置限成「仅 Git 仓库」时不开影子仓库", async () => {
		storageFiles.set("settings.json", JSON.stringify({ turnReview: "git" }));
		await hydrateTurnReviews();
		rmSync(root, { recursive: true, force: true, maxRetries: 60, retryDelay: 100 });
		root = realpathSync(mkdtempSync(join(tmpdir(), "astravia-shadow-git-only-")));
		write("report.docx", "draft");
		await handleConversationEvent({
			type: "conversation-changed",
			conversation: { id: "s2", cwd: root, sessionPath: null, model: null, isStreaming: false },
		});
		await startTurn();
		write("report.docx", "final");
		await endTurn();

		expect(getTurnReview(root)).toBeNull();
		expect(existsSync(join(shadowDir()))).toBe(false);
	});

	it("改成「仅 Git 仓库」后，普通目录的卡片立即消失", async () => {
		await hydrateTurnReviews();
		await startTurn();
		write("app.ts", "changed\n");
		await endTurn();
		expect(getTurnReview(root)).not.toBeNull();

		await saveSettings({ ...DEFAULT_SETTINGS, turnReview: "git" });

		expect(getTurnReview(root)).toBeNull();
	});

	it("审阅位于默认工作区目录（在数据目录下）里的项目", async () => {
		root = join(home, ".astravia", "workspace", "测试");
		mkdirSync(root, { recursive: true });
		write("notes.txt", "旧备注\n");
		await handleConversationEvent({
			type: "conversation-changed",
			conversation: { id: "s2", cwd: root, sessionPath: null, model: null, isStreaming: false },
		});
		await startTurn();
		write("notes.txt", "旧备注\n新备注\n");
		await endTurn();

		expect(getTurnReview(root)?.files.map((file) => file.path)).toEqual(["notes.txt"]);
		expect(existsSync(join(shadowDir()))).toBe(true);
	});

	it("文件太多时永久停止给该目录取快照", async () => {
		for (let i = 0; i <= SHADOW_MAX_NEW_FILES; i++) write(`many/${i}.txt`, "");
		await startTurn();
		write("app.ts", "edited\n");
		await endTurn();

		expect(getTurnReview(root)).toBeNull();
		expect(await shadowGit("config", "--get", "astravia.disabled")).toBe("true");
	}, 120_000);
});

describe("parseIndexSizes", () => {
	it("按 stat 行把路径与大小配对", () => {
		const raw =
			"a.txt\0  ctime: 1:0\n  mtime: 1:0\n  dev: 1\tino: 2\n  uid: 501\tgid: 20\n  size: 3\tflags: 0\n" +
			"dir/b c.bin\0  ctime: 1:0\n  size: 6000000\tflags: 0\n";
		expect([...parseIndexSizes(raw)]).toEqual([
			["a.txt", 3],
			["dir/b c.bin", 6_000_000],
		]);
	});
});

describe("parseObjectStoreBytes", () => {
	it("把松散、打包与垃圾对象的体积相加（git 按 KiB 报）", () => {
		expect(parseObjectStoreBytes("count: 4\nsize: 10\nin-pack: 2\nsize-pack: 20\nsize-garbage: 1\n")).toBe(31 * 1024);
	});
});
