import { describe, expect, it, vi } from "vitest";
import type { SshProcessInvocation, SshProcessResult, SshProcessRunner } from "../src/process-runner.js";
import { WslConnection } from "../src/wsl-connection.js";
import { isWslClientDiagnostic } from "../src/wsl-process-runner.js";

function fakeRunner() {
	const run = vi.fn(
		async (_invocation: SshProcessInvocation): Promise<SshProcessResult> => ({
			exitCode: 0,
			stdout: new TextEncoder().encode("ok"),
			stderr: "",
			aborted: false,
		}),
	);
	const runner: SshProcessRunner = { run };
	return { runner, run };
}

describe("WslConnection", () => {
	it("hands the command string to wsl.exe --exec, not through a shell re-parse", async () => {
		const { runner, run } = fakeRunner();
		const connection = new WslConnection({ id: "wsl-1", label: "Ubuntu", distro: "Ubuntu-22.04" }, { runner });

		await connection.exec('printf %s "$1"', { timeoutMs: 5_000 });

		const commandArgv = run.mock.calls
			.map(([invocation]) => [...invocation.argv])
			.find((argv) => argv.some((part) => part.includes("printf")));
		// --exec 是 exec 语义：整条命令串作为一个 argv 元素到达发行版。
		expect(commandArgv?.slice(0, 4)).toEqual(["-d", "Ubuntu-22.04", "--exec", "/bin/sh"]);
		expect(commandArgv?.[4]).toBe("-c");
		expect(commandArgv?.[5]).toContain("printf");
	});

	it("does not open a port-forward tunnel: WSL 2 ports already reach Windows localhost", async () => {
		const { runner, run } = fakeRunner();
		const connection = new WslConnection({ id: "wsl-1", label: "Ubuntu", distro: "Ubuntu" }, { runner });

		await connection.forwardPort(3000, 3000);

		expect(run).not.toHaveBeenCalled();
	});
});

describe("isWslClientDiagnostic", () => {
	it("recognises client warnings in both languages", () => {
		expect(isWslClientDiagnostic("wsl: 检测到 localhost 代理配置，但未镜像到 WSL。")).toBe(true);
		expect(isWslClientDiagnostic("wsl.exe: enabling...")).toBe(true);
		expect(isWslClientDiagnostic("hello from the distro")).toBe(false);
	});
});
