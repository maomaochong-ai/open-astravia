import { describe, expect, it } from "vitest";
import { extractToolUiDetails } from "./chat-service";

const call = {
	toolName: "read",
	inputPreview: '{"path":"a.ts"}',
	status: "ok",
	durationMs: 12,
	summary: "file text",
	resultTokens: 2250,
};

describe("codemode details", () => {
	it("carries calls, duration and error into the card details", () => {
		expect(
			extractToolUiDetails(undefined, {
				kind: "codemode",
				calls: [call, { ...call, status: "error", summary: "ENOENT" }],
				durationMs: 90,
				tokens: { returned: 12, script: 40 },
				error: { kind: "timeout", message: "took too long" },
			}),
		).toEqual({
			codemode: {
				kind: "codemode",
				calls: [call, { ...call, status: "error", summary: "ENOENT" }],
				durationMs: 90,
				tokens: { returned: 12, script: 40 },
				error: { kind: "timeout", message: "took too long" },
			},
		});
	});

	it("reads details nested under the result", () => {
		const parsed = extractToolUiDetails({ details: { kind: "codemode", calls: [], durationMs: 5 } }, undefined);
		expect(parsed?.codemode).toEqual({ kind: "codemode", calls: [], durationMs: 5 });
	});

	it("carries how much of a call's texts was not stored", () => {
		const cut = { ...call, inputOmittedChars: 10, summaryOmittedChars: 20 };
		const parsed = extractToolUiDetails(undefined, { kind: "codemode", calls: [cut], durationMs: 1 });
		expect(parsed?.codemode?.calls).toEqual([cut]);
	});

	it("drops malformed calls and error shapes instead of throwing", () => {
		const parsed = extractToolUiDetails(undefined, {
			kind: "codemode",
			calls: [null, 7, { inputPreview: "no name" }, { toolName: "bash" }],
			error: { kind: "mystery", message: "x" },
		});
		expect(parsed?.codemode).toEqual({
			kind: "codemode",
			calls: [{ toolName: "bash", inputPreview: "", status: "ok", durationMs: 0, summary: "", resultTokens: 0 }],
			durationMs: 0,
		});
	});

	it("reads a session saved before token estimates: 0 per call and no run estimate", () => {
		const { resultTokens: _omitted, ...older } = call;
		const parsed = extractToolUiDetails(undefined, {
			kind: "codemode",
			calls: [{ ...older, resultChars: 9000 }],
			durationMs: 1,
		});
		expect(parsed?.codemode?.calls.map((entry) => entry.resultTokens)).toEqual([0]);
		expect(parsed?.codemode?.tokens).toBeUndefined();
	});

	it("yields nothing for another kind, a missing calls list, or no details", () => {
		expect(extractToolUiDetails(undefined, { kind: "codemode", calls: "nope" })).toBeUndefined();
		expect(extractToolUiDetails(undefined, { kind: "other", calls: [] })).toBeUndefined();
		expect(extractToolUiDetails(undefined, undefined)).toBeUndefined();
	});
});
