import { afterEach, describe, expect, it } from "vitest";
import { createSshAskpassChannel, type SshAskpassChannel } from "./askpass-server.js";

let channel: SshAskpassChannel | undefined;

afterEach(() => {
	channel?.close();
	channel = undefined;
});

/**
 * 回传通道的监听地址。
 *
 * POSIX 用 Unix domain socket 文件，Windows 用命名管道——`net.Server.listen` 传路径在
 * Windows 上会直接抛，而 askpass 端 `net.createConnection` 也需要一个它连得上的地址。
 */
describe("askpass 回传通道", () => {
	it("POSIX 监听一个 socket 文件", () => {
		channel = createSshAskpassChannel(async () => ({ ok: true }), "linux");
		expect(channel.socketPath.endsWith(".sock")).toBe(true);
		expect(channel.socketPath.startsWith("\\\\.\\pipe\\")).toBe(false);
	});

	it("Windows 监听一个命名管道", () => {
		channel = createSshAskpassChannel(async () => ({ ok: true }), "win32");
		// 路径形态的 Unix socket 在 Windows 上不存在；命名管道与 socket 文件同样是
		// 「只有本用户能连」的地址，语义对等。
		expect(channel.socketPath.startsWith("\\\\.\\pipe\\astravia-askpass-")).toBe(true);
	});

	it("两套地址都带独立的 token", () => {
		const first = createSshAskpassChannel(async () => ({ ok: true }), "win32");
		const second = createSshAskpassChannel(async () => ({ ok: true }), "win32");
		expect(first.token).not.toBe(second.token);
		expect(first.socketPath).not.toBe(second.socketPath);
		first.close();
		second.close();
	});
});
