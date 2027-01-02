import { describe, expect, it } from "vitest";
import { stripConsumedPrefix, takeFinishedClauses } from "../src/transcript-clauses";

describe("takeFinishedClauses", () => {
	it("emits clauses that end with punctuation while keeping the unfinished tail", () => {
		const first = takeFinishedClauses("打开设置，然后", "");
		expect(first.clauses).toEqual(["打开设置，"]);
		expect(first.consumed).toBe("打开设置，");

		const second = takeFinishedClauses("打开设置，然后滚动向下。还有", first.consumed);
		expect(second.clauses).toEqual(["然后滚动向下。"]);
		expect(second.consumed).toBe("打开设置，然后滚动向下。");

		// 没有新标点时不重复提交。
		expect(takeFinishedClauses("打开设置，然后滚动向下。还有", second.consumed).clauses).toEqual([]);
	});

	it("ignores noise-only punctuation and waits when the prefix was revised", () => {
		expect(takeFinishedClauses("，。嗯，打开", "").clauses).toEqual([]);
		expect(takeFinishedClauses("，打开设置，然后", "").clauses).toEqual(["打开设置，"]);
		const revised = takeFinishedClauses("代替设置，然后", "打开设置，");
		expect(revised.clauses).toEqual([]);
		expect(revised.consumed).toBe("打开设置，");
	});

	it("can restrict boundaries to strong punctuation only", () => {
		expect(takeFinishedClauses("打开设置，然后打开菜单。", "", { comma: false }).clauses).toEqual([
			"打开设置，然后打开菜单。",
		]);
	});
});

describe("stripConsumedPrefix", () => {
	it("removes exact and whitespace-normalized consumed prefixes", () => {
		expect(stripConsumedPrefix("打开设置，然后滚动向下。", "打开设置，")).toBe("然后滚动向下。");
		expect(stripConsumedPrefix("  打开设置，然后滚动向下。", "打开设置，")).toBe("然后滚动向下。");
		expect(stripConsumedPrefix("打开设置 然后滚动向下。", "打开设置，")).toBe("然后滚动向下。");
	});

	it("returns an empty string when the consumed prefix was revised and cannot be matched", () => {
		// 已执行的子句不能因为终稿修订了前缀就把整句再提交一次。
		expect(stripConsumedPrefix("完全不同的话", "打开设置，")).toBe("");
		expect(stripConsumedPrefix("打开设置，", "")).toBe("打开设置，");
	});
});
