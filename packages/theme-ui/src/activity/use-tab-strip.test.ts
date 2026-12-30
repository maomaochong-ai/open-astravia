import { describe, expect, it } from "vitest";
import { tabDropIndex, tabShift } from "./use-tab-strip";

// 窄、宽、窄三张：0–40、48–228、236–276。
const SLOTS = [
	{ left: 0, width: 40 },
	{ left: 48, width: 180 },
	{ left: 236, width: 40 },
];

describe("where a dragged tab lands", () => {
	it("moves past a neighbour once its leading edge crosses the neighbour's middle, in both directions", () => {
		expect(tabDropIndex(SLOTS, 0, 97)).toBe(0);
		expect(tabDropIndex(SLOTS, 0, 99)).toBe(1);
		expect(tabDropIndex(SLOTS, 0, 236)).toBe(2);
		expect(tabDropIndex(SLOTS, 2, -97)).toBe(2);
		expect(tabDropIndex(SLOTS, 2, -99)).toBe(1);
		expect(tabDropIndex(SLOTS, 2, -236)).toBe(0);
	});

	it("shifts only the tabs between the old and the new place", () => {
		const right = { key: "a", from: 0, to: 1, shift: 48 };
		expect([0, 1, 2].map((index) => tabShift(right, index))).toEqual([0, -48, 0]);
		const left = { key: "c", from: 2, to: 0, shift: 48 };
		expect([0, 1, 2].map((index) => tabShift(left, index))).toEqual([48, 48, 0]);
	});
});
