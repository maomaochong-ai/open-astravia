import { delimiter } from "node:path";
import { describe, expect, it } from "vitest";
import {
	classifyNodeShell,
	createNodeShellEnvironment,
	getNodeShellCommandPrefix,
	resolveNodeShell,
	WINDOWS_POWERSHELL_UTF8_COMMAND_PREFIX,
} from "../../src/coding/index.js";

describe("Node shell runtime", () => {
	it("validates and selects a custom shell", () => {
		// POSIX 壳按种类分派到登录 shell：`-c` 不读 profile，用户装的工具不在 PATH 里。
		expect(resolveNodeShell({ customShellPath: "C:/tools/bash.exe", fileExists: () => true })).toEqual({
			executable: "C:/tools/bash.exe",
			args: ["-lc"],
		});
		// 认不出的程序保持既有行为 `-c`，不猜。
		expect(resolveNodeShell({ customShellPath: "C:/tools/fish.exe", fileExists: () => true })).toEqual({
			executable: "C:/tools/fish.exe",
			args: ["-c"],
		});
		expect(() =>
			resolveNodeShell({
				customShellPath: "C:/missing/bash.exe",
				settingsPath: "C:/astravia/settings.json",
				fileExists: () => false,
			}),
		).toThrow("Please update shellPath in C:/astravia/settings.json");
	});

	it("rejects a WSL launcher as a shell", () => {
		expect(() =>
			resolveNodeShell({ customShellPath: "C:/Windows/System32/wsl.exe", fileExists: () => true }),
		).toThrow(/WSL launcher/);
	});

	it("classifies shell families", () => {
		expect(classifyNodeShell("C:\\Program Files\\PowerShell\\7\\pwsh.exe")).toBe("powershell");
		expect(classifyNodeShell("C:\\Program Files\\Git\\bin\\bash.exe")).toBe("posix");
		expect(classifyNodeShell("/bin/zsh")).toBe("posix");
		expect(classifyNodeShell("C:\\Windows\\System32\\cmd.exe")).toBe("cmd");
		expect(classifyNodeShell("C:\\Windows\\System32\\bash.exe")).toBe("wsl-launcher");
	});

	it("uses the stable Windows shell preference and fallback", () => {
		const found = new Map([["powershell.exe", "C:/Windows/powershell.exe"]]);
		expect(
			resolveNodeShell({
				platform: "win32",
				fileExists: () => false,
				findExecutable: (name) => found.get(name),
			}),
		).toEqual({
			executable: "C:/Windows/powershell.exe",
			args: ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command"],
		});
		expect(resolveNodeShell({ platform: "win32", fileExists: () => false, findExecutable: () => undefined })).toEqual(
			{ executable: "cmd.exe", args: ["/d", "/s", "/c"] },
		);
	});

	it("adds the PowerShell UTF-8 prefix only on Windows", () => {
		expect(getNodeShellCommandPrefix("C:/tools/pwsh.exe", "win32")).toBe(WINDOWS_POWERSHELL_UTF8_COMMAND_PREFIX);
		expect(getNodeShellCommandPrefix("/usr/bin/pwsh", "linux")).toBeUndefined();
	});

	it("prepends the managed bin directory exactly once", () => {
		const binDirectory = process.platform === "win32" ? "C:/astravia/bin" : "/astravia/bin";
		const initialPath =
			process.platform === "win32"
				? ["C:/Windows", "C:/tools"].join(delimiter)
				: ["/usr/local/bin", "/usr/bin"].join(delimiter);
		const first = createNodeShellEnvironment(binDirectory, { Path: initialPath, KEEP: "value" });
		const second = createNodeShellEnvironment(binDirectory, first);
		expect(first.Path).toBe([binDirectory, initialPath].join(delimiter));
		expect(second.Path).toBe(first.Path);
		expect(second.KEEP).toBe("value");
	});
});
