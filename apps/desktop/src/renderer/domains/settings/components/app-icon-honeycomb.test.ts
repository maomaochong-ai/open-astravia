import { describe, expect, it } from "vitest";
import {
	HONEYCOMB_ICON_SIZE,
	HONEYCOMB_RING_OUTSET,
	honeycombBounds,
	honeycombCells,
	honeycombLens,
} from "./app-icon-honeycomb.js";

const VIEWPORT = { width: 820, height: 640 };
const ORIGIN = { x: 0, y: 0 };
const cells = honeycombCells(32);

/** 两个方块之间的空隙，负数表示重叠。 */
function clearance(a: { x: number; y: number; half: number }, b: { x: number; y: number; half: number }): number {
	return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) - a.half - b.half;
}

describe("app-icon-honeycomb", () => {
	it("拖动范围足够把每一枚图标带到中心", () => {
		const bounds = honeycombBounds(cells);
		expect(cells).toHaveLength(32);
		expect(cells[0]).toEqual(ORIGIN);
		expect(cells.every((cell) => Math.abs(cell.x) <= bounds.x && Math.abs(cell.y) <= bounds.y)).toBe(true);
	});

	it("无论选中哪一枚、停在哪里，图标都不互相重叠，也不压住选中描边", () => {
		for (const viewport of [VIEWPORT, { width: 820, height: 520 }, { width: 316, height: 520 }]) {
			for (const focus of cells) {
				for (const pan of [{ x: -focus.x, y: -focus.y }, ORIGIN]) {
					const boxes = cells.map((cell) => {
						const lens = honeycombLens(cell, pan, focus, viewport);
						const size = HONEYCOMB_ICON_SIZE / 2 + (cell === focus ? HONEYCOMB_RING_OUTSET : 0);
						return { x: lens.x, y: lens.y, half: size * lens.scale, opacity: lens.opacity };
					});
					const shown = boxes.filter((box) => box.opacity > 0.05);
					const gaps = shown.flatMap((a, i) => shown.slice(i + 1).map((b) => clearance(a, b)));
					expect(Math.min(Number.POSITIVE_INFINITY, ...gaps)).toBeGreaterThan(0);
				}
			}
		}
	});

	it("居中的选中图标最大，往外依次变小，到边缘变淡直至看不见", () => {
		const at = (x: number) => honeycombLens({ x, y: 0 }, ORIGIN, ORIGIN, VIEWPORT);
		expect(at(0)).toEqual({ x: 0, y: 0, scale: 1, opacity: 1 });
		expect(at(96).scale).toBeLessThan(at(0).scale);
		expect(at(288).scale).toBeLessThan(at(96).scale);
		expect(at(400).opacity).toBeLessThan(at(192).opacity);
		expect(at(900).opacity).toBe(0);
	});
});
