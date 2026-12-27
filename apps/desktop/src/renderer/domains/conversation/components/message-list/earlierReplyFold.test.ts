import type { ContentBlock } from "@shared/store/atoms";
import { describe, expect, it } from "vitest";
import { earlierReplyHiddenBlocks, hiddenSegmentKeys } from "./earlierReplyFold";
import { groupBlocksForWork, workSegmentKey } from "./progressGroupModel";

const text = (id: string): ContentBlock => ({ type: "text", id, text: `结论 ${id}` });
const tool = (id: string, toolName = "bash"): ContentBlock => ({
	type: "tool_call",
	toolCallId: id,
	toolName,
	args: {},
	status: "success",
});
const CHART = new Set(["chart"]);

function visibleKeys(blocks: ContentBlock[], persistent: ReadonlySet<string> = new Set()): string[] | null {
	const hidden = earlierReplyHiddenBlocks(blocks, CHART, persistent);
	if (!hidden) return null;
	const segments = groupBlocksForWork(blocks, CHART, false, persistent);
	const folded = hiddenSegmentKeys(segments, hidden);
	return segments.map(workSegmentKey).filter((key) => !folded.has(key));
}

describe("之前的回复收起哪些内容", () => {
	it("只留最后的结论", () => {
		expect(visibleKeys([text("a"), tool("1"), text("b"), tool("2"), text("c")])).toEqual(["text-c"]);
	});

	it("图表等插件卡片、已批准的计划和报错照常留着", () => {
		const error: ContentBlock = { type: "error", id: "e", text: "失败", kind: "unknown" } as ContentBlock;
		expect(visibleKeys([text("a"), tool("1"), text("b"), tool("2", "chart"), text("c")])).toEqual([
			"text-b",
			"group-tc-2",
			"text-c",
		]);
		expect(visibleKeys([text("a"), tool("plan"), error, tool("1"), text("c")], new Set(["plan"]))).toEqual([
			"group-tc-plan",
			"error-e",
			"text-c",
		]);
	});

	it("没有前面的结论可收，或没有收尾的结论时保持原样", () => {
		expect(visibleKeys([tool("1"), tool("2"), text("c")])).toBeNull();
		expect(visibleKeys([text("a"), tool("1")])).toBeNull();
		expect(visibleKeys([text("a")])).toBeNull();
	});
});
