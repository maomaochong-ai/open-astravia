import { describe, expect, it } from "vitest";
import {
	compactCallArgument,
	formatCompactCount,
	legacyCallCuts,
	scriptStats,
	toCodemodeRun,
	tokensKeptOut,
	totalCodemodeRuns,
} from "./codemode-runs";
import type { ToolCallBlock } from "./content-blocks";

function codemodeBlock(id: string, overrides: Partial<ToolCallBlock> = {}): ToolCallBlock {
	return {
		type: "tool_call",
		toolCallId: id,
		toolName: "codemode",
		args: { code: "\n  await tools.read({})\n" },
		status: "success",
		result: "ok",
		uiDetails: {
			codemode: {
				kind: "codemode",
				durationMs: 100,
				calls: [
					{ toolName: "read", inputPreview: "{}", status: "ok", durationMs: 5, summary: "", resultTokens: 500 },
				],
				tokens: { returned: 20, script: 30 },
			},
		},
		...overrides,
	};
}

describe("legacyCallCuts", () => {
	const call = { toolName: "web_fetch", status: "ok", durationMs: 1 } as const;
	const cuts = (inputPreview: string, summary: string, resultTokens: number, extra = {}) =>
		legacyCallCuts({ ...call, inputPreview, summary, resultTokens, ...extra });

	it("recognises texts an older version cut without saying so", () => {
		expect(cuts("{}", "x".repeat(200), 124)).toEqual({ input: false, result: true });
		expect(cuts("{}", "中".repeat(200), 900)).toEqual({ input: false, result: true });
		// Saved before token estimates existed: nothing but an older version writes 0 tokens for 200 characters.
		expect(cuts("{}", "x".repeat(200), 0)).toEqual({ input: false, result: true });
		expect(cuts(`{"content":"${"a".repeat(288)}…`, "ok", 1)).toEqual({ input: true, result: false });
	});

	it("leaves complete texts alone, also when they happen to be as long as the old limit", () => {
		expect(cuts('{"url":"https://a.dev"}', "short", 2)).toEqual({ input: false, result: false });
		expect(cuts("{}", "x".repeat(200), 50)).toEqual({ input: false, result: false });
		expect(cuts("{}", "中".repeat(200), 200)).toEqual({ input: false, result: false });
	});

	it("leaves texts alone whose missing characters are already counted", () => {
		expect(cuts("{}", "x".repeat(200), 900, { summaryOmittedChars: 3400 })).toEqual({ input: false, result: false });
	});
});

describe("compactCallArgument", () => {
	it("picks the primary field of a JSON preview", () => {
		expect(compactCallArgument('{"description":"x","command":"ls -la"}')).toBe("ls -la");
		expect(compactCallArgument('{"file_path":"/a/b.ts","limit":3}')).toBe("/a/b.ts");
		expect(compactCallArgument('{"path":"src"}')).toBe("src");
		expect(compactCallArgument('{"pattern":"foo.*","path":"src"}')).toBe("src");
		expect(compactCallArgument('{"query":"how","limit":2}')).toBe("how");
		expect(compactCallArgument('{"url":"https://a.dev"}')).toBe("https://a.dev");
	});

	it("falls back to the first string field, then to the raw preview", () => {
		expect(compactCallArgument('{"n":1,"name":"zed"}')).toBe("zed");
		expect(compactCallArgument('{"n":1}')).toBe('{"n":1}');
		expect(compactCallArgument('{"n":"x"…')).toBe('{"n":"x"…');
		expect(compactCallArgument("")).toBe("");
	});

	it("reads the primary field of a preview that was cut short", () => {
		expect(compactCallArgument('{"command":"cd \\"/a b\\" && for d in */; do echo …')).toBe(
			'cd "/a b" && for d in */; do echo …',
		);
		expect(compactCallArgument('{"description":"x","command":"ls \\"a\\"","timeout":12…')).toBe('ls "a"');
		expect(compactCallArgument('{"path":"src/a.ts","content":"very long…')).toBe("src/a.ts");
	});

	it("keeps a huge argument short enough for one row", () => {
		const line = compactCallArgument(JSON.stringify({ command: "echo ".repeat(10_000) }));
		expect(line.length).toBeLessThanOrEqual(301);
		expect(line.endsWith("…")).toBe(true);
	});

	it("keeps the result on one line", () => {
		expect(compactCallArgument('{"command":"a\\n  b\\tc"}')).toBe("a b c");
	});
});

describe("scriptStats", () => {
	it("counts the whole script", () => {
		expect(scriptStats("a\nbb\nccc")).toEqual({ lines: 3, chars: 8 });
		expect(scriptStats("")).toEqual({ lines: 0, chars: 0 });
	});
});

describe("formatCompactCount", () => {
	it("shortens large counts", () => {
		expect([950, 1100, 48_200, 120_400, 1_250_000].map(formatCompactCount)).toEqual([
			"950",
			"1.1k",
			"48.2k",
			"120k",
			"1.3M",
		]);
	});
});

describe("toCodemodeRun", () => {
	it("titles a run by its description, else the first non-empty script line", () => {
		const runs = [
			toCodemodeRun(codemodeBlock("a", { args: { description: " count files ", code: "x" } })),
			toCodemodeRun(codemodeBlock("b")),
		];
		expect(runs.map((run) => run.title)).toEqual(["count files", "await tools.read({})"]);
	});

	it("maps block status and error kind to a run state", () => {
		const failed = (kind: "script" | "timeout" | "aborted") =>
			codemodeBlock(kind, {
				status: "error",
				isError: true,
				uiDetails: { codemode: { kind: "codemode", calls: [], durationMs: 1, error: { kind, message: "m" } } },
			});
		const runs = [
			codemodeBlock("run", { status: "pending", result: undefined, uiDetails: undefined }),
			codemodeBlock("ok"),
			failed("script"),
			failed("timeout"),
			failed("aborted"),
		].map(toCodemodeRun);
		expect(runs.map((run) => run.state)).toEqual(["running", "ok", "failed", "timeout", "aborted"]);
	});

	it("sums the token estimates and subtracts what came back and the script from the tool output", () => {
		const runs = [codemodeBlock("a"), codemodeBlock("b")].map(toCodemodeRun);
		const totals = totalCodemodeRuns(runs);
		expect(totals).toEqual({
			scripts: 2,
			calls: 2,
			durationMs: 200,
			tokens: { toolOutput: 1000, returned: 40, script: 60 },
		});
		expect(totals.tokens && tokensKeptOut(totals.tokens)).toBe(900);
	});

	it("leaves the estimate out for runs saved before it was recorded, and never goes below zero", () => {
		const older = codemodeBlock("old");
		const withoutTokens = {
			...older,
			uiDetails: { codemode: { kind: "codemode" as const, durationMs: 100, calls: [] } },
		};
		expect(totalCodemodeRuns([toCodemodeRun(withoutTokens)]).tokens).toBeNull();
		expect(tokensKeptOut({ toolOutput: 10, returned: 30, script: 5 })).toBe(0);
	});
});
