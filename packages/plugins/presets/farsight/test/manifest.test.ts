import { describe, expect, it } from "vitest";
import manifest from "../plugin.json";

describe("plugin manifest contract", () => {
	it("requires Plugin API 2.26.0 for ctx.speech.pushAudio", () => {
		const match = /^\^(\d+)\.(\d+)\.(\d+)$/.exec(manifest.pluginApiVersion);
		expect(match).not.toBeNull();
		const major = Number(match?.[1]);
		const minor = Number(match?.[2]);
		expect(major).toBe(2);
		expect(minor).toBeGreaterThanOrEqual(26);
	});

	it("declares shell.openExternal for opening links through the host", () => {
		expect(manifest.permissions).toContain("shell.openExternal");
	});
});
