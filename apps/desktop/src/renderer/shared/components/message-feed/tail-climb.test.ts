import { describe, expect, it } from "vitest";
import { createTailClimb } from "./tail-climb";

const LINE = 28;

/** 每隔 `lineMs` 多一行，返回热身之后每帧的速度（px/s）与落后量。 */
function follow(lineMs: number, frameMs: number) {
	const climb = createTailClimb(0);
	const speeds: number[] = [];
	const lags: number[] = [];
	let previous = 0;
	for (let now = frameMs; now < 12_000; now += frameMs) {
		const target = Math.floor(now / lineMs) * LINE;
		climb.step(now, target);
		if (now > 5000) {
			speeds.push(((climb.position() - previous) / frameMs) * 1000);
			lags.push(target - climb.position());
		}
		previous = climb.position();
	}
	return { speeds, lags };
}

describe("createTailClimb", () => {
	it.each([
		["一般模型", 600, 1000 / 60],
		["快速模型", 200, 1000 / 60],
		["120Hz 屏", 600, 1000 / 120],
	])("%s：内容按行到达，视口持续上升，不走走停停", (_name, lineMs, frameMs) => {
		const { speeds, lags } = follow(lineMs, frameMs);
		const average = (LINE / lineMs) * 1000;
		expect(Math.min(...speeds)).toBeGreaterThan(average * 0.5);
		expect(Math.max(...speeds)).toBeLessThan(average * 1.6);
		expect(Math.max(...lags)).toBeLessThan(LINE * 1.75);
		expect(Math.min(...lags)).toBeGreaterThanOrEqual(0);
	});

	it("内容停止后停在底部，不越过", () => {
		const climb = createTailClimb(0);
		let settledAt = 0;
		for (let now = 16; now < 3000 && settledAt === 0; now += 16) {
			if (climb.step(now, 300)) settledAt = now;
			expect(climb.position()).toBeLessThanOrEqual(300);
		}
		expect(climb.position()).toBe(300);
		expect(settledAt).toBeLessThan(2000);
	});

	/** 从 `start` 起 200ms 内撑开一行，返回露出九成所用的毫秒数。 */
	function timeToReveal(climb: ReturnType<typeof createTailClimb>, base: number, start: number, ending = false) {
		for (let now = start; now < start + 5000; now += 16) {
			climb.step(now, base + LINE * Math.min(1, (now - start) / 200), ending);
			if (climb.position() >= base + LINE * 0.9) return now - start;
		}
		return Number.POSITIVE_INFINITY;
	}

	it("只多出一行时利落到位，不按长回复那样慢慢升", () => {
		const climb = createTailClimb(500);
		climb.step(0, 500);
		expect(timeToReveal(climb, 500, 16)).toBeLessThan(400);
		// 隔了一阵又多一行，仍然利落。
		expect(timeToReveal(climb, 500 + LINE, 6000)).toBeLessThan(400);
	});

	it("回复结束时，即使之前一直在出字也尽快收尾", () => {
		const climb = createTailClimb(0);
		let target = 0;
		for (let now = 16; now < 6000; now += 16) {
			target = Math.floor(now / 600) * LINE;
			climb.step(now, target);
		}
		expect(timeToReveal(climb, target, 6000, true)).toBeLessThan(400);
	});

	it("内容变短时立即对齐新的底部", () => {
		const climb = createTailClimb(500);
		expect(climb.step(16, 400)).toBe(true);
		expect(climb.position()).toBe(400);
	});
});
