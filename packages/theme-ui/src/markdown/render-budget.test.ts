import { describe, expect, it } from "vitest";
import { exceedsMarkdownParseBudget, MARKDOWN_PARSE_CHAR_BUDGET, MARKDOWN_TABLE_ROW_BUDGET } from "./render-budget";

function tableText(rows: number): string {
	let text = "| id | user | amount | status |\n|---|---|---|---|\n";
	for (let index = 0; index < rows; index += 1) text += `| ${index} | usr_${index} | ${index * 3} | ok |\n`;
	return text;
}

describe("exceedsMarkdownParseBudget", () => {
	it("短文直接放行，表格也一样", () => {
		expect(exceedsMarkdownParseBudget(tableText(50))).toBe(false);
		expect(exceedsMarkdownParseBudget("")).toBe(false);
	});

	it("行数超预算的长表格超出预算", () => {
		const text = tableText(MARKDOWN_TABLE_ROW_BUDGET * 10);
		expect(text.length).toBeGreaterThan(32_000);
		expect(exceedsMarkdownParseBudget(text)).toBe(true);
	});

	it("围栏里的管道符不是表格，不触发降级", () => {
		const body = tableText(MARKDOWN_TABLE_ROW_BUDGET * 10);
		const text = `\`\`\`text\n${body}\`\`\`\n`;
		expect(text.length).toBeGreaterThan(32_000);
		expect(exceedsMarkdownParseBudget(text)).toBe(false);
	});

	it("超长正文即使没有表格也超出预算", () => {
		expect(exceedsMarkdownParseBudget("x".repeat(MARKDOWN_PARSE_CHAR_BUDGET + 1))).toBe(true);
	});

	it("长但结构正常的正文仍然解析", () => {
		const paragraph = "这是一段正常的中文正文，用来铺出长度。\n";
		const text = paragraph.repeat(Math.ceil(120_000 / paragraph.length));
		expect(text.length).toBeGreaterThan(100_000);
		expect(exceedsMarkdownParseBudget(text)).toBe(false);
	});
});
