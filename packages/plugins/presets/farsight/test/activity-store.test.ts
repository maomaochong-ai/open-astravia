import { describe, expect, it } from "vitest";
import { FarsightActivityStore } from "../src/activity-store";
import type { OperationStep } from "../src/model";

const annotation: OperationStep = {
	id: "step-guide",
	text: "点击发送",
	target: "#0",
	status: "done",
	kind: "guide_point",
	guide: "point",
	point: { x: 100, y: 100 },
};

function startRun(store: FarsightActivityStore, withSubmissionKind = true): void {
	store.beginExecution({
		goal: "给新会话下达任务",
		source: "voice",
		mode: "drive",
		target: "own-window",
		steps: [],
		trace: [],
		sessionId: null,
		...(withSubmissionKind ? { submissionKind: "suggestion" as const } : {}),
	});
}

describe("FarsightActivityStore", () => {
	it("keeps active execution and events when a new session is created from the new-session page", () => {
		const store = new FarsightActivityStore();
		startRun(store);
		store.pushEvent({ type: "service", text: "正在创建会话" });
		store.upsertAnnotation(annotation);
		store.setAnswer("答案卡片");
		const before = store.getState();

		store.setConversationId("session-created");

		const after = store.getState();
		expect(after.conversationId).toBe("session-created");
		expect(after.active).toMatchObject({
			goal: "给新会话下达任务",
			sessionId: "session-created",
			submissionKind: "suggestion",
		});
		expect(after.active?.id).toBe(before.active?.id);
		expect(after.events).toEqual(before.events);
		expect(after.annotations).toEqual(before.annotations);
		expect(after.answer).toBe("答案卡片");
	});

	it("clears stale activity when switching from an existing session to a different one", () => {
		const store = new FarsightActivityStore();
		store.setConversationId("session-old");
		startRun(store, false);
		store.updateExecution({ sessionId: "session-old" });
		store.pushEvent({ type: "service", text: "旧会话事件" });
		store.upsertAnnotation(annotation);
		store.setAnswer("旧答案");

		store.setConversationId("session-new");

		expect(store.getState()).toMatchObject({
			conversationId: "session-new",
			active: null,
			events: [],
			annotations: [],
			answer: null,
		});
	});

	it("clears stale activity when the current session is explicitly removed", () => {
		const store = new FarsightActivityStore();
		store.setConversationId("session-old");
		startRun(store, false);
		store.pushEvent({ type: "service", text: "旧会话事件" });
		store.upsertAnnotation(annotation);
		store.setAnswer("旧答案");

		store.setConversationId(null);

		expect(store.getState()).toMatchObject({
			conversationId: null,
			active: null,
			events: [],
			annotations: [],
			answer: null,
		});
	});

	it("keeps the recordId on active execution so record pages can follow the live run", () => {
		const store = new FarsightActivityStore();
		store.beginExecution({
			recordId: "exec-live",
			goal: "实时任务",
			source: "text",
			mode: "drive",
			target: "own-window",
			steps: [],
			trace: [],
			sessionId: "session-1",
		});
		expect(store.getState().active?.recordId).toBe("exec-live");
		store.updateExecution({ round: 2, steps: [{ text: "打开页面", target: "-", status: "running" }] });
		expect(store.getState().active).toMatchObject({ recordId: "exec-live", round: 2 });
	});

	it("tracks host reply stream snapshots per record and binds them when a new session is created", () => {
		const store = new FarsightActivityStore();
		store.beginHostReplyStream("exec-host", null);
		store.updateHostReplyText("exec-host", "第一段");
		store.setConversationId("session-created");
		expect(store.getState().hostStreams[0]).toMatchObject({
			recordId: "exec-host",
			conversationId: "session-created",
			text: "第一段",
			status: "streaming",
		});
		store.finishHostReplyStream("exec-host", "最终回复");
		expect(store.getState().hostStreams[0]).toMatchObject({ status: "done", text: "最终回复" });
		store.clearHostReplyStream("exec-host");
		expect(store.getState().hostStreams).toEqual([]);
	});

	it("drops host reply streams from the previous session when switching conversations", () => {
		const store = new FarsightActivityStore();
		store.setConversationId("session-a");
		store.beginHostReplyStream("exec-a", "session-a");
		store.updateHostReplyText("exec-a", "旧会话流");
		store.setConversationId("session-b");
		expect(store.getState().hostStreams).toEqual([]);
	});

	it("preserves submissionKind across execution updates and does not clear on the same conversation id", () => {
		const store = new FarsightActivityStore();
		store.setConversationId("session-1");
		startRun(store);
		store.updateExecution({ sessionId: "session-1", round: 2 });
		store.setConversationId("session-1");

		expect(store.getState().active).toMatchObject({
			round: 2,
			sessionId: "session-1",
			submissionKind: "suggestion",
		});
	});
});
