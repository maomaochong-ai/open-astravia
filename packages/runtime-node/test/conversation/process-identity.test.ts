import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const asyncCalls: Array<{ file: string; args: readonly string[]; options?: Record<string, unknown> }> = [];
const syncCalls: Array<{ file: string; args: readonly string[] }> = [];
const asyncOutputs: string[] = [];
let syncOutput = "";

const clearCalls = (): void => {
	asyncCalls.length = 0;
	syncCalls.length = 0;
	asyncOutputs.length = 0;
	syncOutput = "";
};

vi.mock("node:child_process", async (importOriginal) => {
	const actual = await importOriginal<typeof import("node:child_process")>();
	return {
		...actual,
		execFile: (
			file: string,
			args: readonly string[],
			options: Record<string, unknown>,
			cb: (error: Error | null, stdout: string) => void,
		) => {
			asyncCalls.push({ file, args, options });
			cb(null, asyncOutputs.shift() ?? "");
		},
		execFileSync: (file: string, args: readonly string[]) => {
			syncCalls.push({ file, args });
			return syncOutput;
		},
	};
});

/**
 * 回归：win32 上曾经用 powershell 判断进程存活。
 *
 * 冷启动一次 powershell 实测 460–540 ms，而且是同步调用——会话恢复 reclaim 一个陈旧
 * `.owner.lock` 时主线程整段被按住，`session initialization trace` 的 ownership 阶段
 * 因此能到 2 s 以上，用户看到的是整个界面卡住。存活与否只值一次 `process.kill(pid, 0)`。
 */
describe("isLocalProcessAlive", () => {
	it("asks the OS instead of spawning a shell", async () => {
		const { isLocalProcessAlive } = await import("../../src/conversation/process-identity.js");
		expect(isLocalProcessAlive(process.pid)).toBe(true);
		expect(syncCalls).toEqual([]);
		expect(asyncCalls).toEqual([]);
	});

	it("reports a missing process without spawning a shell either", async () => {
		const { isLocalProcessAlive } = await import("../../src/conversation/process-identity.js");
		// 结论是明确的「没有这个进程」，同样不该为此起一个 powershell 等它回话。
		expect(isLocalProcessAlive(2_147_483_632)).toBe(false);
		expect(syncCalls).toEqual([]);
		expect(asyncCalls).toEqual([]);
	});

	it("rejects pids that cannot name a process", async () => {
		const { isLocalProcessAlive } = await import("../../src/conversation/process-identity.js");
		for (const pid of [0, -1, 1.5, Number.NaN]) {
			expect(isLocalProcessAlive(pid)).toBe(false);
		}
		expect(syncCalls).toEqual([]);
		expect(asyncCalls).toEqual([]);
	});
});

/**
 * 同一进程的启动时间是不变的，连续重试问的是同一个 pid。
 *
 * `.owner.lock` 指向另一个本地进程时，每次尝试获取都要先问一次启动时间；那次 powershell
 * 同步实测 460–540 ms，重试几次就把界面按住数秒。
 */
describe("readLocalProcessStartedAtMs", () => {
	it.runIf(process.platform === "win32")("asks powershell once per process, not once per attempt", async () => {
		clearCalls();
		syncOutput = "1700000000000";
		const { readLocalProcessStartedAtMs } = await import("../../src/conversation/process-identity.js");
		expect(readLocalProcessStartedAtMs(4_242)).toBe(1_700_000_000_000);
		expect(readLocalProcessStartedAtMs(4_242)).toBe(1_700_000_000_000);
		expect(syncCalls).toHaveLength(1);
	});
});

describe("inspectLocalProcessAsync on Windows", () => {
	const originalPlatform = Object.getOwnPropertyDescriptor(process, "platform");

	beforeEach(() => {
		clearCalls();
	});

	afterEach(() => {
		if (originalPlatform) Object.defineProperty(process, "platform", originalPlatform);
		clearCalls();
		vi.resetModules();
	});

	it("reports a dead pid without spawning powershell", async () => {
		Object.defineProperty(process, "platform", { value: "win32", configurable: true });

		const { inspectLocalProcessAsync } = await import("../../src/conversation/process-identity.js");
		expect(await inspectLocalProcessAsync(2_147_483_632)).toEqual({ alive: false });
		expect(syncCalls).toEqual([]);
		expect(asyncCalls).toEqual([]);
	});

	it("uses a single async powershell execFile call for a live process instead of execFileSync", async () => {
		Object.defineProperty(process, "platform", { value: "win32", configurable: true });
		asyncOutputs.push("1765800000000\r\n");

		const { inspectLocalProcessAsync } = await import("../../src/conversation/process-identity.js");
		const result = await inspectLocalProcessAsync(process.ppid);

		expect(result).toEqual({ alive: true, startedAtMs: 1765800000000 });
		expect(syncCalls).toEqual([]);
		expect(asyncCalls).toHaveLength(1);
		expect(asyncCalls[0]).toMatchObject({
			file: "powershell.exe",
			options: { encoding: "utf8", timeout: 5000, windowsHide: true },
		});
	});

	it("returns alive: false when powershell reports DEAD", async () => {
		Object.defineProperty(process, "platform", { value: "win32", configurable: true });
		asyncOutputs.push("DEAD\r\n");

		const { inspectLocalProcessAsync } = await import("../../src/conversation/process-identity.js");
		expect(await inspectLocalProcessAsync(process.ppid)).toEqual({ alive: false });
		expect(syncCalls).toEqual([]);
		expect(asyncCalls).toHaveLength(1);
	});
});
