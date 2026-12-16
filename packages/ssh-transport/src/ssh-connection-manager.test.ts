import { describe, expect, it } from "vitest";
import type { SshProcessResult, SshProcessRunner } from "./process-runner.js";
import { SshConnectionManager } from "./ssh-connection-manager.js";
import type { SshConnectionStatus, SshHost } from "./ssh-host.js";

const host: SshHost = { id: "host-1", label: "测试机", target: "dev@example", source: "manual" };

function ok(stdout: string): SshProcessResult {
	return { exitCode: 0, stdout: new TextEncoder().encode(stdout), stderr: "", aborted: false };
}

describe("SshConnectionManager 自动更新连接状态（#157）", () => {
	it("未点测试连接时，直接通过连接执行远端操作成功后自动置为 connected", async () => {
		const transitions: Array<{ hostId: string; status: SshConnectionStatus }> = [];
		const runner: SshProcessRunner = {
			run: async (invocation) => {
				const raw = String(invocation.argv.at(-1));
				if (raw.includes("uname -s")) return ok("Linux\nx86_64\n");
				return ok("regular file\t12\t1700000001\t./README.md\n");
			},
		};
		const manager = new SshConnectionManager({
			runner,
			resolveHost: (id) => (id === host.id ? host : undefined),
			onStatusChanged: (hostId, status) => transitions.push({ hostId, status }),
		});

		expect(manager.getStatus(host.id)).toBe("disconnected");

		await (await manager.connection(host.id)).listDirectory("/srv/app");

		expect(manager.getStatus(host.id)).toBe("connected");
		expect(transitions.at(-1)).toEqual({ hostId: host.id, status: "connected" });
	});

	it("远端连接遇到传输失败时自动置为 unverifiable", async () => {
		const transitions: Array<{ hostId: string; status: SshConnectionStatus }> = [];
		const runner: SshProcessRunner = {
			run: async () => ({
				exitCode: 255,
				stdout: new Uint8Array(),
				stderr: "Connection timed out\n",
				aborted: false,
			}),
		};
		const manager = new SshConnectionManager({
			runner,
			resolveHost: (id) => (id === host.id ? host : undefined),
			onStatusChanged: (hostId, status) => transitions.push({ hostId, status }),
		});

		await expect((await manager.connection(host.id)).listDirectory("/srv/app")).rejects.toThrow(/Cannot reach/);
		expect(manager.getStatus(host.id)).toBe("unverifiable");
		expect(transitions).toEqual([{ hostId: host.id, status: "unverifiable" }]);
	});

	it("disposeAll 销毁所有已建连接并重置状态（#158）", async () => {
		let aborted = false;
		const runner: SshProcessRunner = {
			run: (invocation) =>
				new Promise<SshProcessResult>((resolve) => {
					invocation.signal?.addEventListener(
						"abort",
						() => {
							aborted = true;
							resolve({ exitCode: null, stdout: new Uint8Array(), stderr: "", aborted: true });
						},
						{ once: true },
					);
				}),
		};
		const manager = new SshConnectionManager({
			runner,
			resolveHost: (id) => (id === host.id ? host : undefined),
		});

		const pending = (await manager.connection(host.id)).probePlatform();
		await new Promise((resolve) => setTimeout(resolve, 10));
		manager.disposeAll();

		await expect(pending).rejects.toThrow(/cancelled/i);
		expect(aborted).toBe(true);
		expect(manager.getStatus(host.id)).toBe("disconnected");
	});
});
