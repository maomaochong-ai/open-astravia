import { execFileSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import { isLocalProcessAlive, readLocalProcessStartedAtMs } from "../../src/conversation/process-identity.js";

vi.mock("node:child_process", () => ({ execFileSync: vi.fn(() => "") }));

/**
 * 回归：win32 上曾经用 powershell 判断进程存活。
 *
 * 冷启动一次 powershell 实测 460–540 ms，而且是同步调用——会话恢复 reclaim 一个陈旧
 * `.owner.lock` 时主线程整段被按住，`session initialization trace` 的 ownership 阶段
 * 因此能到 2 s 以上，用户看到的是整个界面卡住。存活与否只值一次 `process.kill(pid, 0)`。
 */
describe("isLocalProcessAlive", () => {
	it("asks the OS instead of spawning a shell", () => {
		expect(isLocalProcessAlive(process.pid)).toBe(true);
		expect(execFileSync).not.toHaveBeenCalled();
	});

	it("reports a missing process without spawning a shell either", () => {
		// 结论是明确的「没有这个进程」，同样不该为此起一个 powershell 等它回话。
		expect(isLocalProcessAlive(2_147_483_632)).toBe(false);
		expect(execFileSync).not.toHaveBeenCalled();
	});

	it("rejects pids that cannot name a process", () => {
		for (const pid of [0, -1, 1.5, Number.NaN]) {
			expect(isLocalProcessAlive(pid)).toBe(false);
		}
		expect(execFileSync).not.toHaveBeenCalled();
	});
});

/**
 * 同一进程的启动时间是不变的，连续重试问的是同一个 pid。
 *
 * `.owner.lock` 指向另一个本地进程时，每次尝试获取都要先问一次启动时间；那次 powershell
 * 同步实测 460–540 ms，重试几次就把界面按住数秒。
 */
describe("readLocalProcessStartedAtMs", () => {
	it.runIf(process.platform === "win32")("asks powershell once per process, not once per attempt", () => {
		vi.clearAllMocks();
		vi.mocked(execFileSync).mockReturnValue("1700000000000");
		expect(readLocalProcessStartedAtMs(4_242)).toBe(1_700_000_000_000);
		expect(readLocalProcessStartedAtMs(4_242)).toBe(1_700_000_000_000);
		expect(execFileSync).toHaveBeenCalledTimes(1);
	});
});
