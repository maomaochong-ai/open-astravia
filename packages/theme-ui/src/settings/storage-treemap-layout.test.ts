import { describe, expect, it } from "vitest";
import { layoutTreemap } from "./storage-treemap-layout";

describe("layoutTreemap", () => {
	it.each([
		["一项", [5]],
		["相同大小", Array.from({ length: 13 }, () => 1)],
		["悬殊", [1000, 400, 90, 30, 8, 4, 3, 2, 1, 1, 1, 1, 1]],
	])("%s：矩形互不重叠，正好铺满画布", (_name, sizes) => {
		const tiles = layoutTreemap(sizes, 616, 360);
		expect(tiles).toHaveLength(sizes.length);
		expect(tiles.reduce((sum, tile) => sum + tile.width * tile.height, 0)).toBeCloseTo(616 * 360, 3);
		for (const [index, a] of tiles.entries()) {
			expect(a.x + a.width).toBeLessThanOrEqual(616.001);
			expect(a.y + a.height).toBeLessThanOrEqual(360.001);
			for (const b of tiles.slice(index + 1)) {
				const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
				const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
				expect(Math.min(overlapX, overlapY)).toBeLessThan(0.001);
			}
		}
	});

	it("面积与占用成正比", () => {
		const [big, small] = layoutTreemap([4, 1], 616, 360).map((tile) => tile.width * tile.height);
		expect((big ?? 0) / (small ?? 1)).toBeCloseTo(4);
	});

	it("没有占用时不画矩形", () => {
		expect(layoutTreemap([0, 0], 616, 360)).toEqual([]);
	});
});
