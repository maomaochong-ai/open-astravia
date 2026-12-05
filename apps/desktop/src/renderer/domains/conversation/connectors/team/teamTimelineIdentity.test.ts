// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { reuseUnchangedTimelineItems } from "./teamChatModel";

type Item = Parameters<typeof reuseUnchangedTimelineItems>[1][number];

function row(id: string, text: string): Item {
	return { id, kind: "agent", role: "assistant", phase: "done", text, blocks: [], timestamp: 1 } as unknown as Item;
}

/**
 * 团队会话的卡顿点：每次流式变化都会重投影整条时间线，行对象被全部换新 → 行组件 memo 失效 →
 * 整块历史重绘。`reuseUnchangedTimelineItems` 保证字段没变的行沿用旧对象，整表没变时连数组也沿用。
 */
describe("团队时间线的行身份复用", () => {
	it("字段未变的行沿用上一次的对象，变了的才换新", () => {
		const previous = [row("a", "one"), row("b", "two")];
		const next = [row("a", "one"), row("b", "two changed")];

		const merged = reuseUnchangedTimelineItems(previous, next);

		expect(merged[0]).toBe(previous[0]);
		expect(merged[1]).toBe(next[1]);
	});

	it("整表都没变时连数组本身也沿用", () => {
		const previous = [row("a", "one"), row("b", "two")];
		const next = [row("a", "one"), row("b", "two")];

		expect(reuseUnchangedTimelineItems(previous, next)).toBe(previous);
	});

	it("行数变化时返回新数组，但未变的行仍然复用", () => {
		const previous = [row("a", "one")];
		const next = [row("a", "one"), row("b", "two")];

		const merged = reuseUnchangedTimelineItems(previous, next);

		expect(merged).not.toBe(previous);
		expect(merged[0]).toBe(previous[0]);
	});

	it("没有上一次结果（首次投影）时原样返回", () => {
		const next = [row("a", "one")];
		expect(reuseUnchangedTimelineItems([], next)).toBe(next);
	});
});
