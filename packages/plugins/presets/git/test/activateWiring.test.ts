import type { PluginContext } from "@astravia-org/plugin-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * `activate` 只做装配，真正的快照/评审逻辑在 `turnReview.ts` 里（已有端到端测试）。
 * 这里盯的是装配本身：宿主事件有没有被转发过去、会话 API 有没有交出去。
 * 曾经这三行连接被一次重构丢掉，于是「本轮改动」卡在会话里再也没出现过。
 */
const mocks = vi.hoisted(() => ({
	handleConversationEvent: vi.fn(async (_event: unknown) => {}),
	hydrateTurnReviews: vi.fn(async () => {}),
}));
vi.mock("../src/git/turnReview", async (importOriginal) => {
	const actual = await importOriginal<typeof import("../src/git/turnReview")>();
	return { ...actual, ...mocks };
});

import plugin from "../src/index";
import { getConversationApi } from "../src/git/runtime";

/** 只实现激活过程会碰到的宿主面；git 输出留空，本测试不关心仓库内容。 */
function createHostContext(): { ctx: PluginContext; emit: (event: unknown) => void } {
	const disposable = { dispose: () => {} };
	const listeners: Array<(event: unknown) => void> = [];
	const conversation = {
		on: (listener: (event: unknown) => void) => {
			listeners.push(listener);
			return disposable;
		},
		sendPrompt: async () => ({ status: "sent" }),
	};
	const ctx = {
		permissions: { has: () => true, require: () => {} },
		command: {
			run: async (_file: string, args: string[] = []) => ({
				stdout: args[0] === "--version" ? "git version 2.45.0" : "",
				stderr: "",
				exitCode: 0,
			}),
		},
		fs: {},
		official: { sessions: { onRunningChanged: () => disposable } },
		storage: { get: async () => null, set: async () => {}, delete: async () => {} },
		ai: {},
		ui: {
			registerActivityTab: () => disposable,
			registerHeaderAction: () => disposable,
			registerWorkspaceView: () => disposable,
			registerTurnCard: () => disposable,
			setActivityTabVisible: () => {},
			openActivityTab: () => {},
			setActivityPanelWidth: () => {},
			notify: () => {},
		},
		conversation,
		agent: { registerHook: () => disposable },
		fileExplorer: {
			getWorkspaceRoots: () => [],
			onDidChangeFiles: () => disposable,
			registerDecorationProvider: () => disposable,
		},
	} as unknown as PluginContext;
	return {
		ctx,
		emit: (event) => {
			for (const listener of listeners) listener(event);
		},
	};
}

afterEach(() => {
	plugin.deactivate?.();
	mocks.handleConversationEvent.mockClear();
	mocks.hydrateTurnReviews.mockClear();
});

describe("git plugin activate wiring", () => {
	it("hands the conversation API to the plugin and replays saved reviews", () => {
		// 未激活时「发给 Agent」拿不到 API——面板不该在别的插件激活前就能用。
		expect(() => getConversationApi()).toThrow(/conversation API not initialized/);

		const { ctx } = createHostContext();
		plugin.activate?.(ctx);

		expect(getConversationApi()).toBe(ctx.conversation);
		expect(mocks.hydrateTurnReviews).toHaveBeenCalledTimes(1);
	});

	it("forwards turn lifecycle events to the turn-review snapshots", () => {
		const { ctx, emit } = createHostContext();
		plugin.activate?.(ctx);

		emit({ type: "conversation-changed", conversation: { cwd: "C:/repo", id: "s1" } });
		emit({ type: "turn-start", turnId: "t1" });
		emit({ type: "turn-end", turnId: "t1", stopReason: "stop" });

		expect(mocks.handleConversationEvent.mock.calls.map(([event]) => (event as { type: string }).type)).toEqual([
			"conversation-changed",
			"turn-start",
			"turn-end",
		]);
	});
});
