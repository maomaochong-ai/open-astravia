import { splitStableMarkdownBlocks } from "@astravia-org/theme-ui/markdown";
import { describe, expect, it } from "vitest";

describe("splitStableMarkdownBlocks", () => {
	it("写完的段落与闭合围栏都会冻结", () => {
		const prose = "First paragraph.\n\nSecond";
		expect(splitStableMarkdownBlocks(prose)).toEqual({ committed: ["First paragraph.\n\n"], tail: "Second" });

		const fenced = "```js\nconst a = 1;\n```\n\nmore";
		expect(splitStableMarkdownBlocks(fenced)).toEqual({
			committed: ["```js\nconst a = 1;\n```\n"],
			tail: "\nmore",
		});
	});
});
