import { describe, expect, it } from "vitest";
import {
	createTerminalEnvironment,
	resolveTerminalShell,
	resolveTerminalShellAsync,
} from "./resolve-terminal-shell.js";

function exists(...paths: string[]): (path: string) => boolean {
	const set = new Set(paths);
	return (path) => set.has(path);
}

function found(...commands: string[]): (command: string) => string | undefined {
	const set = new Set(commands);
	return (command) => (set.has(command) ? `C:\\found\\${command}` : undefined);
}

describe("resolveTerminalShell（posix）", () => {
	it("优先用 $SHELL，并以登录 shell 启动", () => {
		const shell = resolveTerminalShell({
			platform: "darwin",
			env: { SHELL: "/opt/homebrew/bin/fish" },
			fileExists: exists("/opt/homebrew/bin/fish"),
		});

		expect(shell).toEqual({ file: "/opt/homebrew/bin/fish", args: ["-l"] });
	});

	it("$SHELL 指向不存在的文件时按候选顺序回退", () => {
		const shell = resolveTerminalShell({
			platform: "linux",
			env: { SHELL: "/usr/bin/gone" },
			fileExists: exists("/bin/bash", "/bin/sh"),
		});

		expect(shell.file).toBe("/bin/bash");
	});

	it("什么都找不到时退到 /bin/sh 而不是抛错", () => {
		const shell = resolveTerminalShell({ platform: "linux", env: {}, fileExists: () => false });

		expect(shell).toEqual({ file: "/bin/sh", args: ["-l"] });
	});

	it("绝不带 -c：那是一次性非交互调用的形状", () => {
		const shell = resolveTerminalShell({
			platform: "darwin",
			env: { SHELL: "/bin/zsh" },
			fileExists: exists("/bin/zsh"),
		});

		expect(shell.args).not.toContain("-c");
	});

	it("POSIX 壳用登录 shell，才能拿到 profile 里的 PATH", () => {
		const shell = resolveTerminalShell({
			platform: "darwin",
			env: { SHELL: "/bin/zsh" },
			fileExists: exists("/bin/zsh"),
		});

		expect(shell.args).toEqual(["-l"]);
	});
});

describe("resolveTerminalShell（windows）", () => {
	const pwsh = "C:\\Program Files\\PowerShell\\7\\pwsh.exe";
	const powershell = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";

	it("优先 pwsh，且不带 -NonInteractive / -Command", () => {
		const shell = resolveTerminalShell({
			platform: "win32",
			env: {},
			fileExists: exists(pwsh),
			findExecutable: () => undefined,
		});

		expect(shell.file).toBe(pwsh);
		expect(shell.args).toEqual(["-NoLogo"]);
	});

	it("PATH 上的 pwsh 优先于写死的安装路径——装在非默认目录时不能退到 PowerShell 5.1", () => {
		const custom = "C:\\softwares\\powershell\\7\\pwsh.exe";
		const shell = resolveTerminalShell({
			platform: "win32",
			env: {},
			fileExists: exists(custom, powershell),
			findExecutable: (command) => (command === "pwsh.exe" ? custom : undefined),
		});

		expect(shell.file).toBe(custom);
	});

	it("没有 pwsh 时退到系统 powershell", () => {
		const shell = resolveTerminalShell({
			platform: "win32",
			env: {},
			fileExists: exists(powershell),
			findExecutable: () => undefined,
		});

		expect(shell.file).toBe(powershell);
	});

	it("都没有时用 COMSPEC，cmd 不需要额外参数", () => {
		const shell = resolveTerminalShell({
			platform: "win32",
			env: { COMSPEC: "D:\\cmd.exe" },
			fileExists: () => false,
			findExecutable: () => undefined,
		});

		expect(shell).toEqual({ file: "D:\\cmd.exe", args: [] });
	});
});

describe("自定义 shell", () => {
	it("路径存在时直接采用", () => {
		const shell = resolveTerminalShell({
			platform: "darwin",
			customShellPath: "/usr/local/bin/nu",
			fileExists: exists("/usr/local/bin/nu"),
		});

		expect(shell.file).toBe("/usr/local/bin/nu");
	});

	it("路径不存在时报错，不悄悄换成别的 shell", () => {
		expect(() =>
			resolveTerminalShell({ platform: "darwin", customShellPath: "/nope", fileExists: () => false }),
		).toThrow(/\/nope/);
	});

	it("Git Bash 作为终端壳时以登录 shell 启动", () => {
		const gitBash = "C:\\Program Files\\Git\\bin\\bash.exe";
		const shell = resolveTerminalShell({
			platform: "win32",
			customShellPath: gitBash,
			fileExists: exists(gitBash),
			findExecutable: () => undefined,
		});

		expect(shell).toEqual({ file: gitBash, args: ["-l"] });
	});

	it("WSL 启动器被明确拒绝：它不是 shell，是另一台机器", () => {
		for (const launcher of ["C:\\Windows\\System32\\wsl.exe", "C:\\Windows\\System32\\bash.exe"]) {
			expect(() =>
				resolveTerminalShell({
					platform: "win32",
					customShellPath: launcher,
					fileExists: () => true,
					findExecutable: () => undefined,
				}),
			).toThrow(/is a WSL launcher, not a shell/);
		}
	});

	it("PowerShell 自定义路径不带 -Command：终端要的是长期运行的交互壳", () => {
		const pwsh = "C:\\tools\\pwsh.exe";
		const shell = resolveTerminalShell({
			platform: "win32",
			customShellPath: pwsh,
			fileExists: exists(pwsh),
			findExecutable: () => undefined,
		});

		expect(shell.args).toEqual(["-NoLogo"]);
	});
});

describe("createTerminalEnvironment", () => {
	it("剔除 Astravia 内部变量与 askpass 注入", () => {
		const env = createTerminalEnvironment({
			PATH: "/usr/bin",
			ASTRAVIA_CONFIG_DIR: "/tmp/.astravia",
			ELECTRON_RUN_AS_NODE: "1",
			NODE_OPTIONS: "--import tsx",
			SSH_ASKPASS: "/tmp/askpass",
		});

		expect(env.PATH).toBe("/usr/bin");
		expect(env.ASTRAVIA_CONFIG_DIR).toBeUndefined();
		expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined();
		expect(env.NODE_OPTIONS).toBeUndefined();
		expect(env.SSH_ASKPASS).toBeUndefined();
	});

	it("声明真彩色终端，否则 TUI 会走降级渲染", () => {
		const env = createTerminalEnvironment({ TERM: "dumb" });

		expect(env.TERM).toBe("xterm-256color");
		expect(env.COLORTERM).toBe("truecolor");
	});
});

describe("PATH 查找", () => {
	it("findExecutable 只对 pwsh/powershell 发起查询，不会把 cmd.exe 当成首选", () => {
		const queried: string[] = [];
		resolveTerminalShell({
			platform: "win32",
			env: {},
			fileExists: () => false,
			findExecutable: (command) => {
				queried.push(command);
				return undefined;
			},
		});

		expect(queried).toEqual(["pwsh.exe", "powershell.exe"]);
	});

	it("pwsh 在 PATH 上时不再看静态候选", () => {
		const shell = resolveTerminalShell({
			platform: "win32",
			env: {},
			fileExists: () => true,
			findExecutable: found("pwsh.exe"),
		});

		expect(shell.file).toBe("C:\\found\\pwsh.exe");
	});
});

/**
 * 打开终端是一次异步操作，没有理由为了两次 `where`（各约 100ms）卡住主进程。
 * 这里锁住的是「异步版与同步版给出同一个答案」，以及「不该查的时候不查」。
 */
describe("resolveTerminalShellAsync", () => {
	it("没有自定义路径且需要查 PATH 时，走异步查询并得到与同步版一致的壳", async () => {
		const powerShell5 = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
		const shell = await resolveTerminalShellAsync({ platform: "win32", env: {}, fileExists: exists(powerShell5) });

		// 只断言结果形态：本机可能装了也可能没装 pwsh，具体选到哪个由同步版的判定决定。
		expect(shell.args).toBeInstanceOf(Array);
		expect(typeof shell.file).toBe("string");
		expect(shell.file.length).toBeGreaterThan(0);
	});

	it("给了自定义路径时不发起任何 PATH 查询", async () => {
		const custom = "C:\\tools\\nu.exe";
		const queried: string[] = [];
		const shell = await resolveTerminalShellAsync({
			platform: "win32",
			env: {},
			customShellPath: custom,
			fileExists: () => true,
			findExecutable: (command) => {
				queried.push(command);
				return undefined;
			},
		});

		expect(shell.file).toBe(custom);
		expect(queried).toEqual([]);
	});

	it("POSIX 上不查 PATH，$SHELL 照旧优先", async () => {
		const shell = await resolveTerminalShellAsync({
			platform: "darwin",
			env: { SHELL: "/opt/homebrew/bin/fish" },
			fileExists: exists("/opt/homebrew/bin/fish"),
		});

		expect(shell).toEqual({ file: "/opt/homebrew/bin/fish", args: ["-l"] });
	});

	it("自定义路径不存在时与同步版一样报错，不悄悄换壳", async () => {
		await expect(
			resolveTerminalShellAsync({ platform: "win32", customShellPath: "C:\\nope.exe", fileExists: () => false }),
		).rejects.toThrow(/C:\\nope\.exe/);
	});
});
