import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AnsiText, parseAnsi } from "./ansi";

describe("parseAnsi", () => {
	it("renders SGR colors as spans and leaves the text intact", () => {
		const spans = parseAnsi("\u001b[1m\u001b[32m4 passed\u001b[39m\u001b[22m\nplain");
		expect(spans.map((span) => span.text).join("")).toBe("4 passed\nplain");
		expect(spans[0]).toMatchObject({
			text: "4 passed",
			style: { bold: true, fg: "var(--term-green)" },
		});
		expect(spans[1]?.style).toEqual({});
	});

	it("drops non-SGR control sequences and carriage returns", () => {
		const spans = parseAnsi("run\n\u001b[2K\u001b[1G\u001b[32mok\u001b[0m\u001b]0;title\u0007\r");
		expect(spans.map((span) => span.text).join("")).toBe("run\nok");
		expect(spans.some((span) => span.text.includes("\u001b"))).toBe(false);
	});

	it("maps 256-color, truecolor and background codes", () => {
		expect(parseAnsi("\u001b[38;5;196mred\u001b[0m")[0]?.style.fg).toBe("rgb(255, 0, 0)");
		expect(parseAnsi("\u001b[38;2;1;2;3mrgb\u001b[0m")[0]?.style.fg).toBe("rgb(1, 2, 3)");
		expect(parseAnsi("\u001b[41mbg\u001b[0m")[0]?.style.bg).toBe("var(--term-red)");
		expect(parseAnsi("\u001b[2;3;4;9mstyled\u001b[0m")[0]?.style).toMatchObject({
			dim: true,
			italic: true,
			underline: true,
			strike: true,
		});
	});

	it("understands colon sub-parameters for truecolor, 256-color and underline styles", () => {
		expect(parseAnsi("\u001b[38:2::1:2:3mrgb\u001b[0m")[0]?.style.fg).toBe("rgb(1, 2, 3)");
		expect(parseAnsi("\u001b[38:2:10:20:30mlegacy\u001b[0m")[0]?.style.fg).toBe("rgb(10, 20, 30)");
		expect(parseAnsi("\u001b[48:2::4:5:6mbg\u001b[0m")[0]?.style.bg).toBe("rgb(4, 5, 6)");
		expect(parseAnsi("\u001b[38:5:196mred\u001b[0m")[0]?.style.fg).toBe("rgb(255, 0, 0)");
		expect(parseAnsi("\u001b[4:3mcurly\u001b[0m")[0]?.style.underline).toBe(true);
		expect(parseAnsi("\u001b[4:3mcurly\u001b[4:0mplain\u001b[0m")[1]?.style.underline).toBeUndefined();
	});

	it("treats an empty SGR sequence as a reset", () => {
		const spans = parseAnsi("\u001b[31mred\u001b[mplain");
		expect(spans[0]?.style.fg).toBe("var(--term-red)");
		expect(spans[1]?.style.fg).toBeUndefined();
	});

	it("merges adjacent text with the same style", () => {
		const spans = parseAnsi("\u001b[31ma\u001b[31mb\u001b[0m c");
		expect(spans).toHaveLength(2);
		expect(spans[0]).toMatchObject({ text: "ab", style: { fg: "var(--term-red)" } });
		expect(spans[1]).toMatchObject({ text: " c", style: {} });
	});
});

describe("AnsiText", () => {
	it("renders styled spans and never emits raw escape bytes", () => {
		const markup = renderToStaticMarkup(<AnsiText text={"\u001b[31mfailed\u001b[0m done"} />);
		expect(markup).toContain("failed");
		expect(markup).toContain("done");
		expect(markup).toContain("var(--term-red)");
		expect(markup).not.toContain("\u001b");
		expect(markup).not.toContain("[31m");
	});
});
