import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ACTION_RPC_ENDPOINT_FILE_ENV } from "@astravia/action-rpc";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseActionCommand, runActionCommand } from "../src/action-command.js";

async function closedLoopbackPort(): Promise<number> {
	const server = createServer();
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const address = server.address();
	await new Promise<void>((resolve) => server.close(() => resolve()));
	if (!address || typeof address === "string") throw new Error("expected a TCP address");
	return address.port;
}

async function exitCodeOf(args: string[]): Promise<number> {
	const command = parseActionCommand(["action", ...args]);
	if (!command) throw new Error("expected an action command");
	return runActionCommand(command);
}

/**
 * 退出码是对脚本的合同：「没开 GUI」与「动作本身报错」必须可区分，且命令行与桌面端一致。
 * 本地此前把「动作服务连不上」也算成 4，脚本会把「去打开应用」误判成动作失败。
 */
describe("astravia action exit codes", () => {
	let directory: string;

	beforeEach(async () => {
		directory = await mkdtemp(join(tmpdir(), "astravia-action-cli-"));
		vi.stubEnv(ACTION_RPC_ENDPOINT_FILE_ENV, join(directory, "action-server.json"));
	});

	afterEach(async () => {
		vi.unstubAllEnvs();
		await rm(directory, { recursive: true, force: true });
	});

	it("exits 2 for invalid arguments", async () => {
		await expect(exitCodeOf(["search", "--help"])).resolves.toBe(2);
	});

	it("exits 3 when no running action server is advertised", async () => {
		await expect(exitCodeOf(["search", "x"])).resolves.toBe(3);
	});

	it("exits 3 when the advertised action server is unreachable", async () => {
		const port = await closedLoopbackPort();
		await writeFile(
			join(directory, "action-server.json"),
			JSON.stringify({ transport: "http", url: `http://127.0.0.1:${port}`, token: "token" }),
			"utf8",
		);

		await expect(exitCodeOf(["search", "x"])).resolves.toBe(3);
	});
});
