import { describe, expect, it } from "vitest";
import { historyDelta } from "./history-delta.js";

/** 造一条最小可判定的历史条目：只需要 `entryId` 参与判定。 */
const entry = (entryId: string) => ({ entryId, type: "message" }) as never;

/**
 * 增量历史的核心风险是「省了传输但内容错了」：分支切换、编辑重发都会改写同一段历史。
 * 下面每条用例守的是一个具体误判。
 */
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
});
