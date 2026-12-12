import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { detectShellCandidates } from "../../src/coding/host/shell-candidates.js";

const run = (): { status: number; stdout: string } => ({ status: 0, stdout: "v1.0\nsecond line" });
const normalize = (path: string): string => path.replace(/\\/g, "/").toLowerCase();

function fileSet(...paths: string[]): (path: string) => boolean {
	const set = new Set(paths.map(normalize));
	return (path) => set.has(normalize(path));
}

describe("detectShellCandidates", () => {
	it("orders Windows candidates pwsh → powershell → Git Bash → cmd", () => {
		const pwsh = "C:/pwsh/pwsh.exe";
		const powershell = "C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe";
		const cmd = "C:/Windows/System32/cmd.exe";
		const gitBash = join("C:/Program Files/Git", "bin", "bash.exe");
		const found: Record<string, string | undefined> = {
			"pwsh.exe": pwsh,
			"powershell.exe": powershell,
			"cmd.exe": cmd,
			"git.exe": join("C:/Program Files/Git", "cmd", "git.exe"),
		};
		const candidates = detectShellCandidates({
			platform: "win32",
			env: {},
			fileExists: fileSet(pwsh, powershell, cmd, gitBash),
			findExecutable: (command) => found[command],
			run,
		});

		expect(candidates.map((candidate) => normalize(candidate.path))).toEqual(
			[pwsh, powershell, gitBash, cmd].map(normalize),
		);
		expect(candidates.map((candidate) => candidate.name)).toEqual([
			"PowerShell",
			"PowerShell",
			"Git Bash",
			"Command Prompt",
		]);
		// 版本取第一行非空输出，不把整段 --version 塞进界面。
		expect(candidates[0]?.version).toBe("v1.0");
	});

	it("never lists a WSL launcher as a candidate", () => {
		const cmd = "C:/Windows/System32/cmd.exe";
		const candidates = detectShellCandidates({
			platform: "win32",
			env: {},
			fileExists: fileSet("C:/Windows/System32/bash.exe", cmd),
			findExecutable: (command) => {
				if (command === "bash.exe") return "C:/Windows/System32/bash.exe";
				if (command === "cmd.exe") return cmd;
				return undefined;
			},
			run,
		});

		expect(candidates.map((candidate) => normalize(candidate.path))).toEqual([normalize(cmd)]);
	});

	it("dedupes the same path reached from two sources", () => {
		const bash = join("C:/Git", "bin", "bash.exe");
		const candidates = detectShellCandidates({
			platform: "win32",
			env: { ASTRAVIA_BASH: bash, GIT_BASH: bash },
			fileExists: fileSet(bash),
			findExecutable: () => undefined,
			run,
		});

		expect(candidates).toHaveLength(1);
		expect(candidates[0]?.kind).toBe("posix");
	});
});
