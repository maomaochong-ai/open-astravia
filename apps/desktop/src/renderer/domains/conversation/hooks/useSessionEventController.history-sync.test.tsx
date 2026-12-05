// @vitest-environment jsdom

import type { HistoryEntry, SessionEvent } from "@astravia/runtime-core";
import { conversationFeedAtom, createConversationFeedState } from "@shared/store/atoms";
import type { HistoryDelta } from "@/shared/history-delta";
import { act, renderHook } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setChatStreamOwner } from "../services/chat-service";
import { useSessionEventController } from "./useSessionEventController";

const base = {
	schemaVersion: 1 as const,
	channel: "runtime" as const,
	sessionId: "session-1",
	source: "runtime-core" as const,
};

function turnCancelled(eventId: string, turnId: string): SessionEvent {
	return { ...base, type: "conversation.turn.cancelled", eventId, timestamp: 1, turnId } as SessionEvent;
}

/** 手动控制何时落地，才能观察两次重载是否同时在飞。 */
function createDeferredHistory() {
	const deferred: Array<(delta: HistoryDelta) => void> = [];
	const calls: Array<{ cursor: unknown }> = [];
	const getHistorySince = vi.fn((_sessionId: string, cursor: unknown) => {
		calls.push({ cursor });
		return new Promise<HistoryDelta>((resolve) => {
			deferred.push(resolve);
		});
	});
	return { calls, deferred, getHistorySince };
}

function fullDelta(items: HistoryEntry[]): HistoryDelta {
	const last = items.at(-1) as { entryId?: string } | undefined;
	return { mode: "full", items, length: items.length, anchorEntryId: last?.entryId ?? null };
}

async function settle(): Promise<void> {
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
}

describe("useSessionEventController 全量历史重载", () => {
	const store = getDefaultStore();
	let history: ReturnType<typeof createDeferredHistory>;

	beforeEach(() => {
		setChatStreamOwner("session-1");
		store.set(conversationFeedAtom, createConversationFeedState("session-1"));
		history = createDeferredHistory();
		vi.stubGlobal("astravia", {
			session: { getHistorySince: history.getHistorySince },
			config: { get: async () => ({ experimental: { promptPrediction: false } }) },
		});
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	// 每次重载都要经 IPC 反序列化整份历史再 fullHistoryToChat 重建成列表，成本随上下文线性增长。
	// 两个 Turn 紧接着收尾时若各自发起一次，大上下文下两份构建峰值会叠在同一个渲染进程里。
	it("在飞期间再来的终态事件只在落地后再跑一次", async () => {
		const activeSessionRef = {
			current: { runtimeId: "session-1", cwd: "C:/workspace", sessionPath: "C:/sessions/session-1.jsonl" },
		};
		const { result } = renderHook(() => useSessionEventController({ activeSessionRef }));

		act(() => result.current.createSessionEventHandler("session-1")(turnCancelled("e1", "turn-1")));
		expect(history.getHistorySince).toHaveBeenCalledTimes(1);

		act(() => result.current.createSessionEventHandler("session-1")(turnCancelled("e2", "turn-2")));
		expect(history.getHistorySince).toHaveBeenCalledTimes(1);

		history.deferred[0]?.(fullDelta([]));
		await settle();
		expect(history.getHistorySince).toHaveBeenCalledTimes(2);

		history.deferred[1]?.(fullDelta([]));
		await settle();
		expect(history.getHistorySince).toHaveBeenCalledTimes(2);
	});

	/*
	 * 第二次重载必须带上第一次落地时的游标：不带游标每次都退化成全量，
	 * 大上下文下「每轮都重传整份历史」的成本一点没省掉。
	 */
	it("落地后把游标交给下一次重载，增量只追加不清空已有条目", async () => {
		const activeSessionRef = {
			current: { runtimeId: "session-1", cwd: "C:/workspace", sessionPath: "C:/sessions/session-1.jsonl" },
		};
		const { result } = renderHook(() => useSessionEventController({ activeSessionRef }));

		act(() => result.current.createSessionEventHandler("session-1")(turnCancelled("e1", "turn-1")));
		expect(history.calls[0]?.cursor).toBeNull();

		const first = [
			{ type: "message", entryId: "u1", timestamp: 1, message: { role: "user", content: "hi" } },
		] as unknown as HistoryEntry[];
		history.deferred[0]?.(fullDelta(first));
		await settle();

		act(() => result.current.createSessionEventHandler("session-1")(turnCancelled("e2", "turn-2")));
		expect(history.calls[1]?.cursor).toEqual({ length: 1, anchorEntryId: "u1" });

		const appended = [
			{ type: "message", entryId: "a1", timestamp: 2, message: { role: "assistant", content: "hello" } },
		] as unknown as HistoryEntry[];
		history.deferred[1]?.({ mode: "delta", items: appended, length: 2, anchorEntryId: "a1" });
		await settle();

		const ids = store.get(conversationFeedAtom).items.map((item) => item.id);
		expect(ids).toContain("u1");
		expect(ids).toContain("a1");
	});
});
