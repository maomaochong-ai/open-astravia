import { describe, expect, it } from "vitest";
import { appendLevel, levelsForDisplay, VOICE_LEVEL_BARS } from "../src/voice-levels";

describe("voice level bars", () => {
	it("keeps the last five clamped samples", () => {
		let levels: number[] = [];
		for (const value of [10, 120, -5, Number.NaN, 60, 70]) {
			levels = appendLevel(levels, value);
		}
		expect(levels).toEqual([120, 0, 0, 60, 70].map((value) => Math.max(0, Math.min(100, value))));
		expect(levels).toHaveLength(VOICE_LEVEL_BARS);
		expect(appendLevel([], 30)).toEqual([30]);
	});

	it("pads display bars and applies a minimum visible height", () => {
		expect(levelsForDisplay([])).toEqual([]);
		expect(levelsForDisplay([0, 4])).toEqual([12, 12, 12, 12, 12]);
		expect(levelsForDisplay([50, 80, 20, 10, 90, 100])).toEqual([80, 20, 12, 90, 100]);
	});
});
