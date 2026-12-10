import { describe, expect, it } from "vitest";
import { formatUsdCost } from "./format-cost.js";

/**
 * 花费要能读出量级：单次调用常常只有几分之一美分，两位小数会一律显示成 $0.00。
 * 规则：不足 1 美元保留 4 位，1 美元起保留 2 位。
 */
describe("formatUsdCost", () => {
	it("不足 1 美元保留 4 位小数", () => {
		expect(formatUsdCost(0.0032, "en-US")).toBe("$0.0032");
	});

	it("1 美元起保留 2 位小数", () => {
		expect(formatUsdCost(12.3456, "en-US")).toBe("$12.35");
	});

	it("跟随语言格式化", () => {
		expect(formatUsdCost(1.5, "zh-CN")).toContain("1.50");
	});
});
