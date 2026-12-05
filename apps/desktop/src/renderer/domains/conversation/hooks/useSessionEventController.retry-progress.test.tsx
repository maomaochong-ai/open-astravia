// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { conversationFeedAtom, createConversationFeedState, retryProgressAtom } from "@shared/store/atoms";
import type { AssistantMessage } from "@astravia/ai";
import type { SessionEvent } from "@astravia/runtime-core";
import { getDefaultStore } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setChatStreamOwner } from "../services/chat-service";
import { useSessionEventController } from "./useSessionEventController";

const base = {
	schemaVersion: 1 as const,
	channel: "runtime" as const,
	sessionId: "session-1",
	eventId: "event-1",
	source: "agent" as const,
	timestamp: 1_000,
};
const partial = { role: "assistant", content: [{ type: "text", text: "back" }] } as unknown as AssistantMessage;
const assistant = {
	...base,
	channel: "assistant" as const,
	turnId: "turn-2",
	modelCallIndex: 0,
	partial,
};
const retryStart = (attempt: number): SessionEvent => ({
	...base,
	type: "retry.start",
	attempt,
	maxAttempts: 3,
	delayMs: 2_000,
	errorMessage: "terminated",
});

describe("automatic retry progress", () => {
	const store = getDefaultStore();
	beforeEach(() => {
		vi.useFakeTimers();
		setChatStreamOwner("session-1");
		store.set(conversationFeedAtom, createConversationFeedState("session-1"));
		store.set(retryProgressAtom, null);
		vi.stubGlobal("astravia", {
			session: { getFullHistory: () => new Promise(() => undefined) },
			config: { get: async () => ({ experimental: { promptPrediction: false } }) },
		});
	});
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	function openSession() {
		const { result } = renderHook(() =>
			useSessionEventController({
				activeSessionRef: {
					current: { runtimeId: "session-1", cwd: "/workspace", sessionPath: "/session.jsonl" },
				},
			}),
		);
		return (event: SessionEvent) => act(() => result.current.createSessionEventHandler("session-1")(event));
	}

	// Runtime 要等整个重试回合（含所有工具轮次）跑完才发 retry.end。
	it("stops showing reconnecting once the retried reply produces output, long before retry.end", () => {
		const send = openSession();
		send({ ...base, type: "conversation.turn.started", turnId: "turn-1" });
		send(retryStart(1));
		send({ ...base, type: "conversation.turn.started", turnId: "turn-2" });
		send({ ...assistant, type: "thinking_start", contentIndex: 0 });
		expect(store.get(retryProgressAtom)).toBeNull();

		// 同一回合内再次断开时会重新提示，并再次恢复。
		send(retryStart(2));
		expect(store.get(retryProgressAtom)).toMatchObject({ attempt: 2 });
		send({ ...assistant, type: "text_delta", contentIndex: 0, delta: "back" });
		expect(store.get(retryProgressAtom)).toBeNull();
	});

	it("keeps showing reconnecting while the retried request fails without output", () => {
		const send = openSession();
		send(retryStart(1));
		send({ ...assistant, type: "start" });
		send({ ...assistant, type: "error", reason: "error" as const, error: partial });
		expect(store.get(retryProgressAtom)).toMatchObject({ attempt: 1 });
		send({ ...base, type: "retry.end", success: false, attempt: 1, finalError: "terminated" });
		expect(store.get(retryProgressAtom)).toBeNull();
	});
});
