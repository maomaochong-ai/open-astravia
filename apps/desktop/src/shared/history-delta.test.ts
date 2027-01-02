import { describe, expect, it } from "vitest";
import { historyCursorOf, historyDelta, historyPage } from "./history-delta.js";

/** 造一条最小可判定的历史条目：只需要 `entryId` 参与判定。 */
const entry = (entryId: string) => ({ entryId, type: "message" }) as never;

/**
 * 增量历史的核心风险是「省了传输但内容错了」：分支切换、编辑重发都会改写同一段历史。
 * 下面每条用例守的是一个具体误判。
 */
describe("historyPage", () => {
	const message = (entryId: string, turnId: string, role: "user" | "assistant") =>
		({
			entryId,
			type: "message",
			turnId,
			message: { role, content: entryId, timestamp: 1 },
		}) as never;

	it("从末尾分页并让页起点落在回合边界，最终可完整拼回整份历史", () => {
		const history = Array.from({ length: 30 }, (_, index) =>
			message(
				index % 2 === 0 ? `u${index}` : `a${index}`,
				`t${Math.floor(index / 2)}`,
				index % 2 === 0 ? "user" : "assistant",
			),
		);
		const pages: string[] = [];
		let before: number | undefined;
		for (;;) {
			const page = historyPage(history, before, 20);
			pages.unshift(...page.items.map((item) => (item as { entryId: string }).entryId));
			if (page.nextBefore === null) break;
			before = page.nextBefore;
		}
		expect(pages).toEqual(Array.from({ length: 30 }, (_, index) => (index % 2 === 0 ? `u${index}` : `a${index}`)));
		const firstPage = historyPage(history, undefined, 20);
		expect(firstPage.start % 2).toBe(0);
		expect(firstPage.nextBefore).toBe(firstPage.start);
	});

	it("超长单回合不会被整段塞进一页，并给出续接的回合段号", () => {
		const history = [
			message("u0", "t0", "user"),
			message("a0", "t0", "assistant"),
			message("u1", "t1", "user"),
			...Array.from({ length: 500 }, (_, index) => message(`a1-${index}`, "t1", "assistant")),
		];
		const page = historyPage(history, undefined, 160);
		expect(page.items.length).toBeLessThanOrEqual(320);
		expect(page.items.length).toBeGreaterThan(0);
		expect(page.nextBefore).not.toBeNull();
		// 页从 t1 的助手条目中间开始：t1 在页前已有 1 条用户消息，段号必须从 1 续上。
		expect(page.turnSegments).toEqual({ t1: 1 });
	});

	it("限制页大小并向前推进 before 游标", () => {
		const history = Array.from({ length: 90 }, (_, index) =>
			message(`m${index}`, `t${Math.floor(index / 2)}`, index % 2 === 0 ? "user" : "assistant"),
		);
		const page = historyPage(history, undefined, 20);
		expect(page.items.length).toBeLessThanOrEqual(20);
		expect(page.items.length).toBeGreaterThan(0);
		expect(page.nextBefore).not.toBeNull();
		expect(page.nextBefore).toBeLessThan(90);
		expect(page.nextBefore).toBe(page.start);
		expect((page.items[0] as { message: { role: string } }).message.role).toBe("user");
	});
});

describe("historyDelta", () => {
	it("首次打开没有游标时给全量", () => {
		const history = [entry("a"), entry("b")];
		expect(historyDelta(history, null)).toMatchObject({
			mode: "full",
			length: 2,
			anchorEntryId: "b",
		});
	});

	it("长度与锚点都没变时什么都不用传", () => {
		const history = [entry("a"), entry("b")];
		expect(historyDelta(history, { length: 2, anchorEntryId: "b" }).mode).toBe("unchanged");
	});

	it("只追加时只传新增的那几条", () => {
		const history = [entry("a"), entry("b"), entry("c"), entry("d")];
		const delta = historyDelta(history, { length: 2, anchorEntryId: "b" });
		expect(delta.mode).toBe("delta");
		if (delta.mode !== "delta") return;
		expect(delta.items.map((item) => (item as { entryId: string }).entryId)).toEqual(["c", "d"]);
		expect(delta.length).toBe(4);
		expect(delta.anchorEntryId).toBe("d");
	});

	it("同长度但锚点不同（原地改写）退回全量", () => {
		const history = [entry("a"), entry("x")];
		expect(historyDelta(history, { length: 2, anchorEntryId: "b" }).mode).toBe("full");
	});

	it("变长但切点处 id 不同（分支切换后重写）退回全量", () => {
		const history = [entry("a"), entry("x"), entry("y")];
		expect(historyDelta(history, { length: 2, anchorEntryId: "b" }).mode).toBe("full");
	});

	it("历史变短（删除消息）退回全量", () => {
		const history = [entry("a")];
		expect(historyDelta(history, { length: 3, anchorEntryId: "c" }).mode).toBe("full");
	});

	it("从空历史开始追加时按纯追加处理", () => {
		const history = [entry("a"), entry("b")];
		const delta = historyDelta(history, { length: 0, anchorEntryId: null });
		expect(delta.mode).toBe("delta");
		if (delta.mode === "delta") expect(delta.items).toHaveLength(2);
	});

	it("空历史的游标依然成立（开新会话还没写事件）", () => {
		expect(historyDelta([], { length: 0, anchorEntryId: null }).mode).toBe("unchanged");
	});

	it("非空历史的游标缺少锚点（旧/异常游标）不能声称未变或可增量", () => {
		const history = [entry("a"), entry("b")];
		expect(historyDelta(history, { length: 2, anchorEntryId: null }).mode).toBe("full");
		expect(historyDelta(history, { length: 1, anchorEntryId: null }).mode).toBe("full");
	});

	it("没有 entryId 的条目用稳定合成锚点，尾部追加可增量", () => {
		const timing = {
			type: "assistant_turn_timing" as const,
			timing: { startedAt: 1, endedAt: 2, durationMs: 1 },
			timestamp: "2026-01-01T00:00:00.000Z",
		};
		const history = [entry("a"), timing, entry("b")];
		const cursor = historyCursorOf(history);
		expect(cursor.anchorEntryId).toBe("b");
		const withTail = [
			...history,
			{
				type: "assistant_turn_timing" as const,
				timing: { startedAt: 3, endedAt: 4, durationMs: 1 },
				timestamp: "2026-01-01T00:00:01.000Z",
			},
		];
		const grown = historyDelta(withTail, cursor);
		expect(grown.mode).toBe("delta");
		if (grown.mode === "delta") expect(grown.items).toEqual([withTail.at(-1)]);

		const timingOnly = [entry("a"), timing];
		const timingCursor = historyCursorOf(timingOnly);
		expect(timingCursor.anchorEntryId).not.toBeNull();
		expect(historyDelta(timingOnly, timingCursor).mode).toBe("unchanged");
		expect(
			historyDelta([...timingOnly, { ...timing, timing: { ...timing.timing, endedAt: 5 } }], timingCursor).mode,
		).toBe("delta");
	});
});
