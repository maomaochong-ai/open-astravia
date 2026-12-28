import { describe, expect, it, vi } from "vitest";
import { startLoopLagProbe, tagLoopPhase } from "./main-loop-lag-probe";

/**
 * 阻塞探针只在「主线程被同步工作按住」时报警。这几条边界决定它是否有用：
 * 正常抖动不能刷日志，真卡住时必须带上标签，而且一段阻塞只能记一条——
 * 曾经重复回调过一次，风暴期间等于把同步写盘量翻倍。
 */
describe("主线程阻塞探针", () => {
	it("醒来晚了超过阈值才报警，并带上最后一次标签", () => {
		vi.useFakeTimers();
		try {
			let clock = 0;
			const onLag = vi.fn();
			const probe = startLoopLagProbe({
				intervalMs: 100,
				lagThresholdMs: 300,
				now: () => clock,
				onLag,
			});

			probe.tag("viewer-history-read");
			// 正常醒来一次：时钟走 100 ms，没有阻塞。
			clock += 100;
			vi.advanceTimersByTime(100);
			expect(onLag).not.toHaveBeenCalled();

			// 这一次晚了 500 ms：应报警并带标签。
			clock += 600;
			vi.advanceTimersByTime(100);
			expect(onLag).toHaveBeenCalledTimes(1);
			expect(onLag).toHaveBeenCalledWith(500, "viewer-history-read");

			// 标签只消费一次：下一次阻塞不带标签。
			clock += 600;
			vi.advanceTimersByTime(100);
			expect(onLag).toHaveBeenCalledTimes(2);
			expect(onLag).toHaveBeenLastCalledWith(500, undefined);

			probe.stop();
		} finally {
			vi.useRealTimers();
		}
	});

	it("模块级打标也能给阻塞归因，且只消费一次", () => {
		vi.useFakeTimers();
		try {
			let clock = 0;
			const onLag = vi.fn();
			const probe = startLoopLagProbe({ intervalMs: 100, lagThresholdMs: 300, now: () => clock, onLag });

			// 不拿探针实例，直接打标：项目扫描、配置读写这些模块就是这么用的。
			tagLoopPhase("projects-scan");
			clock += 600;
			vi.advanceTimersByTime(100);
			expect(onLag).toHaveBeenCalledWith(500, "projects-scan");

			// 同样只消费一次。
			clock += 600;
			vi.advanceTimersByTime(100);
			expect(onLag).toHaveBeenLastCalledWith(500, undefined);

			probe.stop();
		} finally {
			vi.useRealTimers();
		}
	});

	// 同一段里既有显式标签又有模块级标签时，以显式为准（调用点最清楚自己是谁）。
	it("显式标签优先于模块级标签", () => {
		vi.useFakeTimers();
		try {
			let clock = 0;
			const onLag = vi.fn();
			const probe = startLoopLagProbe({ intervalMs: 100, lagThresholdMs: 300, now: () => clock, onLag });

			tagLoopPhase("projects-scan");
			probe.tag("session-get-full-history");
			clock += 600;
			vi.advanceTimersByTime(100);
			expect(onLag).toHaveBeenCalledWith(500, "session-get-full-history");

			probe.stop();
		} finally {
			vi.useRealTimers();
		}
	});

	/**
	 * 标签是「接下来这一段同步工作」的名字。异步任务也打标时（读文件、等 IPC），
	 * 标签可能在几秒后才被消费，那时已经不是它了——过期的标签必须作废，
	 * 否则日志会给出笃定但错误的归因。
	 */
	it("过期标签不会算到后来的阻塞上", () => {
		vi.useFakeTimers();
		try {
			let clock = 0;
			const onLag = vi.fn();
			const probe = startLoopLagProbe({
				intervalMs: 100,
				lagThresholdMs: 300,
				phaseTtlMs: 1_000,
				now: () => clock,
				onLag,
			});

			tagLoopPhase("viewer-open-tail-read");
			// 只推进挂钟时间，不推进定时器：标签就此过期。
			vi.setSystemTime(Date.now() + 5_000);
			clock += 600;
			vi.advanceTimersByTime(100);
			expect(onLag).toHaveBeenCalledWith(500, undefined);

			probe.stop();
		} finally {
			vi.useRealTimers();
		}
	});

	it("超过 TTL 的长阻塞仍然带着标签（阻塞时长本身不算标签过期）", () => {
		vi.useFakeTimers();
		try {
			let clock = 0;
			const onLag = vi.fn();
			const probe = startLoopLagProbe({
				intervalMs: 100,
				lagThresholdMs: 300,
				phaseTtlMs: 1_000,
				now: () => clock,
				onLag,
			});

			tagLoopPhase("session-get-full-history");
			// 一次 6 秒的同步阻塞：标签在阻塞开始前打的，年龄会超过 TTL，但它就是这次阻塞的名字。
			clock += 6_100;
			vi.advanceTimersByTime(100);
			expect(onLag).toHaveBeenCalledWith(6_000, "session-get-full-history");

			probe.stop();
		} finally {
			vi.useRealTimers();
		}
	});

	it("成片阻塞时回调一次风暴，冷却期内不重复回调", () => {
		vi.useFakeTimers();
		try {
			let clock = 0;
			const onLag = vi.fn();
			const onStorm = vi.fn();
			const probe = startLoopLagProbe({
				intervalMs: 100,
				lagThresholdMs: 300,
				stormWindowMs: 10_000,
				stormMinEvents: 3,
				stormCooldownMs: 60_000,
				now: () => clock,
				onLag,
				onStorm,
			});

			probe.tag("session-stream");
			for (let index = 0; index < 3; index += 1) {
				clock += 600;
				vi.advanceTimersByTime(100);
			}
			expect(onStorm).toHaveBeenCalledTimes(1);
			expect(onStorm).toHaveBeenCalledWith({ count: 3, totalMs: 1500, maxMs: 500, tag: undefined });

			// 冷却期内继续阻塞：仍然逐条上报，但不再抓采样。
			clock += 600;
			vi.advanceTimersByTime(100);
			expect(onLag).toHaveBeenCalledTimes(4);
			expect(onStorm).toHaveBeenCalledTimes(1);

			probe.stop();
		} finally {
			vi.useRealTimers();
		}
	});

	it("stop 之后不再报警", () => {
		vi.useFakeTimers();
		try {
			let clock = 0;
			const onLag = vi.fn();
			const probe = startLoopLagProbe({ intervalMs: 100, lagThresholdMs: 100, now: () => clock, onLag });
			probe.stop();
			clock += 5000;
			vi.advanceTimersByTime(500);
			expect(onLag).not.toHaveBeenCalled();
		} finally {
			vi.useRealTimers();
		}
	});
});
