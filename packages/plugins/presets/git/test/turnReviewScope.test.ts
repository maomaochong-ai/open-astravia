import { mkdtempSync, readdirSync, realpathSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PluginCommandApi, PluginFsEntry } from "@astravia-org/plugin-sdk";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setFsApi, setGitCommand, setStorageApi } from "../src/git/runtime";
import { DEFAULT_SETTINGS, loadSettings, parseTurnReviewScope, saveSettings } from "../src/git/settings";
import { getTurnReview, handleConversationEvent, hydrateTurnReviews, resetTurnReviews } from "../src/git/turnReview";

/**
 * 「本轮改动卡」作用范围设置：所有目录 / 仅 Git 仓库 / 关闭。
 *
 * 配置的是**取样**而不是渲染，所以「关闭」与「仅 Git 仓库」在普通目录里只表现成
 * 「一张卡片都没有」，取样阶段就停了。三种范围下真正的快照行为（影子仓库、撤回）
 * 由 shadowSnapshots.test.ts 覆盖，这里只钉住设置本身的合同。
 */

const PREFIX = join(tmpdir(), "astravia-review-scope-");
const SETTINGS_PATH = "settings.json";
let root: string;
const storageFiles = new Map<string, string>();

function hostFs(): {
	readDir: (dir: string) => Promise<PluginFsEntry[]>;
	readFile: (path: string) => Promise<{ content: string; encoding: "utf8" }>;
} {
	return {
		readDir: async (dir: string) =>
			readdirSync(dir, { withFileTypes: true }).map((entry) => {
				const path = join(dir, entry.name);
				const stats = entry.isDirectory() ? null : statSync(path);
				return {
					name: entry.name,
					path,
					isDirectory: entry.isDirectory(),
					size: stats?.size ?? 0,
					modifiedAt: stats?.mtimeMs ?? 0,
				};
			}),
		readFile: async (path: string) => ({ content: "", encoding: "utf8" as const }),
	};
}

/** git 一律回「不是仓库」：这些用例只关心设置如何决定取样范围。 */
function notARepo(): PluginCommandApi {
	return {
		appIcon: async () => null,
		spawn: async () => {
			throw new Error("not used");
		},
		run: async (_file, args = []) =>
			args[0] === "--version"
				? { exitCode: 0, stdout: "git version 2.43.0\n", stderr: "" }
				: { exitCode: 128, stdout: "", stderr: "fatal: not a git repository" },
	};
}

async function runOneTurn(): Promise<void> {
	await handleConversationEvent({ type: "turn-start" });
	await handleConversationEvent({ type: "turn-end", stopReason: "stop" });
}

beforeEach(async () => {
	root = realpathSync(mkdtempSync(PREFIX));
	setGitCommand(notARepo());
	setFsApi(hostFs() as never);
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

afterEach(() => {
	resetTurnReviews();
	if (root.startsWith(realpathSync(tmpdir()))) rmSync(root, { recursive: true, force: true, maxRetries: 60, retryDelay: 100 });
});

describe("本轮改动卡的作用范围设置", () => {
	it("设为关闭后完全不取样，普通目录里连卡片都不出现", async () => {
		storageFiles.set(SETTINGS_PATH, JSON.stringify({ turnReview: "off" }));
		await hydrateTurnReviews();
		await runOneTurn();

		expect(getTurnReview(root)).toBeNull();
	});

	it("设为仅 Git 仓库时，普通目录不生成卡片", async () => {
		storageFiles.set(SETTINGS_PATH, JSON.stringify({ turnReview: "git" }));
		await hydrateTurnReviews();
		await runOneTurn();

		expect(getTurnReview(root)).toBeNull();
	});
});

describe("作用范围设置的读写", () => {
	it("未写过的值一律回落到所有目录", async () => {
		storageFiles.set(SETTINGS_PATH, JSON.stringify({ turnReview: "nonsense" }));

		expect((await loadSettings()).turnReview).toBe("all");
		expect(parseTurnReviewScope("git")).toBe("git");
		expect(parseTurnReviewScope(undefined)).toBeNull();
	});

	it("保存后读回同一份设置", async () => {
		await saveSettings({ ...DEFAULT_SETTINGS, turnReview: "git" });

		expect((await loadSettings()).turnReview).toBe("git");
	});
});
