import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findGitBash, isWslBashLauncher } from "../../src/coding/host/git-bash-locator.js";

const normalize = (path: string): string => path.replace(/\\/g, "/").toLowerCase();

describe("findGitBash", () => {
	it("derives the install root from where git.exe, not from a hard-coded path", () => {
		const bash = join("C:/softwares/git/Git", "bin", "bash.exe");
		const found = findGitBash({
			platform: "win32",
			env: {},
			fileExists: (path) => normalize(path) === normalize(bash),
			findExecutables: (command) => (command === "git.exe" ? [join("C:/softwares/git/Git", "cmd", "git.exe")] : []),
		});

		expect(normalize(found ?? "")).toBe(normalize(bash));
	});

	it("prefers an explicit ASTRAVIA_BASH over discovery", () => {
		const found = findGitBash({
			platform: "win32",
			env: { ASTRAVIA_BASH: "D:/tools/bash.exe" },
			fileExists: (path) => normalize(path) === "d:/tools/bash.exe",
			findExecutables: () => [],
		});

		expect(found).toBe("D:/tools/bash.exe");
	});

	it("skips the WSL launcher on PATH", () => {
		const gitBash = join("C:/Program Files/Git", "bin", "bash.exe");
		const found = findGitBash({
			platform: "win32",
			env: {},
			fileExists: () => true,
			findExecutables: (command) => (command === "bash.exe" ? ["C:/Windows/System32/bash.exe", gitBash] : []),
		});

		expect(normalize(found ?? "")).toBe(normalize(gitBash));
	});

	it("falls back to /bin/bash on POSIX hosts", () => {
		expect(findGitBash({ platform: "linux", env: {}, fileExists: (path) => path === "/usr/bin/bash" })).toBe(
			"/usr/bin/bash",
		);
	});
});

describe("isWslBashLauncher", () => {
	it("recognises System32 and WindowsApps stubs", () => {
		expect(isWslBashLauncher("C:\\Windows\\System32\\bash.exe")).toBe(true);
		expect(isWslBashLauncher("C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps\\bash.exe")).toBe(true);
		expect(isWslBashLauncher("C:\\Program Files\\Git\\bin\\bash.exe")).toBe(false);
	});
});
