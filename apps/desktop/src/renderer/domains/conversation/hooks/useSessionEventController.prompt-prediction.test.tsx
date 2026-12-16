// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import {
	conversationFeedAtom,
	createConversationFeedState,
	promptSuggestionsAtom,
} from "@shared/store/atoms";
import type { ChatConversationItem } from "@shared/store/atoms";
import type { SessionEvent } from "@astravia/runtime-core";
import { getDefaultStore } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useInlinePromptSuggestion } from "../components/input-bar/useInlinePromptSuggestion";
import { setChatStreamOwner } from "../services/chat-service";
import { useSessionEventController } from "./useSessionEventController";

/**
 * 「输入预测」这条链的可观察结果：一轮对话正常结束之后，建议要落到
 * `promptSuggestionsAtom` 的**同一个 runtimeId** 上，输入框才读得到并按空输入显示。
 *
 * 回归背景：设置里打开输入预测后对话界面没反应。渲染层链路由下面三条守住；
 * 主进程侧的开关持久化与专用模型偏好另有两处缺口（见 desktop 侧测试）。
 */
const RUNTIME = "session-1";

const base = {
	schemaVersion: 1 as const,
	channel: "runtime" as const,
	sessionId: RUNTIME,
	eventId: "event-1",
	source: "agent" as const,
};

function feedWithExchange(): ChatConversationItem[] {
	const store = getDefaultStore();
	const items = [
		{ id: "user-1", kind: "user", text: "帮我改一下登录页", timestamp: 1_000 },
		{
			id: "agent-1",
			kind: "agent",
			turnId: "turn-1",
			text: "已改成两步验证。",
			blocks: [],
			phase: "complete",
			timestamp: 2_000,
		},
	] as unknown as ChatConversationItem[];
	store.set(conversationFeedAtom, { ...createConversationFeedState(RUNTIME), items });
	return items;
}

function installBridge(options: { prediction: boolean; suggestions?: () => Promise<string[]> }) {
	const nextPromptSuggestions = vi.fn<(runtimeId: string, conversation: string) => Promise<string[]>>(
		async () => (options.suggestions ?? (async () => ["继续补一条测试"]))(),
	);
	vi.stubGlobal("astravia", {
		session: {
			nextPromptSuggestions,
			getHistorySince: () => new Promise(() => undefined),
			getFullHistory: () => new Promise(() => undefined),
		},
		config: { get: async () => ({ experimental: { promptPrediction: options.prediction } }) },
	});
	return { nextPromptSuggestions };
}

describe("输入预测在对话界面里的生效条件", () => {
	const store = getDefaultStore();

	beforeEach(() => {
		setChatStreamOwner(RUNTIME);
		vi.useFakeTimers();
		store.set(promptSuggestionsAtom, {});
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
		store.set(promptSuggestionsAtom, {});
	});

	it("开启后：一轮正常结束把建议写到当前会话的 id 上，输入框据此显示", async () => {
		const items = feedWithExchange();
		expect(items.length).toBeGreaterThan(0);
		const { nextPromptSuggestions } = installBridge({ prediction: true });

		const { result } = renderHook(() =>
			useSessionEventController({
				activeSessionRef: { current: { runtimeId: RUNTIME, cwd: "C:/workspace", sessionPath: "C:/s.jsonl" } },
			}),
		);
		act(() =>
			result.current.createSessionEventHandler(RUNTIME)({
				...base,
				type: "conversation.turn.completed",
				turnId: "turn-1",
				stopReason: "stop",
				timestamp: 3_000,
			} as SessionEvent),
		);
		await act(async () => {
			await vi.waitFor(() => expect(store.get(promptSuggestionsAtom)[RUNTIME]).toEqual(["继续补一条测试"]));
		});

		// 发给主进程的是最近几轮的文本摘录，不是空串。
		expect(nextPromptSuggestions).toHaveBeenCalledOnce();
		expect(String(nextPromptSuggestions.mock.calls[0]?.[1])).toContain("帮我改一下登录页");

		// 输入框（同一 store）空输入时应当把第一条显示为占位建议。
		const inline = renderHook(() =>
			useInlinePromptSuggestion({ runtimeId: RUNTIME, hasSession: true, isStreaming: false, placeholderVisible: true }),
		);
		expect(inline.result.current.visible).toBe(true);
		expect(inline.result.current.suggestion).toBe("继续补一条测试");
	});

	it("关闭时不发起任何预测请求", async () => {
		feedWithExchange();
		const { nextPromptSuggestions } = installBridge({ prediction: false });

		const { result } = renderHook(() =>
			useSessionEventController({
				activeSessionRef: { current: { runtimeId: RUNTIME, cwd: "C:/workspace", sessionPath: "C:/s.jsonl" } },
			}),
		);
		act(() =>
			result.current.createSessionEventHandler(RUNTIME)({
				...base,
				type: "conversation.turn.completed",
				turnId: "turn-1",
				stopReason: "stop",
				timestamp: 3_000,
			} as SessionEvent),
		);
		await act(async () => {
			await Promise.resolve();
		});

		expect(nextPromptSuggestions).not.toHaveBeenCalled();
		expect(store.get(promptSuggestionsAtom)[RUNTIME]).toBeUndefined();
	});

	it("返回时已经开了新一轮：迟到的建议丢弃，不会盖到新回合上", async () => {
		feedWithExchange();
		let resolveSuggestions: ((value: string[]) => void) | undefined;
		installBridge({
			prediction: true,
			suggestions: () =>
				new Promise<string[]>((resolve) => {
					resolveSuggestions = resolve;
				}),
		});

		const { result } = renderHook(() =>
			useSessionEventController({
				activeSessionRef: { current: { runtimeId: RUNTIME, cwd: "C:/workspace", sessionPath: "C:/s.jsonl" } },
			}),
		);
		const send = (event: SessionEvent) => act(() => result.current.createSessionEventHandler(RUNTIME)(event));
		send({
			...base,
			type: "conversation.turn.completed",
			turnId: "turn-1",
			stopReason: "stop",
			timestamp: 3_000,
		} as SessionEvent);
		// 用户在建议回来之前又发了一条。
		send({ ...base, type: "conversation.turn.started", turnId: "turn-2", timestamp: 4_000 } as SessionEvent);

		await act(async () => {
			resolveSuggestions?.(["过期的建议"]);
			await Promise.resolve();
		});

		expect(store.get(promptSuggestionsAtom)[RUNTIME]).toBeUndefined();
	});
});
