import { beforeEach, describe, expect, it, vi } from "vitest";

import {
	executeBeforeQuit,
	isQuitCleanupStarted,
	resetQuitCleanupForTest,
	runQuitCleanup,
	setQuitCleanup,
} from "./quit-cleanup";

describe("quit cleanup", () => {
	beforeEach(() => {
		resetQuitCleanupForTest();
	});

	it("runs the registered cleanup once even under concurrent callers", async () => {
		const cleanup = vi.fn(async () => {});
		setQuitCleanup(cleanup);

		await Promise.all([runQuitCleanup(), runQuitCleanup()]);
		await runQuitCleanup();

		expect(cleanup).toHaveBeenCalledOnce();
	});

	// before-quit 靠这个标记决定是否直通：更新安装路径已经自行清理过，
	// 此时 before-quit 再 preventDefault + app.exit(0) 会抢在 Squirrel.Mac
	// 拉起 ShipIt 之前打死进程，表现为「退出了但版本没变」。
	it("reports started as soon as cleanup begins, not only after it finishes", async () => {
		let release = () => {};
		setQuitCleanup(
			() =>
				new Promise<void>((resolve) => {
					release = resolve;
				}),
		);
		expect(isQuitCleanupStarted()).toBe(false);

		const pending = runQuitCleanup();
		expect(isQuitCleanupStarted()).toBe(true);

		release();
		await pending;
		expect(isQuitCleanupStarted()).toBe(true);
	});

	it("is a no-op when nothing registered a cleanup", async () => {
		await expect(runQuitCleanup()).resolves.toBeUndefined();
		expect(isQuitCleanupStarted()).toBe(true);
	});

	it("在异步清理开始前立即隐藏所有窗口，避免托盘消失后窗口滞留屏幕上（#158）", async () => {
		const events: string[] = [];
		let finishCleanup = () => {};
		setQuitCleanup(
			() =>
				new Promise<void>((resolve) => {
					events.push("cleanup-started");
					finishCleanup = () => {
						events.push("cleanup-finished");
						resolve();
					};
				}),
		);

		const exitCodes: number[] = [];
		let prevented = false;
		const pending = executeBeforeQuit({
			preventDefault: () => {
				prevented = true;
				events.push("prevent-default");
			},
			markQuitting: () => events.push("mark-quitting"),
			hideWindows: () => events.push("hide-windows"),
			exit: (code) => {
				exitCodes.push(code);
				events.push(`exit:${code}`);
			},
		});

		expect(prevented).toBe(true);
		// 窗口必须在异步清理结束前就已隐藏。
		expect(events).toEqual(["mark-quitting", "prevent-default", "hide-windows", "cleanup-started"]);
		expect(exitCodes).toEqual([]);

		finishCleanup();
		await pending;
		expect(events).toEqual([
			"mark-quitting",
			"prevent-default",
			"hide-windows",
			"cleanup-started",
			"cleanup-finished",
			"exit:0",
		]);
	});

	it("退出清理卡死时在超时上限后强制退出，不会无限停留（#158）", async () => {
		vi.useFakeTimers();
		try {
			setQuitCleanup(() => new Promise<void>(() => {}));
			let timedOut = false;
			const exitCodes: number[] = [];

			const pending = executeBeforeQuit({
				preventDefault: () => {},
				markQuitting: () => {},
				hideWindows: () => {},
				exit: (code) => exitCodes.push(code),
				timeoutMs: 2_000,
				onTimeout: () => {
					timedOut = true;
				},
			});

			await vi.advanceTimersByTimeAsync(1_999);
			expect(timedOut).toBe(false);
			expect(exitCodes).toEqual([]);

			await vi.advanceTimersByTimeAsync(1);
			await pending;
			expect(timedOut).toBe(true);
			expect(exitCodes).toEqual([0]);
		} finally {
			vi.useRealTimers();
		}
	});

	it("清理已由更新安装路径启动时直通，不拦截也不硬退出", async () => {
		setQuitCleanup(async () => {});
		await runQuitCleanup();

		let prevented = false;
		let hidden = false;
		let exited = false;
		await executeBeforeQuit({
			preventDefault: () => {
				prevented = true;
			},
			markQuitting: () => {},
			hideWindows: () => {
				hidden = true;
			},
			exit: () => {
				exited = true;
			},
		});

		expect(prevented).toBe(false);
		expect(hidden).toBe(false);
		expect(exited).toBe(false);
	});
});
