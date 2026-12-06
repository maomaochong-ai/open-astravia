import { describe, expect, it, vi } from "vitest";
import { createLoopLagReporter } from "./main-loop-lag-reporter";

/**
 * 聚合器存在的理由是可读性：逐条记阻塞时，主日志六成是同一句话。
 * 但它不能丢信息——次数、最长一次、累计时长与阶段分布都要留在窗口汇总里。
 */
describe("主线程阻塞日志聚合", () => {
	it("把窗口内的阻塞聚合成一条，保留最长时长与阶段分布", () => {
		vi.useFakeTimers();
		try {
			const onWindow = vi.fn();
			const reporter = createLoopLagReporter({ windowMs: 10_000, onWindow });

			reporter.record(500, "session-get-full-history");
			reporter.record(1_900, undefined);
			reporter.record(320, "session-get-full-history");
			expect(onWindow).not.toHaveBeenCalled();

			vi.advanceTimersByTime(10_000);
			expect(onWindow).toHaveBeenCalledTimes(1);
			expect(onWindow).toHaveBeenCalledWith({
				count: 3,
				maxMs: 1_900,
				totalMs: 2_720,
				phases: { "session-get-full-history": 2, unlabeled: 1 },
			});

			// 窗口吐出后重新计数：安静下来不会再有输出。
			vi.advanceTimersByTime(30_000);
			expect(onWindow).toHaveBeenCalledTimes(1);
			reporter.dispose();
		} finally {
			vi.useRealTimers();
		}
	});

	it("退出前 flush 不丢掉最后一段阻塞", () => {
		const onWindow = vi.fn();
		const reporter = createLoopLagReporter({ windowMs: 10_000, onWindow });
		reporter.record(800, undefined);
		reporter.dispose();
		expect(onWindow).toHaveBeenCalledWith({ count: 1, maxMs: 800, totalMs: 800, phases: { unlabeled: 1 } });
	});

	it("没有阻塞时不产生空窗口", () => {
		const onWindow = vi.fn();
		const reporter = createLoopLagReporter({ windowMs: 10_000, onWindow });
		reporter.dispose();
		expect(onWindow).not.toHaveBeenCalled();
	});
});
