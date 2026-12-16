import { describe, expect, it } from "vitest";
import { findExecutableOnPath } from "../../src/coding/host/node-shell.js";

/**
 * 回归：`where` / `which` 是同步 spawn，实测一次 180–280 ms。
 *
 * 工具环境每次建 shell 都要解析一次可执行文件位置，会话恢复时连开几个就把主线程按住
 * 一秒以上（主线程采样里 `defaultFindExecutable` 占过一个 3 秒窗口的 40%）。答案不会在
 * 同一进程里变来变去，问一次就够。
 */
describe("findExecutableOnPath", () => {
	it("looks up each command only once", () => {
		let lookups = 0;
		const options = {
			platform: "win32" as const,
			now: () => 1_000,
			runLookup: () => {
				lookups += 1;
				return process.execPath;
			},
			fileExists: () => true,
		};
		expect(findExecutableOnPath("pwsh.exe", options)).toBe(process.execPath);
		expect(findExecutableOnPath("pwsh.exe", options)).toBe(process.execPath);
		expect(lookups).toBe(1);
	});

	it("caches the miss as well", () => {
		let lookups = 0;
		const options = {
			platform: "win32" as const,
			now: () => 2_000,
			runLookup: () => {
				lookups += 1;
				return undefined;
			},
			fileExists: () => true,
		};
		expect(findExecutableOnPath("missing-shell.exe", options)).toBeUndefined();
		expect(findExecutableOnPath("missing-shell.exe", options)).toBeUndefined();
		expect(lookups).toBe(1);
	});

	it("looks up again once the cache goes stale", () => {
		let lookups = 0;
		const at = 3_000;
		const options = {
			platform: "linux" as const,
			now: () => at,
			runLookup: () => {
				lookups += 1;
				return process.execPath;
			},
			fileExists: () => true,
		};
		expect(findExecutableOnPath("stale-shell", options)).toBe(process.execPath);
		// 用户一分钟内现装了 shell 也要能被发现，所以结果是会过期的。
		const later = { ...options, now: () => at + 61_000 };
		expect(findExecutableOnPath("stale-shell", later)).toBe(process.execPath);
		expect(lookups).toBe(2);
	});
});
