import { describe, expect, it } from "vitest";
import { parseToolSearchDetails } from "./tool-search-details.js";

/**
 * 检索卡的解析层：details 是外部输入，可能是旧形状、缺字段、甚至不是对象。
 * 这里锁三件事：正常结果能读出「加载了什么」，空结果能读出「索引里有多少」，
 * 以及不像检索结果的输入一律返回 null（让上游回退到通用结果块）。
 */
describe("parseToolSearchDetails", () => {
	it("reads activated tools with their one-line descriptions", () => {
		const view = parseToolSearchDetails({
			query: "page",
			activated: [{ name: "mcp_notion_read", description: "Read a page." }],
			alreadyActive: ["mcp_notion_search"],
			totalDeferred: 12,
		});

		expect(view).toEqual({
			activated: [{ name: "mcp_notion_read", description: "Read a page." }],
			alreadyActive: ["mcp_notion_search"],
			totalDeferred: 12,
		});
	});

	it("keeps an empty result so the card can say how many tools are indexed", () => {
		const view = parseToolSearchDetails({ activated: [], alreadyActive: [], totalDeferred: 7 });

		expect(view).toEqual({ activated: [], alreadyActive: [], totalDeferred: 7 });
	});

	it("returns null for input that is not a search result", () => {
		expect(parseToolSearchDetails(undefined)).toBeNull();
		expect(parseToolSearchDetails("text")).toBeNull();
		expect(parseToolSearchDetails({ diff: "--- a\n+++ b" })).toBeNull();
		// `{ activated: [] }` 也当作检索结果：说明索引里一个都没匹配上，卡片要能说这句话。
		expect(parseToolSearchDetails({ activated: [] })).toEqual({
			activated: [],
			alreadyActive: [],
			totalDeferred: null,
		});
	});

	it("drops malformed entries instead of failing the whole card", () => {
		const view = parseToolSearchDetails({
			activated: [{ name: "ok", description: "Fine." }, { description: "no name" }, null, "junk"],
			alreadyActive: ["kept", 42, ""],
			totalDeferred: Number.NaN,
		});

		expect(view).toEqual({
			activated: [{ name: "ok", description: "Fine." }],
			alreadyActive: ["kept"],
			totalDeferred: null,
		});
	});
});
