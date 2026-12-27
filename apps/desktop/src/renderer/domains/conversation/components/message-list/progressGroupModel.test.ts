import type { ContentBlock, ToolCallBlock } from "@shared/store/atoms";
import { describe, expect, it } from "vitest";
import { groupBlocksForWork, type WorkGroupSegment, workSections, workSegmentKey } from "./progressGroupModel";

let counter = 0;

function tool(
	toolName: string,
	args: Record<string, unknown> = {},
	status: ToolCallBlock["status"] = "success",
): ToolCallBlock {
	counter += 1;
	return { type: "tool_call", toolCallId: `t${counter}`, toolName, args, status };
}

const progress = (args: { label?: string; summary?: string }, status?: ToolCallBlock["status"]) =>
	tool("progress", args, status);

function text(value: string): ContentBlock {
	counter += 1;
	return { type: "text", id: `x${counter}`, text: value };
}

function thinking(): ContentBlock {
	counter += 1;
	return { type: "thinking", id: `k${counter}`, text: "想" };
}

/** 每段一个字：组写成「组:阶段」，单独显示的写块类型或工具名。 */
const layout = (blocks: ContentBlock[], streaming = false, custom: string[] = [], pinned: string[] = []) =>
	groupBlocksForWork(blocks, new Set(custom), streaming, new Set(pinned)).map((segment) => {
		if (segment.type === "tool_group") return `组:${segment.stage ?? ""}`;
		return segment.block.type === "tool_call" ? segment.block.toolName : segment.block.type;
	});
const firstGroup = (blocks: ContentBlock[]) =>
	groupBlocksForWork(blocks, new Set()).find((segment): segment is WorkGroupSegment => segment.type === "tool_group");

describe("步骤分组", () => {
	it("两段正文之间只有一组：中途报出阶段不会切成两块", () => {
		const blocks = [tool("read"), thinking(), progress({ label: "新建设计" }), tool("bash"), text("结论")];
		expect(layout(blocks)).toEqual(["组:新建设计", "text"]);
		expect(layout([tool("read"), text("先说一句"), tool("bash"), text("结论")])).toEqual([
			"组:",
			"text",
			"组:",
			"text",
		]);
	});

	it("插件卡片、已批准的计划、错误与上下文压缩断开一组，阶段延续到后一组", () => {
		const plan = tool("exit_plan_mode");
		const error: ContentBlock = { type: "error", id: "e", text: "boom", kind: "unknown" };
		const compaction: ContentBlock = { type: "compaction", id: "c", status: "running" };
		const stage = progress({ label: "画图" });
		for (const [block, name] of [
			[tool("chart"), "chart"],
			[plan, "exit_plan_mode"],
			[error, "error"],
			[compaction, "compaction"],
		] as const) {
			expect(layout([stage, tool("read"), block, tool("read")], false, ["chart"], [plan.toolCallId])).toEqual([
				"组:画图",
				name,
				"组:画图",
			]);
		}
	});

	it("失败的调用、脚本与空白正文留在组内", () => {
		expect(layout([tool("read"), tool("write", {}, "error"), text("  "), tool("codemode"), tool("read")])).toEqual([
			"组:",
		]);
	});

	it("单独一次普通调用也成组；思考、提问单独出现时保持自己的一行", () => {
		expect(layout([tool("bash")])).toEqual(["组:"]);
		expect(layout([thinking(), text("答案")])).toEqual(["thinking", "text"]);
		expect(layout([tool("ask_user_question")])).toEqual(["ask_user_question"]);
	});

	it("刚报出、还没有步骤的阶段只在进行中显示", () => {
		expect(layout([progress({ label: "核对素材" })], true)).toEqual(["组:核对素材"]);
		expect(layout([progress({ label: "核对素材" }), text("好了")])).toEqual(["text"]);
	});

	it("标题写完才切换，写的过程中保留上一个阶段", () => {
		const running = [progress({ label: "核对素材" }), tool("read"), progress({ label: "排" }, "pending")];
		expect(layout(running, true)).toEqual(["组:核对素材"]);
	});

	it("单独一步后面再来一步时沿用同一个 key，行不会重新入场", () => {
		const first = thinking();
		const key = (blocks: ContentBlock[]) => groupBlocksForWork(blocks, new Set(), true).map(workSegmentKey);
		expect(key([first])).toEqual(key([first, tool("read")]));
	});
});

describe("展开后的阶段小标题", () => {
	it("按阶段分段：已结束的用 summary，进行中的用 label，之前的步骤没有标题", () => {
		const group = firstGroup([
			tool("dir_tree"),
			progress({ label: "核对素材" }),
			tool("read"),
			tool("read"),
			progress({ summary: "核对了 5 张图", label: "排版" }),
			tool("write"),
		]);
		expect(workSections(group?.blocks ?? []).map(({ title, steps }) => [title, steps.length])).toEqual([
			[undefined, 1],
			["核对了 5 张图", 2],
			["排版", 1],
		]);
	});

	it("没有步骤的阶段不留空标题", () => {
		const group = firstGroup([progress({ label: "甲" }), progress({ label: "乙" }), tool("read"), tool("read")]);
		expect(workSections(group?.blocks ?? []).map((section) => section.title)).toEqual(["乙"]);
	});
});
