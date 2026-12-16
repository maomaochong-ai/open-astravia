import { describe, expect, it } from "vitest";
import { detectShellCandidatePathsAsync } from "./shell-candidates.js";

describe("detectShellCandidatePathsAsync", () => {
	it("resolves Windows shell commands concurrently and preserves recommended order", async () => {
		const started: string[] = [];
		const resolvers: Array<() => void> = [];
		const existing = new Set([
			"C:\\Program Files\\PowerShell\\7\\pwsh.exe",
			"C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
			"C:\\Program Files\\Git\\cmd\\git.exe",
			"C:\\Program Files\\Git\\bin\\bash.exe",
			"C:\\Windows\\System32\\cmd.exe",
		]);
		const lookupMap = new Map<string, string>([
			["pwsh.exe", "C:\\Program Files\\PowerShell\\7\\pwsh.exe"],
			["powershell.exe", "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"],
			["git.exe", "C:\\Program Files\\Git\\cmd\\git.exe"],
			["cmd.exe", "C:\\Windows\\System32\\cmd.exe"],
		]);

		const promise = detectShellCandidatePathsAsync({
			platform: "win32",
			env: {},
			fileExists: (path) => existing.has(path),
			findExecutableAsync: async (command) => {
				started.push(command);
				await new Promise<void>((resolve) => {
					resolvers.push(resolve);
				});
				return lookupMap.get(command);
			},
		});

		await new Promise((resolve) => setTimeout(resolve, 10));
		expect(new Set(started)).toEqual(new Set(["pwsh.exe", "powershell.exe", "git.exe", "bash.exe", "cmd.exe"]));
		while (resolvers.length > 0) resolvers.shift()?.();

		const candidates = await promise;
		expect(candidates.map((candidate) => candidate.path)).toEqual([
			"C:\\Program Files\\PowerShell\\7\\pwsh.exe",
			"C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
			"C:\\Program Files\\Git\\bin\\bash.exe",
			"C:\\Windows\\System32\\cmd.exe",
		]);
	});
});
