import { afterEach, describe, expect, it, vi } from "vitest";

const calls: Array<{ command: string; args: readonly string[]; options?: Record<string, unknown> }> = [];
const responses: Array<{ status: number; stdout: string }> = [];

vi.mock("node:child_process", async (importOriginal) => {
	const actual = await importOriginal<typeof import("node:child_process")>();
	return {
		...actual,
		spawnSync: (command: string, args: readonly string[], options?: Record<string, unknown>) => {
			calls.push({ command, args, options });
			return responses.shift() ?? { status: 1, stdout: "" };
		},
	};
});

vi.mock("node:fs", async (importOriginal) => {
	const actual = await importOriginal<typeof import("node:fs")>();
	return { ...actual, existsSync: (path: string) => path.includes("found") };
});

describe("findExecutableOnPath cache", () => {
	afterEach(() => {
		calls.length = 0;
		responses.length = 0;
		vi.unstubAllEnvs();
		vi.resetModules();
	});

	it("caches positive and negative lookups per PATH and passes windowsHide", async () => {
		vi.stubEnv("PATH", "C:\\Windows\\System32");
		responses.push({ status: 1, stdout: "" }, { status: 0, stdout: "C:\\Tools\\found-pwsh.exe\r\n" });

		const { findExecutableOnPath } = await import("../../src/coding/host/node-shell.js");

		expect(findExecutableOnPath("pwsh.exe", "win32")).toBeUndefined();
		expect(findExecutableOnPath("pwsh.exe", "win32")).toBeUndefined();
		expect(calls).toEqual([
			{
				command: "where",
				args: ["pwsh.exe"],
				options: { encoding: "utf-8", timeout: 5_000, windowsHide: true },
			},
		]);

		// PATH change invalidates the cached miss and caches the new hit.
		vi.stubEnv("PATH", "C:\\Tools;C:\\Windows\\System32");
		expect(findExecutableOnPath("pwsh.exe", "win32")).toBe("C:\\Tools\\found-pwsh.exe");
		expect(findExecutableOnPath("pwsh.exe", "win32")).toBe("C:\\Tools\\found-pwsh.exe");
		expect(calls).toHaveLength(2);
	});
});
