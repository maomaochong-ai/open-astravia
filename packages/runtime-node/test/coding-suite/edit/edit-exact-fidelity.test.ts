import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createEditTool, type EditPathPolicy, type EditToolInput } from "../../../src/coding/index.js";

const temporaryDirectories: string[] = [];
const permissivePathPolicy: EditPathPolicy = {
	getRejectionReason: () => undefined,
};

afterEach(() => {
	for (const directory of temporaryDirectories) rmSync(directory, { recursive: true, force: true });
	temporaryDirectories.length = 0;
});

function createTemporaryDirectory(label: string): string {
	const directory = mkdtempSync(join(tmpdir(), `astravia-edit-fidelity-${label}-`));
	temporaryDirectories.push(directory);
	return directory;
}

function runtimeRequest(input: EditToolInput) {
	return {
		sessionId: "session-1",
		turnId: "turn-1",
		toolCallId: "runtime-edit",
		input,
		signal: new AbortController().signal,
	};
}

describe("exact-text edit byte fidelity", () => {
	it.each([
		{
			label: "T1 untouched line with ’ — NBSP U+3000 and trailing spaces stays byte-identical",
			initial: 'const s = "It\u2019s \u2014 a\u00A0b\u3000c";   \nfunction f() {\n\treturn 1;  \n}\n',
			oldText: "\treturn 1;\n}",
			newText: "\treturn 2;\n}",
			expected: 'const s = "It\u2019s \u2014 a\u00A0b\u3000c";   \nfunction f() {\n\treturn 2;\n}\n',
		},
		{
			label: "T2 trailing whitespace after the match end is kept",
			initial: "let a = 1;   \nlet b = \u201Cx\u201D;  \n",
			oldText: 'let b = "x";',
			newText: 'let b = "y";',
			expected: 'let a = 1;   \nlet b = "y";  \n',
		},
		{
			label: "T3 CRLF file with fuzzy match keeps CRLF and other lines",
			initial: "a  \r\nb \u2014 c\r\nd\r\n",
			oldText: "b - c\nd",
			newText: "B\nD\nE",
			expected: "a  \r\nB\r\nD\r\nE\r\n",
		},
		{
			label: "T4 mixed endings: exact edit keeps each line's ending",
			initial: "a\r\nb\nc\r\n",
			oldText: "b",
			newText: "B",
			expected: "a\r\nB\nc\r\n",
		},
		{
			label: "T5 mixed endings inside a multi-line region",
			initial: "a\r\nb\nc\r\nd\n",
			oldText: "b\nc\n",
			newText: "b\nX\nc\n",
			expected: "a\r\nb\nX\nc\r\nd\n",
		},
		{
			label: "T6 LF-first mixed file keeps its CRLF lines",
			initial: "a\nb\r\nc\n",
			oldText: "a",
			newText: "A",
			expected: "A\nb\r\nc\n",
		},
		{
			label: "T7 BOM + fuzzy match on the first line",
			initial: "\uFEFFx = \u201Cq\u201D  \ny = 1  \n",
			oldText: 'x = "q"',
			newText: 'x = "r"',
			expected: '\uFEFFx = "r"  \ny = 1  \n',
		},
		{
			label: "T8 replaceAll under fuzzy leaves unmatched lines alone",
			initial: "say(\u2018hi\u2019)\nx = \u201Cq\u201D  \nsay(\u2018hi\u2019)\n",
			oldText: "say('hi')",
			newText: "say('bye')",
			replaceAll: true,
			expected: "say('bye')\nx = \u201Cq\u201D  \nsay('bye')\n",
			expectedTextContains: "replaced 2 occurrences",
		},
		{
			label: "T10 replaceAll replaces non-overlapping occurrences",
			initial: "aaa\n",
			oldText: "aa",
			newText: "b",
			replaceAll: true,
			expected: "ba\n",
		},
		{
			label: "T11 a unique exact match wins over a fuzzy twin",
			initial: "say('hi')\nsay(\u2018hi\u2019)\n",
			oldText: "say('hi')",
			newText: "say('yo')",
			expected: "say('yo')\nsay(\u2018hi\u2019)\n",
		},
		{
			label: "T13 leaked line-number prefix is stripped at the real line",
			initial: `a${" ".repeat(20)}\nb${" ".repeat(20)}\nc\ntarget  \n`,
			oldText: "target\n",
			newText: "4:target2\n",
			expected: `a${" ".repeat(20)}\nb${" ".repeat(20)}\nc\ntarget2\n`,
			expectedTextContains: "leaked line-number prefix",
		},
		{
			label: "T15 a lone CR is preserved",
			initial: "a\rb\nc\n",
			oldText: "c",
			newText: "C",
			expected: "a\rb\nC\n",
		},
		{
			label: "T16 CRLF single line replaced by several lines",
			initial: "a\r\nb\r\n",
			oldText: "b",
			newText: "b1\nb2",
			expected: "a\r\nb1\r\nb2\r\n",
		},
		{
			label: "T17 a match starting on a newline keeps the previous line's trailing spaces",
			initial: "foo  \nbar  \n",
			oldText: "\nbar\n",
			newText: "\nBAR\n",
			expected: "foo  \nBAR\n",
		},
	])("$label", async ({ label, initial, oldText, newText, replaceAll, expected, expectedTextContains }) => {
		const dir = createTemporaryDirectory(label.slice(0, 6).replace(/\W/g, ""));
		const filePath = join(dir, "file.txt");
		writeFileSync(filePath, initial);
		const result = await createEditTool(dir, { pathPolicy: permissivePathPolicy }).execute(
			runtimeRequest({ path: "file.txt", oldText, newText, ...(replaceAll ? { replaceAll } : {}) }),
		);
		expect(readFileSync(filePath, "utf-8")).toBe(expected);
		if (expectedTextContains) {
			const first = result.content[0];
			expect(first?.type === "text" ? first.text : "").toContain(expectedTextContains);
		}
	});

	it.each([
		{
			label: "T9 overlapping occurrences are ambiguous",
			initial: "aaa\n",
			oldText: "aa",
			newText: "b",
			pattern: /Found 2 occurrences/,
		},
		{
			label: "T12 two fuzzy twins are still ambiguous",
			initial: "say(\u2018hi\u2019)\nsay(\u201Bhi\u2019)\n",
			oldText: "say('hi')",
			newText: "x",
			pattern: /Found 2 occurrences/,
		},
		{
			label: "T14 a ligature is not widened by fuzzy matching",
			initial: "\uFB01x = 1\n",
			oldText: "ix = 1",
			newText: "iy = 1",
			pattern: /Could not find the exact text/,
		},
	])("$label", async ({ label, initial, oldText, newText, pattern }) => {
		const dir = createTemporaryDirectory(label.slice(0, 6).replace(/\W/g, ""));
		const filePath = join(dir, "file.txt");
		writeFileSync(filePath, initial);
		await expect(
			createEditTool(dir, { pathPolicy: permissivePathPolicy }).execute(
				runtimeRequest({ path: "file.txt", oldText, newText }),
			),
		).rejects.toThrow(pattern);
		expect(readFileSync(filePath, "utf-8")).toBe(initial);
	});

	it("T18 diff reports every line that changed on disk", async () => {
		const dir = createTemporaryDirectory("T18");
		const filePath = join(dir, "file.ts");
		const initial = 'const s = "It\u2019s \u2014 a\u00A0b\u3000c";   \nfunction f() {\n\treturn 1;  \n}\n';
		writeFileSync(filePath, initial);
		const result = await createEditTool(dir, { pathPolicy: permissivePathPolicy }).execute(
			runtimeRequest({ path: "file.ts", oldText: "\treturn 1;\n}", newText: "\treturn 2;\n}" }),
		);
		const diff = (result.details as { diff: string }).diff;
		const changedLines = diff.split("\n").filter((line) => line.startsWith("-") || line.startsWith("+"));
		expect(changedLines).toEqual(["-3 \treturn 1;  ", "+3 \treturn 2;"]);

		const actualLines = readFileSync(filePath, "utf-8").split("\n");
		const initialLines = initial.split("\n");
		const differingLineNumbers = actualLines
			.map((line, index) => (line !== initialLines[index] ? index + 1 : undefined))
			.filter((n): n is number => n !== undefined);
		expect(differingLineNumbers).toEqual([3]);
	});
});
