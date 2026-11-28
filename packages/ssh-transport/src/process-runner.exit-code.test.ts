import { describe, expect, it } from "vitest";
import { isSshTransportFailureExitCode } from "./process-runner.js";

/**
 * 两类失败必须区分开：本机 ssh 连不上（传输故障）与远端命令自己失败。
 * 认错会把「连不上」报成「远端命令失败」，用户按错误方向排查。
 */
describe("ssh 传输故障退出码", () => {
	it("255 是 OpenSSH 的连接层失败", () => {
		expect(isSshTransportFailureExitCode(255)).toBe(true);
	});

	it("Windows 版 OpenSSH 以 -1 退出，Node 报成 4294967295", () => {
		expect(isSshTransportFailureExitCode(4294967295)).toBe(true);
		expect(isSshTransportFailureExitCode(-1)).toBe(true);
	});

	it("远端命令的退出码不算传输故障", () => {
		for (const code of [0, 1, 2, 127, 254]) expect(isSshTransportFailureExitCode(code)).toBe(false);
		expect(isSshTransportFailureExitCode(null)).toBe(false);
	});
});
