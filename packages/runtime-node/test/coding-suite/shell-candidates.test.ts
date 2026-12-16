import { describe, expect, it } from "vitest";
import {
	type DetectShellCandidatesOptions,
	detectShellCandidatePaths,
	extractVersion,
	probeShellPaths,
	type ShellCandidate,
} from "../../src/coding/index.js";

function exists(...paths: string[]): (path: string) => boolean {
	const set = new Set(paths.map((path) => path.toLowerCase()));
	return (path) => set.has(path.toLowerCase());
}

function found(entries: readonly [string, string][]): (command: string) => string | undefined {
	const map = new Map(entries.map(([command, path]) => [command.toLowerCase(), path]));
	return (command) => map.get(command.toLowerCase());
}

const PWSH = "C:\\softwares\\powershell\\7\\pwsh.exe";
const WINDOWS_POWERSHELL = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
const GIT_BASH = "C:\\softwares\\git\\Git\\bin\\bash.exe";
const GIT_EXE = "C:\\softwares\\git\\Git\\cmd\\git.exe";
const CMD = "C:\\Windows\\System32\\cmd.exe";

/** 假的版本探测：按文件路径返回固定输出，并记录每次调用用了什么参数。 */
function versionProbe(versions: Record<string, string>) {
	const calls: Array<{ file: string; args: readonly string[] }> = [];
	const run = async (file: string, args: readonly string[]) => {
		calls.push({ file, args });
		return { status: 0, stdout: versions[file.toLowerCase()] ?? "" };
	};
	return { run, calls };
}

/** 测试里最常用的组合：同步发现候选，再用假的探测补齐版本。 */
async function detect(
	options: DetectShellCandidatesOptions,
	versions: Record<string, string> = {},
): Promise<ShellCandidate[]> {
	const candidates = detectShellCandidatePaths(options);
	return probeShellPaths(
		candidates.map((candidate) => candidate.path),
		{ run: versionProbe(versions).run },
	);
}

describe("shell 候选探测", () => {
	it("按推荐顺序列出 pwsh、Git Bash、cmd，并带上版本", async () => {
		const candidates = await detect(
			{
				platform: "win32",
				env: {},
				fileExists: exists(PWSH, GIT_BASH, CMD),
				findExecutable: found([
					["pwsh.exe", PWSH],
					["git.exe", GIT_EXE],
					["cmd.exe", CMD],
				]),
			},
			{ [PWSH.toLowerCase()]: "PowerShell 7.4.0", [CMD.toLowerCase()]: "Microsoft Windows [版本 10.0.22621]" },
		);

		expect(candidates.map((candidate) => candidate.path)).toEqual([PWSH, GIT_BASH, CMD]);
		expect(candidates.map((candidate) => candidate.kind)).toEqual(["powershell", "posix", "cmd"]);
		expect(candidates[1]?.name).toBe("Git Bash");
		expect(candidates[0]?.version).toBe("7.4.0");
		expect(candidates[2]?.version).toBe("10.0.22621");
	});

	it("Git Bash 靠 where git 反推：Git 装在非默认目录时也能列出", () => {
		const candidates = detectShellCandidatePaths({
			platform: "win32",
			env: {},
			fileExists: exists(GIT_BASH),
			// 只有 git.exe 在 PATH 上，bash.exe 不在——这正是本机的真实情况。
			findExecutable: found([["git.exe", GIT_EXE]]),
		});

		expect(candidates.map((candidate) => candidate.path)).toEqual([GIT_BASH]);
	});

	it("同一路径不重复出现：ASTRAVIA_BASH 与反推指向同一个文件时只列一次", () => {
		const candidates = detectShellCandidatePaths({
			platform: "win32",
			env: { ASTRAVIA_BASH: GIT_BASH },
			fileExists: exists(GIT_BASH),
			findExecutable: found([["git.exe", GIT_EXE]]),
		});

		expect(candidates).toHaveLength(1);
		expect(candidates[0]?.path).toBe(GIT_BASH);
	});

	it("WSL 启动器不会混进候选", () => {
		const candidates = detectShellCandidatePaths({
			platform: "win32",
			env: {},
			fileExists: exists("C:\\Windows\\System32\\bash.exe"),
			findExecutable: (command) => (command === "bash.exe" ? "C:\\Windows\\System32\\bash.exe" : undefined),
		});

		expect(candidates).toEqual([]);
	});

	it("取不到版本不影响候选本身可用", async () => {
		const candidates = await detect(
			{
				platform: "win32",
				env: {},
				fileExists: exists(CMD),
				findExecutable: found([["cmd.exe", CMD]]),
			},
			{},
		);

		expect(candidates).toEqual([{ path: CMD, kind: "cmd", name: "cmd" }]);
	});

	it("POSIX 平台列出 bash / zsh，且路径不重复", () => {
		const candidates = detectShellCandidatePaths({
			platform: "darwin",
			env: {},
			fileExists: exists("/bin/bash", "/bin/zsh"),
			findExecutable: (command) => (command === "bash" ? "/bin/bash" : command === "zsh" ? "/bin/zsh" : undefined),
		});

		expect(candidates.map((candidate) => candidate.path)).toEqual(["/bin/zsh", "/bin/bash"]);
	});
});

/**
 * 发现候选与问版本是两次不同的代价：前者一次 `where`，后者要起一个解释器。
 * 拆开是为了让设置页先把候选画出来，版本号后补。
 */
describe("候选发现与版本探测分开", () => {
	it("发现阶段不探测版本，也不起任何子进程", () => {
		const candidates = detectShellCandidatePaths({
			platform: "win32",
			env: {},
			fileExists: exists(PWSH),
			findExecutable: found([["pwsh.exe", PWSH]]),
		});

		// 没有 version → 调用方知道「这个名字够渲染了，版本还得单独问」。
		expect(candidates).toEqual([{ path: PWSH, kind: "powershell", name: "PowerShell" }]);
	});

	it("并行探测：每个候选只问一次，且都问到了", async () => {
		const { run, calls } = versionProbe({
			[PWSH.toLowerCase()]: "PowerShell 7.6.11",
			[GIT_BASH.toLowerCase()]: "GNU bash, version 5.2.37(1)-release (x86_64-pc-msys)",
		});

		const candidates = await probeShellPaths([PWSH, GIT_BASH], { run });

		expect(calls.map((call) => call.file)).toEqual([PWSH, GIT_BASH]);
		expect(candidates.map((candidate) => candidate.version)).toEqual(["7.6.11", "5.2.37"]);
	});
});

/**
 * 一台机器同时装 pwsh 7 和 Windows PowerShell 是常态。两个候选都叫 `PowerShell` 的话，
 * 设置页下拉里就是两行一样的字，用户没法选。
 */
describe("同种 shell 的区分名", () => {
	it("pwsh 7 与 Windows PowerShell 5.1 各自带上主版本，不再都叫 PowerShell", async () => {
		const candidates = await detect(
			{
				platform: "win32",
				env: {},
				fileExists: exists(PWSH, WINDOWS_POWERSHELL),
				findExecutable: found([
					["pwsh.exe", PWSH],
					["powershell.exe", WINDOWS_POWERSHELL],
				]),
			},
			{ [PWSH.toLowerCase()]: "PowerShell 7.6.11", [WINDOWS_POWERSHELL.toLowerCase()]: "5.1.26100.10248" },
		);

		expect(candidates.map((candidate) => candidate.qualifier)).toEqual(["PowerShell 7", "Windows PowerShell 5.1"]);
		// name 保持短名：别处按名字分类，不跟着版本变。
		expect(candidates.map((candidate) => candidate.name)).toEqual(["PowerShell", "PowerShell"]);
	});

	it("Git Bash 与 cmd 不额外加版本：一台机器通常只有一份，加了反而啰嗦", async () => {
		const candidates = await detect(
			{
				platform: "win32",
				env: {},
				fileExists: exists(GIT_BASH, CMD),
				findExecutable: found([
					["git.exe", GIT_EXE],
					["cmd.exe", CMD],
				]),
			},
			{
				[GIT_BASH.toLowerCase()]: "GNU bash, version 5.2.37(1)-release (x86_64-pc-msys)",
				[CMD.toLowerCase()]: "Microsoft Windows [版本 10.0.26100.4946]",
			},
		);

		expect(candidates.map((candidate) => candidate.qualifier)).toEqual([undefined, undefined]);
	});

	it("取不到版本时没有区分名，界面退回短名而不是显示空标签", async () => {
		const candidates = await detect(
			{
				platform: "win32",
				env: {},
				fileExists: exists(PWSH),
				findExecutable: found([["pwsh.exe", PWSH]]),
			},
			{},
		);

		expect(candidates).toEqual([{ path: PWSH, kind: "powershell", name: "PowerShell" }]);
	});
});

/**
 * 问版本不能统一用 `--version`：Windows PowerShell 会把 `--version` 当成语法报错退出，
 * 于是它永远拿不到版本，两个 PowerShell 在下拉里又变回同名。
 */
describe("按 shell 家族选探测参数", () => {
	it("PowerShell 用 $PSVersionTable，而不是 --version", async () => {
		const probe = versionProbe({ [WINDOWS_POWERSHELL.toLowerCase()]: "5.1.26100.10248" });

		await probeShellPaths([WINDOWS_POWERSHELL], { run: probe.run });

		expect(probe.calls[0]?.args).toEqual([
			"-NoProfile",
			"-NonInteractive",
			"-Command",
			"$PSVersionTable.PSVersion.ToString()",
		]);
	});

	it("cmd 用 /d /s /c ver：--version 会连带打出横幅和当前目录的提示符", async () => {
		const probe = versionProbe({ [CMD.toLowerCase()]: "Microsoft Windows [Version 10.0.26300.10251]" });

		await probeShellPaths([CMD], { run: probe.run });

		expect(probe.calls[0]?.args).toEqual(["/d", "/s", "/c", "ver"]);
	});

	it("POSIX 家族用 --version", async () => {
		const probe = versionProbe({ [GIT_BASH.toLowerCase()]: "GNU bash, version 5.2.37(1)-release" });

		await probeShellPaths([GIT_BASH], { run: probe.run });

		expect(probe.calls[0]?.args).toEqual(["--version"]);
	});
});

/**
 * 各家的 `--version` 输出长度和内容都不一样，直接透传会让设置页下拉一项比一项长。
 * 这里锁住「只留版本号」这个结果，并覆盖本地化输出（中文 Windows 的 cmd 写「版本」）。
 */
describe("版本号提取", () => {
	it("bash：去掉 release 与架构，只留版本号", () => {
		expect(
			extractVersion(
				"GNU bash, version 5.2.37(1)-release (x86_64-pc-msys)\nCopyright (C) 2022 Free Software Foundation",
			),
		).toBe("5.2.37");
	});

	it("cmd：从方括号里取，中英文都认", () => {
		expect(extractVersion("Microsoft Windows [版本 10.0.26100.4946]")).toBe("10.0.26100.4946");
		expect(extractVersion("Microsoft Windows [Version 10.0.22621.2861]")).toBe("10.0.22621.2861");
	});

	it("pwsh：首行只有名字和版本号", () => {
		expect(extractVersion("PowerShell 7.6.11")).toBe("7.6.11");
	});

	it("PowerShell 5.1 的纯版本号行", () => {
		expect(extractVersion("5.1.26100.10248\r\n")).toBe("5.1.26100.10248");
	});

	it("完全取不到版本时返回 undefined，界面不显示版本而不是显示半句废话", () => {
		expect(extractVersion("")).toBeUndefined();
		expect(extractVersion("unknown\n")).toBeUndefined();
	});
});
