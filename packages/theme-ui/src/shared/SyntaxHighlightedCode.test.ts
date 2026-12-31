// @vitest-environment node

import { describe, expect, it } from "vitest";
import { prepareHighlight } from "./SyntaxHighlightedCode";

describe("prepareHighlight", () => {
	it("skips budget scanning and content hashing while a streaming tail is live", () => {
		expect(prepareHighlight("const a = 1;", "ts", "dark", true)).toEqual({ eligible: false, cacheKey: "" });
		expect(prepareHighlight("x".repeat(30_001), "ts", "dark", true)).toEqual({
			eligible: false,
			cacheKey: "",
		});
	});

	it("prepares a content-addressed cache key once the block is settled", () => {
		const prepared = prepareHighlight("const a = 1;", "ts", "dark", false);
		expect(prepared.eligible).toBe(true);
		expect(prepared.cacheKey).toContain("dark\0ts\0");
		expect(prepareHighlight("const a = 1;", "ts", "dark", false).cacheKey).toBe(prepared.cacheKey);
		expect(prepareHighlight("const a = 1;", "ts", "light", false).cacheKey).not.toBe(prepared.cacheKey);
	});

	it("keeps over-budget code ineligible", () => {
		expect(prepareHighlight("x".repeat(2001), "ts", "dark", false)).toEqual({ eligible: false, cacheKey: "" });
		expect(prepareHighlight("x\n".repeat(1001), "ts", "dark", false)).toEqual({ eligible: false, cacheKey: "" });
		expect(prepareHighlight("x".repeat(1000), "a".repeat(129), "dark", false)).toEqual({
			eligible: false,
			cacheKey: "",
		});
	});
});
