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

	it("declares managed browser automation permissions and host scope", () => {
		expect(manifest.permissions).toEqual(
			expect.arrayContaining(["browser.open", "browser.read", "browser.interact", "browser.runtime.manage"]),
		);
		expect(manifest.browser?.allowedHosts).toEqual(["*"]);
	});
	it("exposes the desktop-control skill to the host agent", () => {
		expect(manifest.permissions).toContain("agent.skills.control");
		expect(manifest.agent?.skillPaths).toContain("agent/skills/desktop-control");
	});

	it("allows loopback network access for the managed EOU sidecar", () => {
		expect(manifest.network?.allowedHosts).toContain("127.0.0.1");
	});
});
