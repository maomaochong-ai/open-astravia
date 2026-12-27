import type { ToolCallBlock } from "@shared/store/atoms";
import { describe, expect, it } from "vitest";
import { keepsOwnRow, workDurationSeconds } from "./workDurationModel";

const tool = (times: Partial<ToolCallBlock>): ToolCallBlock => ({
	type: "tool_call",
	toolCallId: "t",
	toolName: "bash",
	args: {},
	status: "success",
	...times,
});

describe("一段工作的用时", () => {
	it("从第一次模型调用算到最后一个工具返回，包含模型思考的时间", () => {
		expect(
			workDurationSeconds([
				{ type: "thinking", id: "a", text: "想", requestedAt: 1_000 },
				tool({ requestedAt: 1_000, startedAt: 4_000, durationMs: 10 }),
				tool({ requestedAt: 5_000, startedAt: 6_500, durationMs: 500 }),
			]),
		).toBe(6);
	});

	it("并行的调用按最晚返回的算；历史里没有执行计时时用结果的时间", () => {
		expect(
			workDurationSeconds([
				tool({ requestedAt: 0, startedAt: 1_000, durationMs: 8_000 }),
				tool({ requestedAt: 0, endedAt: 3_000 }),
			]),
		).toBe(9);
	});

	it("没有时间信息时不编造用时", () => {
		expect(workDurationSeconds([tool({})])).toBeNull();
		expect(workDurationSeconds([tool({ requestedAt: 5 })])).toBeNull();
	});

	it("提问、计划、子代理单独出现时保留自己的一行", () => {
		expect(["ask_user_question", "spawn_agent"].every((toolName) => keepsOwnRow(tool({ toolName })))).toBe(true);
		expect(["bash", "vetd_create"].some((toolName) => keepsOwnRow(tool({ toolName })))).toBe(false);
	});
});
