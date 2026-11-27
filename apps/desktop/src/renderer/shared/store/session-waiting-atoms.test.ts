import { activeSessionAtom, pendingMcpElicitationsAtom, pendingQuestionsAtom } from "@shared/store/chat-atoms";
import { pendingPlanReviewsAtom } from "@shared/store/plan-mode-atoms";
import { createStore } from "jotai";
import { describe, expect, it } from "vitest";
import { waitingSessionPathsAtom } from "./session-waiting-atoms";

/**
 * 侧栏的等待状态来自三种按 runtimeId 索引的待办，而侧栏行按 sessionPath 索引。
 * 这条派生就是两者的桥：缺了它，agent 提问时侧栏仍显示转圈，必须切换会话才刷新。
 */

const ACTIVE = { cwd: "/repo", sessionPath: "/repo/.astravia/sessions/a.jsonl", runtimeId: "rt-1" };

function store() {
	return createStore();
}

describe("等待中的会话路径", () => {
	it("没有活动会话时是空集合", () => {
		expect(store().get(waitingSessionPathsAtom).size).toBe(0);
	});

	it("有活动会话但没有待办时是空集合", () => {
		const s = store();
		s.set(activeSessionAtom, ACTIVE);
		expect(s.get(waitingSessionPathsAtom).size).toBe(0);
	});

	it("agent 提问时把活动的会话路径加进来", () => {
		const s = store();
		s.set(activeSessionAtom, ACTIVE);
		s.set(pendingQuestionsAtom, { "rt-1": { id: "q1" } } as never);

		expect([...s.get(waitingSessionPathsAtom)]).toEqual([ACTIVE.sessionPath]);
	});

	it("计划审批与 MCP 授权同样算等待", () => {
		const s = store();
		s.set(activeSessionAtom, ACTIVE);

		s.set(pendingPlanReviewsAtom, { "rt-1": { id: "p1" } } as never);
		expect(s.get(waitingSessionPathsAtom).size).toBe(1);

		s.set(pendingPlanReviewsAtom, {});
		s.set(pendingMcpElicitationsAtom, { "rt-1": { id: "m1" } } as never);
		expect(s.get(waitingSessionPathsAtom).size).toBe(1);
	});

	it("别的 runtime 的待办不影响当前会话", () => {
		const s = store();
		s.set(activeSessionAtom, ACTIVE);
		s.set(pendingQuestionsAtom, { "rt-other": { id: "q2" } } as never);

		expect(s.get(waitingSessionPathsAtom).size).toBe(0);
	});

	it("回答之后退回空集合", () => {
		const s = store();
		s.set(activeSessionAtom, ACTIVE);
		s.set(pendingQuestionsAtom, { "rt-1": { id: "q1" } } as never);
		expect(s.get(waitingSessionPathsAtom).size).toBe(1);

		s.set(pendingQuestionsAtom, {});
		expect(s.get(waitingSessionPathsAtom).size).toBe(0);
	});
});
