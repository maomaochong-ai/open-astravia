import { describe, expect, it } from "vitest";
import {
	createShellRuntime,
	type ShellRuntime,
	type ShellSettingsSnapshot,
} from "../../../src/host/command-execution/shell-runtime.js";

const POWERSHELL = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
const GIT_BASH = "C:\\softwares\\git\\Git\\bin\\bash.exe";

/**
 * 用户视角的连续操作：设置页改 shell → Agent 下一条命令。
 *
 * 这里不 mock 内部协作者，只喂「用户当前配置了什么」，断言「命令最终用哪个壳」和
 * 「解析器被真正调用了几次」——后者是缓存行为的可观察结果（解析一次要 spawn 一次
 * `where`，重复解析会拖慢每条命令）。
 */
function createFixture(initial: ShellSettingsSnapshot): {
	runtime: ShellRuntime;
	setSettings(next: ShellSettingsSnapshot): void;
	resolveCalls: () => number;
} {
	let settings = initial;
	let calls = 0;
	const runtime = createShellRuntime({
		readShellSettings: () => settings,
		settingsPath: "C:\\fake\\settings.json",
		resolve: (options = {}) => {
			calls += 1;
			const shell = options.customShellPath;
			if (!shell) return { executable: POWERSHELL, args: ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command"] };
			// 自定义路径按文件名分类，与真实 `resolveNodeShell` 的判定一致即可。
			return shell.toLowerCase().includes("bash")
				? { executable: shell, args: ["-lc"] }
				: { executable: shell, args: ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command"] };
		},
	});
	return {
		runtime,
		setSettings: (next) => {
			settings = next;
		},
		resolveCalls: () => calls,
	};
}

describe("shell 解析缓存", () => {
	it("同样的设置重复取用只解析一次——每条命令都 spawn 一次 where 是不可接受的", () => {
		const fixture = createFixture({ shellPath: undefined, shellCommandPrefix: undefined });

		fixture.runtime.resolveInvocation();
		fixture.runtime.resolveInvocation();
		fixture.runtime.resolveInvocation();

		expect(fixture.resolveCalls()).toBe(1);
	});

	it("用户在设置页把 shell 换成 Git Bash 后，下一条命令立刻用新壳", () => {
		const fixture = createFixture({ shellPath: undefined, shellCommandPrefix: undefined });
		expect(fixture.runtime.resolveInvocation().executable).toBe(POWERSHELL);

		fixture.setSettings({ shellPath: GIT_BASH, shellCommandPrefix: undefined });

		expect(fixture.runtime.resolveInvocation()).toMatchObject({ executable: GIT_BASH, args: ["-lc"] });
	});

	it("从自定义 shell 清回「自动选择」时同样立即生效", () => {
		const fixture = createFixture({ shellPath: GIT_BASH, shellCommandPrefix: undefined });
		expect(fixture.runtime.resolveInvocation().executable).toBe(GIT_BASH);

		fixture.setSettings({ shellPath: undefined, shellCommandPrefix: undefined });

		expect(fixture.runtime.resolveInvocation().executable).toBe(POWERSHELL);
	});

	it("换成同一个路径时不重复解析：缓存按值而不是按读取次数", () => {
		const fixture = createFixture({ shellPath: GIT_BASH, shellCommandPrefix: undefined });

		fixture.runtime.resolveInvocation();
		fixture.runtime.resolveInvocation();

		expect(fixture.resolveCalls()).toBe(1);
	});

	it("命令前缀跟着同一次设置读取走，不会与 shell 选择错位", () => {
		const fixture = createFixture({ shellPath: undefined, shellCommandPrefix: "Set-Alias ll Get-ChildItem" });

		// 未设 shellPath → 自动选择到 PowerShell；Windows 上还会附加 UTF-8 输出编码前缀。
		const invocation = fixture.runtime.resolveInvocation();
		expect(invocation.commandPrefix).toContain("Set-Alias ll Get-ChildItem");
		if (process.platform === "win32") {
			expect(invocation.commandPrefix).toContain("[Console]::OutputEncoding");
		} else {
			expect(invocation.commandPrefix).toBe("Set-Alias ll Get-ChildItem");
		}

		fixture.setSettings({ shellPath: GIT_BASH, shellCommandPrefix: "Set-Alias ll Get-ChildItem" });

		// 换成 POSIX 壳后不应再塞 PowerShell 的编码前缀，否则命令在 bash 里直接语法错误。
		const posixInvocation = fixture.runtime.resolveInvocation();
		expect(posixInvocation.commandPrefix).toBe("Set-Alias ll Get-ChildItem");
	});
});
