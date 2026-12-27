import { describe, expect, it } from "vitest";
import { hexAdjacent, hexDistance, hiveCell, hiveRingOf } from "./hive-geometry";

describe("hive layout", () => {
	it("fills the first ring, then the second, in the prototype's order", () => {
		expect(Array.from({ length: 6 }, (_, i) => hiveCell(i))).toEqual([
			{ q: 1, r: -1 },
			{ q: 1, r: 0 },
			{ q: 0, r: 1 },
			{ q: -1, r: 1 },
			{ q: -1, r: 0 },
			{ q: 0, r: -1 },
		]);
		expect(hiveCell(6)).toEqual({ q: 2, r: -2 });
		expect(hiveCell(17)).toEqual({ q: 1, r: -2 });
		expect(hiveRingOf(5)).toBe(1);
		expect(hiveRingOf(6)).toBe(2);
		expect(hiveRingOf(17)).toBe(2);
		expect(hiveRingOf(18)).toBe(3);
	});

	it("gives sixteen workers sixteen different cells, none of them the coordinator's", () => {
		const cells = Array.from({ length: 16 }, (_, i) => hiveCell(i));
		expect(new Set(cells.map(({ q, r }) => `${q},${r}`)).size).toBe(16);
		for (const cell of cells) expect(hexDistance(cell, { q: 0, r: 0 })).toBeGreaterThan(0);
	});

	it("treats only touching cells as adjacent", () => {
		const centre = { q: 0, r: 0 };
		expect(hexAdjacent(centre, hiveCell(0))).toBe(true);
		expect(hexAdjacent(hiveCell(0), hiveCell(1))).toBe(true);
		expect(hexAdjacent(hiveCell(0), hiveCell(3))).toBe(false);
		expect(hexAdjacent(centre, hiveCell(6))).toBe(false);
	});
});
