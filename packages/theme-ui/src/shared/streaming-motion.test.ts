import { afterEach, describe, expect, it, vi } from "vitest";
import {
	createFrameMonitor,
	getStreamingMotion,
	setStreamingMotionOverride,
	watchStreamingFrames,
} from "./streaming-motion";

function feed(gaps: readonly number[], times: number): boolean {
	const monitor = createFrameMonitor();
	for (let round = 0; round < times; round++) for (const gap of gaps) if (monitor.push(gap)) return true;
	return false;
}

describe("createFrameMonitor", () => {
	it("stays quiet at 60Hz, on 30Hz displays, and through isolated hitches", () => {
		expect(feed([16.7], 2000)).toBe(false);
		expect(feed([33.4], 1000)).toBe(false);
		expect(feed([...Array<number>(200).fill(16.7), 170], 10)).toBe(false);
	});

	it("reports sustained jank", () => {
		expect(feed([16.7, 80], 100)).toBe(true);
	});

	it("does not take a suspended window for jank", () => {
		expect(feed([5000], 50)).toBe(false);
	});
});

describe("streaming motion choice", () => {
	afterEach(() => {
		setStreamingMotionOverride(null);
		vi.unstubAllGlobals();
		vi.useRealTimers();
	});

	/** 手动推进的 rAF：每次以固定间隔出一帧。 */
	function stubFrames(): (gapMs: number, count: number) => void {
		let queued: FrameRequestCallback | null = null;
		let now = 1000;
		vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
			queued = callback;
			return 1;
		});
		vi.stubGlobal("cancelAnimationFrame", () => {
			queued = null;
		});
		return (gapMs, count) => {
			for (let index = 0; index < count; index++) {
				const callback = queued;
				queued = null;
				now += gapMs;
				callback?.(now);
			}
		};
	}

	it("falls back to classic while frames keep dropping and retries smooth later", () => {
		vi.useFakeTimers();
		const advance = stubFrames();
		const stop = watchStreamingFrames();
		advance(80, 60);
		expect(getStreamingMotion()).toBe("classic");
		stop();

		vi.advanceTimersByTime(6 * 60 * 1000);
		const stopAgain = watchStreamingFrames();
		expect(getStreamingMotion()).toBe("smooth");
		stopAgain();
	});

	it("keeps a pinned A/B variant regardless of dropped frames", () => {
		const advance = stubFrames();
		setStreamingMotionOverride("smooth");
		const stop = watchStreamingFrames();
		advance(80, 100);
		expect(getStreamingMotion()).toBe("smooth");
		stop();
		setStreamingMotionOverride("classic");
		expect(getStreamingMotion()).toBe("classic");
	});
});
