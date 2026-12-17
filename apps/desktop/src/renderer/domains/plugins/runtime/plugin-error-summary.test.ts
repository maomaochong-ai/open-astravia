// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { formatPluginErrorSummary } from "./plugin-host-apis";

describe("formatPluginErrorSummary", () => {
	it("uses the first non-empty line of an Error message", () => {
		const error = new Error("fatal: unable to access repository\nmore detail");
		expect(formatPluginErrorSummary(error)).toBe("fatal: unable to access repository");
	});

	it("accepts plain strings and objects", () => {
		expect(formatPluginErrorSummary("  connection refused  ")).toBe("connection refused");
		expect(formatPluginErrorSummary({ code: "ECONNREFUSED" })).toBe('{"code":"ECONNREFUSED"}');
	});

	it("returns null when there is nothing to show", () => {
		expect(formatPluginErrorSummary(undefined)).toBeNull();
		expect(formatPluginErrorSummary("   ")).toBeNull();
	});

	it("caps long summaries", () => {
		const summary = formatPluginErrorSummary("x".repeat(600));
		expect(summary).not.toBeNull();
		expect(summary?.length).toBeLessThanOrEqual(240);
		expect(summary?.endsWith("…")).toBe(true);
	});
});
