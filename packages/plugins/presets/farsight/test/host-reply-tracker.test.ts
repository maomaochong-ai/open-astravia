import type { ConversationState } from "@astravia-org/plugin-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FarsightHostReplyTracker } from "../src/host-reply-tracker";

function conversation(id: string | null): ConversationState {
	return {
		id,
		cwd: id ? "C:/workspace" : null,
		sessionPath: null,
		model: null,
		isStreaming: false,
	};
}

describe("FarsightHostReplyTracker", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it("streams assistant deltas and resolves the reply on turn-end", async () => {
		const tracker = new FarsightHostReplyTracker();
		tracker.handleEvent({ type: "conversation-changed", conversation: conversation("session-a") });
		const texts: string[] = [];
		let started = 0;
		const watch = tracker.watch({
			recordId: "exec-1",
			onTurnStart: () => {
				started += 1;
			},
			onText: (text) => texts.push(text),
		});
		tracker.handleEvent({ type: "turn-start" });
		tracker.handleEvent({ type: "message-updated", delta: "你好" });
		tracker.handleEvent({ type: "message-updated", delta: "，世界" });
		expect(started).toBe(1);
		expect(texts).toEqual(["你好", "你好，世界"]);

		tracker.handleEvent({ type: "turn-end", stopReason: "stop" });
		await expect(watch.promise).resolves.toEqual({
			reply: "你好，世界",
			stopReason: "stop",
			sessionId: "session-a",
		});
	});

	it("starts a fresh streaming segment after an assistant message is finalized", async () => {
		const tracker = new FarsightHostReplyTracker();
		tracker.handleEvent({ type: "conversation-changed", conversation: conversation("session-a") });
		const texts: string[] = [];
		const watch = tracker.watch({ onText: (text) => texts.push(text) });
		tracker.handleEvent({ type: "turn-start" });
		tracker.handleEvent({ type: "message-updated", delta: "先看设置" });
		tracker.handleEvent({
			type: "message-added",
			message: { id: "m1", role: "assistant", text: "先看设置" },
		});
		// 同一轮里后续助手消息的 delta 不应拼在上一条消息后面。
		tracker.handleEvent({ type: "message-updated", delta: "再点确认" });
		expect(texts.at(-1)).toBe("再点确认");
		tracker.handleEvent({ type: "turn-end", stopReason: "stop" });
		await expect(watch.promise).resolves.toMatchObject({ reply: "再点确认" });
	});

	it("binds a watch created on the new-session page to the session created for the task", async () => {
		const tracker = new FarsightHostReplyTracker();
		const watch = tracker.watch({ recordId: "exec-new" });
		// 从新会话页创建会话：等待点应绑定到新会话而不是被当成会话切换丢弃。
		tracker.handleEvent({ type: "conversation-changed", conversation: conversation("session-new") });
		tracker.handleEvent({ type: "conversation-changed", conversation: conversation("session-other") });
		await expect(watch.promise).resolves.toEqual({ reply: "", stopReason: "session-changed" });
	});

	it("fulfills queued watches one turn at a time in creation order", async () => {
		const tracker = new FarsightHostReplyTracker();
		tracker.handleEvent({ type: "conversation-changed", conversation: conversation("session-a") });
		const events: string[] = [];
		const first = tracker.watch({ recordId: "exec-1", onText: (text) => events.push(`1:${text}`) });
		const second = tracker.watch({ recordId: "exec-2", onText: (text) => events.push(`2:${text}`) });

		tracker.handleEvent({ type: "turn-start" });
		tracker.handleEvent({ type: "message-updated", delta: "第一轮" });
		tracker.handleEvent({ type: "turn-end", stopReason: "stop" });
		await expect(first.promise).resolves.toMatchObject({ reply: "第一轮" });
		expect(events).toEqual(["1:第一轮"]);

		tracker.handleEvent({ type: "turn-start" });
		tracker.handleEvent({ type: "message-updated", delta: "第二轮" });
		tracker.handleEvent({ type: "turn-end", stopReason: "stop" });
		await expect(second.promise).resolves.toMatchObject({ reply: "第二轮" });
		expect(events).toEqual(["1:第一轮", "2:第二轮"]);
	});

	it("resolves pending watches with disposed when the tracker or watch is disposed", async () => {
		const tracker = new FarsightHostReplyTracker();
		tracker.handleEvent({ type: "conversation-changed", conversation: conversation("session-a") });
		const manual = tracker.watch({ recordId: "exec-manual" });
		const trackerOwned = tracker.watch({ recordId: "exec-owned" });
		manual.dispose();
		await expect(manual.promise).resolves.toEqual({ reply: "", stopReason: "disposed" });
		tracker.dispose();
		await expect(trackerOwned.promise).resolves.toEqual({ reply: "", stopReason: "disposed" });
		// 清理后的旧定时器不能再把 disposed 改成超时(null)。
		await vi.advanceTimersByTimeAsync(200_000);
		await expect(trackerOwned.promise).resolves.toEqual({ reply: "", stopReason: "disposed" });
	});

	it("times out with null when no host turn arrives", async () => {
		const tracker = new FarsightHostReplyTracker();
		const watch = tracker.watch({ timeoutMs: 1000 });
		await vi.advanceTimersByTimeAsync(1000);
		await expect(watch.promise).resolves.toBeNull();
	});
});
