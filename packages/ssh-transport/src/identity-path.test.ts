import { describe, expect, it } from "vitest";
import { expandIdentityPath, resolveIdentityPath, stripMatchingQuotes } from "./identity-path.js";

describe("identity path expansion", () => {
	const options = { platform: "linux" as const, homeDir: "/home/tester" };

	it("expands ~ and %USERPROFILE% without touching other characters", () => {
		expect(expandIdentityPath("~", options)).toBe("/home/tester");
		expect(expandIdentityPath("~/.ssh/id ed25519", options)).toBe("/home/tester/.ssh/id ed25519");
		expect(expandIdentityPath("%USERPROFILE%\\.ssh\\id_rsa", { platform: "win32", homeDir: "C:/Users/me" })).toBe(
			"C:\\Users\\me\\.ssh\\id_rsa",
		);
		expect(expandIdentityPath('"/home/tester/.ssh/key"', options)).toBe("/home/tester/.ssh/key");
	});

	it("keeps lexical dot segments for OpenSSH to resolve", () => {
		expect(expandIdentityPath("~/.ssh/link/../key", options)).toBe("/home/tester/.ssh/link/../key");
	});

	it("resolves relative paths and leaves absolute paths unchanged", () => {
		expect(resolveIdentityPath("~/.ssh/key", options)).toBe("/home/tester/.ssh/key");
		expect(resolveIdentityPath("", options)).toBe("");
		expect(stripMatchingQuotes("'abc'")).toBe("abc");
		expect(stripMatchingQuotes("'abc")).toBe("'abc");
	});
});
