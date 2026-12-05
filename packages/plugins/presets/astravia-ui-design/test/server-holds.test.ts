/**
 * 引擎服务器的使用者登记：画布与后台会话的工具同时用一份设计时，谁先释放都不能把
 * 服务器从另一方脚下停掉；并发启动只起一个 vite。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createServerHolds } from "../src/engine/server-holds";

const IDLE_MS = 60_000;

function harness() {
	const timers: { callback: () => void; ms: number; cleared: boolean }[] = [];
	const shutDown = vi.fn(async (_dir: string) => undefined);
	let boots = 0;
	const boot = vi.fn(async () => ({ port: 4000 + ++boots }));
	const holds = createServerHolds<{ port: number }>({
		shutDown,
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
	return { holds, shutDown, boot, timers, fireIdle };
}

describe("引擎服务器登记", () => {
	let h: ReturnType<typeof harness>;
	beforeEach(() => {
		h = harness();
	});

	it("画布释放时没有别的使用者就立刻停", async () => {
		await h.holds.holdForCanvas("/a.astravia-design", h.boot);
		await h.holds.releaseCanvas("/a.astravia-design");
		expect(h.shutDown).toHaveBeenCalledWith("/a.astravia-design");
	});

	it("后台工具还在用时，画布关掉也不停；工具用完闲置一段再停", async () => {
		await h.holds.holdForCanvas("/a.astravia-design", h.boot);
		const lease = await h.holds.lease("/a.astravia-design", h.boot);
		await h.holds.releaseCanvas("/a.astravia-design");
		expect(h.shutDown).not.toHaveBeenCalled();

		lease.release();
		expect(h.shutDown).not.toHaveBeenCalled();
		expect(h.timers.at(-1)?.ms).toBe(IDLE_MS);
		h.fireIdle();
		expect(h.shutDown).toHaveBeenCalledWith("/a.astravia-design");
	});

	it("画布还开着时，工具用完不会排停", async () => {
		await h.holds.holdForCanvas("/a.astravia-design", h.boot);
		(await h.holds.lease("/a.astravia-design", h.boot)).release();
		h.fireIdle();
		expect(h.shutDown).not.toHaveBeenCalled();
	});

	it("闲置期间画布或工具又用上，排好的停止取消", async () => {
		(await h.holds.lease("/a.astravia-design", h.boot)).release();
		await h.holds.holdForCanvas("/a.astravia-design", h.boot);
		h.fireIdle();
		expect(h.shutDown).not.toHaveBeenCalled();
	});

	it("连着几次工具调用共用一台服务器，只在最后一次释放后排停", async () => {
		const first = await h.holds.lease("/a.astravia-design", h.boot);
		const second = await h.holds.lease("/a.astravia-design", h.boot);
		first.release();
		first.release(); // 重复释放不该多扣一次
		h.fireIdle();
		expect(h.shutDown).not.toHaveBeenCalled();
		second.release();
		h.fireIdle();
		expect(h.shutDown).toHaveBeenCalledTimes(1);
	});

	it("同一份设计的并发启动只起一次，各自拿到同一个端口", async () => {
		const [canvas, lease] = await Promise.all([
			h.holds.holdForCanvas("/a.astravia-design", h.boot),
			h.holds.lease("/a.astravia-design", h.boot),
		]);
		expect(h.boot).toHaveBeenCalledTimes(1);
		expect(lease.server.port).toBe(canvas.port);
	});

	it("启动失败时租用不残留，之后还能重新启动", async () => {
		const failing = vi.fn(async () => {
			throw new Error("vite exited");
		});
		await expect(h.holds.lease("/a.astravia-design", failing)).rejects.toThrow("vite exited");
		await h.holds.holdForCanvas("/a.astravia-design", h.boot);
		expect(h.boot).toHaveBeenCalledTimes(1);
		await h.holds.releaseCanvas("/a.astravia-design");
		expect(h.shutDown).toHaveBeenCalledWith("/a.astravia-design");
	});

	it("不同设计互不影响", async () => {
		await h.holds.holdForCanvas("/a.astravia-design", h.boot);
		(await h.holds.lease("/b.astravia-design", h.boot)).release();
		h.fireIdle();
		expect(h.shutDown).toHaveBeenCalledWith("/b.astravia-design");
		expect(h.shutDown).not.toHaveBeenCalledWith("/a.astravia-design");
	});
});
