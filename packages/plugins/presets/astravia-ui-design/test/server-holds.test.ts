/**
 * 引擎服务器的使用者登记：画布与后台会话的工具同时用一份设计时，谁先释放都不能把
 * 服务器从另一方脚下停掉；并发启动只起一个 vite。
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createServerHolds } from "../src/engine/server-holds";

const IDLE_MS = 60_000;

/**
 * 假引擎：真的记着哪几份设计的服务器在跑、各自启动过几次（每次 boot 都算）、停过几次，
 * 断言落在「服务器此刻是否还在跑」这类可观察的状态上。
 */
function fakeEngine() {
	const running = new Map<string, { port: number }>();
	const starts = new Map<string, number>();
	const stops = new Map<string, number>();
	let nextPort = 4000;
	return {
		isRunning: (dir: string) => running.has(dir),
		runningDirs: () => [...running.keys()],
		startsOf: (dir: string) => starts.get(dir) ?? 0,
		stopsOf: (dir: string) => stops.get(dir) ?? 0,
		boot:
			(dir: string) =>
			async (): Promise<{ port: number }> => {
				starts.set(dir, (starts.get(dir) ?? 0) + 1);
				const server = { port: ++nextPort };
				running.set(dir, server);
				return server;
			},
		failingBoot: (message: string) => async (): Promise<{ port: number }> => {
			throw new Error(message);
		},
		shutDown: async (dir: string) => {
			if (!running.delete(dir)) return;
			stops.set(dir, (stops.get(dir) ?? 0) + 1);
		},
	};
}

function harness() {
	const timers: { callback: () => void; ms: number; cleared: boolean }[] = [];
	const engine = fakeEngine();
	const holds = createServerHolds<{ port: number }>({
		shutDown: engine.shutDown,
		idleMs: IDLE_MS,
		setTimer: (callback, ms) => {
			const timer = { callback, ms, cleared: false };
			timers.push(timer);
			return timer;
		},
		clearTimer: (handle) => {
			(handle as { cleared: boolean }).cleared = true;
		},
	});
	const fireIdle = () => {
		for (const timer of timers.filter((entry) => !entry.cleared)) {
			timer.cleared = true;
			timer.callback();
		}
	};
	return { holds, engine, boot: engine.boot("/a.astd"), timers, fireIdle };
}

describe("引擎服务器登记", () => {
	let h: ReturnType<typeof harness>;
	beforeEach(() => {
		h = harness();
	});

	it("画布释放时没有别的使用者就立刻停", async () => {
		await h.holds.holdForCanvas("/a.astd", h.boot);
		expect(h.engine.isRunning("/a.astd")).toBe(true);
		await h.holds.releaseCanvas("/a.astd");
		expect(h.engine.isRunning("/a.astd")).toBe(false);
		expect(h.engine.stopsOf("/a.astd")).toBe(1);
	});

	it("后台工具还在用时，画布关掉也不停；工具用完闲置一段再停", async () => {
		await h.holds.holdForCanvas("/a.astd", h.boot);
		const lease = await h.holds.lease("/a.astd", h.boot);
		await h.holds.releaseCanvas("/a.astd");
		expect(h.engine.isRunning("/a.astd")).toBe(true);

		lease.release();
		expect(h.engine.isRunning("/a.astd")).toBe(true);
		expect(h.timers.at(-1)?.ms).toBe(IDLE_MS);
		h.fireIdle();
		await Promise.resolve();
		expect(h.engine.isRunning("/a.astd")).toBe(false);
		expect(h.engine.stopsOf("/a.astd")).toBe(1);
	});

	it("画布还开着时，工具用完不会排停", async () => {
		await h.holds.holdForCanvas("/a.astd", h.boot);
		(await h.holds.lease("/a.astd", h.boot)).release();
		h.fireIdle();
		await Promise.resolve();
		expect(h.engine.isRunning("/a.astd")).toBe(true);
		expect(h.engine.stopsOf("/a.astd")).toBe(0);
	});

	it("闲置期间画布或工具又用上，排好的停止取消", async () => {
		(await h.holds.lease("/a.astd", h.boot)).release();
		await h.holds.holdForCanvas("/a.astd", h.boot);
		h.fireIdle();
		await Promise.resolve();
		expect(h.engine.isRunning("/a.astd")).toBe(true);
		expect(h.engine.stopsOf("/a.astd")).toBe(0);
	});

	it("连着几次工具调用共用一台服务器，只在最后一次释放后排停", async () => {
		const first = await h.holds.lease("/a.astd", h.boot);
		const second = await h.holds.lease("/a.astd", h.boot);
		first.release();
		first.release(); // 重复释放不该多扣一次
		h.fireIdle();
		await Promise.resolve();
		expect(h.engine.isRunning("/a.astd")).toBe(true);
		expect(h.engine.stopsOf("/a.astd")).toBe(0);
		second.release();
		h.fireIdle();
		await Promise.resolve();
		expect(h.engine.isRunning("/a.astd")).toBe(false);
		expect(h.engine.stopsOf("/a.astd")).toBe(1);
	});

	it("同一份设计的并发启动只起一次，各自拿到同一个端口", async () => {
		const [canvas, lease] = await Promise.all([
			h.holds.holdForCanvas("/a.astd", h.boot),
			h.holds.lease("/a.astd", h.boot),
		]);
		expect(h.engine.startsOf("/a.astd")).toBe(1);
		expect(lease.server.port).toBe(canvas.port);
	});

	it("启动失败时租用不残留，之后还能重新启动", async () => {
		await expect(h.holds.lease("/a.astd", h.engine.failingBoot("vite exited"))).rejects.toThrow("vite exited");
		expect(h.engine.isRunning("/a.astd")).toBe(false);
		await h.holds.holdForCanvas("/a.astd", h.boot);
		expect(h.engine.startsOf("/a.astd")).toBe(1);
		expect(h.engine.isRunning("/a.astd")).toBe(true);
		// 失败那次的租用若还挂着，画布一走服务器就停不掉。
		await h.holds.releaseCanvas("/a.astd");
		expect(h.engine.isRunning("/a.astd")).toBe(false);
		expect(h.engine.stopsOf("/a.astd")).toBe(1);
	});

	it("不同设计互不影响", async () => {
		await h.holds.holdForCanvas("/a.astd", h.boot);
		(await h.holds.lease("/b.astd", h.engine.boot("/b.astd"))).release();
		h.fireIdle();
		await Promise.resolve();
		expect(h.engine.stopsOf("/b.astd")).toBe(1);
		expect(h.engine.stopsOf("/a.astd")).toBe(0);
		expect(h.engine.runningDirs()).toEqual(["/a.astd"]);
	});
});
