import { describe, expect, it } from "vitest";
import {
	captureRatioFor,
	captureRatios,
	captureScale,
	pickLayers,
	planLayerGrid,
} from "../src/canvas/raster/tile-grid";
import { selectTiles } from "../src/canvas/raster/view";
import { CAPTURE_PIXEL_BUDGET, type FrameRaster, MAX_TILE_EDGE, type RasterLayer, type TileRect } from "../src/canvas/raster/types";

function covers(grid: readonly TileRect[], size: { width: number; height: number }): boolean {
	for (let y = 0; y < size.height; y += 97) {
		for (let x = 0; x < size.width; x += 97) {
			if (!grid.some((tile) => x >= tile.x && x < tile.x + tile.width && y >= tile.y && y < tile.y + tile.height)) {
				return false;
			}
		}
	}
	return true;
}

describe("planLayerGrid", () => {
	it("captures an ordinary frame at the base ratio in one shot", () => {
		expect(planLayerGrid({ width: 1440, height: 900 }, 0.5)).toEqual([{ x: 0, y: 0, width: 1440, height: 900 }]);
	});

	it("keeps every tile within the host viewport and the per-capture pixel budget", () => {
		for (const size of [
			{ width: 1440, height: 38_800 },
			{ width: 390, height: 12_800 },
			{ width: 12_000, height: 900 },
			{ width: 1440, height: 1080 },
		]) {
			for (const ratio of [0.5, 1, 2]) {
				const grid = planLayerGrid(size, ratio);
				for (const tile of grid) {
					expect(tile.width).toBeLessThanOrEqual(MAX_TILE_EDGE);
					expect(tile.height).toBeLessThanOrEqual(MAX_TILE_EDGE);
					expect(tile.width * tile.height * ratio * ratio).toBeLessThanOrEqual(CAPTURE_PIXEL_BUDGET);
					expect(tile.x + tile.width).toBeLessThanOrEqual(size.width);
					expect(tile.y + tile.height).toBeLessThanOrEqual(size.height);
					expect(tile.x).toBeGreaterThanOrEqual(0);
					expect(tile.y).toBeGreaterThanOrEqual(0);
				}
				expect(covers(grid, size)).toBe(true);
			}
		}
	});

	it("splits a tall frame into even rows instead of two nearly identical full-size tiles", () => {
		const grid = planLayerGrid({ width: 1440, height: 4200 }, 0.5);
		expect(grid.map((tile) => tile.height)).toEqual([2100, 2100]);
		expect(grid.map((tile) => tile.y)).toEqual([0, 2100]);
	});

	it("shifts the last tile back to end at the frame edge instead of cropping it", () => {
		const grid = planLayerGrid({ width: 1440, height: 38_801 }, 2);
		const last = grid[grid.length - 1];
		expect(last.y + last.height).toBe(38_801);
		expect(grid.every((tile) => tile.height === last.height)).toBe(true);
	});

	it("needs more, smaller tiles once the pixel budget binds before the viewport cap", () => {
		const size = { width: 1440, height: 38_800 };
		expect(planLayerGrid(size, 0.5).length).toBe(planLayerGrid(size, 1).length);
		expect(planLayerGrid(size, 1).length).toBeLessThan(planLayerGrid(size, 2).length);
	});
});

describe("captureScale", () => {
	it("is the layer's own ratio on a whole-number display", () => {
		expect(captureScale(1, 1)).toBe(1);
		expect(captureScale(1, 2)).toBe(1);
		expect(captureScale(2, 2)).toBe(2);
		expect(captureScale(2, 3)).toBe(2);
	});

	it("is the display's scale on a fractional display, where the host captures every layer at that scale", () => {
		expect(captureScale(1, 1.5)).toBe(1.5);
		expect(captureScale(1.5, 1.5)).toBe(1.5);
		expect(captureScale(1, 1.25)).toBe(1.25);
		expect(captureScale(2, 2.5)).toBe(2.5);
	});
});

describe("captureRatioFor", () => {
	it("picks the smallest ratio that covers the screen pixels, capped at the display", () => {
		expect(captureRatioFor(0.1, 2)).toBe(1);
		expect(captureRatioFor(0.4, 2)).toBe(1);
		expect(captureRatioFor(0.6, 2)).toBe(2);
		expect(captureRatioFor(1, 2)).toBe(2);
		expect(captureRatioFor(3, 2)).toBe(2);
		expect(captureRatioFor(1, 1)).toBe(1);
		expect(captureRatioFor(4, 1)).toBe(1);
		expect(captureRatioFor(1, 1.5)).toBe(1.5);
	});

	it("does not jump a whole step for a zoom a hair above it", () => {
		expect(captureRatioFor(0.505, 2)).toBe(1);
	});

	it("never captures below one device pixel per CSS pixel, nor above what the display can show", () => {
		// 1 倍屏只有基础层，从不按需截。
		expect(captureRatios(1)).toEqual([1]);
		expect(captureRatios(2)).toEqual([1, 2]);
		expect(captureRatios(3)).toEqual([1, 2]);
	});
});

function layer(ratio: number, present: boolean[], generation = 0): RasterLayer {
	return {
		ratio,
		grid: present.map((_, index) => ({ x: 0, y: index * 100, width: 100, height: 100 })),
		tiles: present.map((has) => (has ? { generation, bytes: 1, url: `blob:${ratio}` } : null)),
	};
}

function raster(...layers: RasterLayer[]): FrameRaster {
	const generation = Math.max(...layers.flatMap((item) => item.tiles.map((tile) => tile?.generation ?? 0)));
	return { width: 100, height: 100 * layers[0].grid.length, generation, layers, covered: true, previous: null };
}

describe("pickLayers", () => {
	it("uses the cheap thumbnail when zoomed far out", () => {
		const picked = pickLayers(raster(layer(0.125, [true]), layer(0.5, [true]), layer(2, [false])), 0.1);
		expect(picked.under?.ratio).toBe(0.125);
		expect(picked.over).toBeNull();
	});

	it("puts the present tiles of the on-demand layer over the base while it fills in", () => {
		const picked = pickLayers(raster(layer(0.125, [true, true]), layer(0.5, [true, true]), layer(2, [true, false])), 2);
		expect(picked.under?.ratio).toBe(0.5);
		expect(picked.over?.ratio).toBe(2);
	});

	it("uses a complete sharp layer as the base and drops the overlay", () => {
		const picked = pickLayers(raster(layer(0.125, [true]), layer(0.5, [true]), layer(1, [true]), layer(2, [false])), 1);
		expect(picked.under?.ratio).toBe(1);
		expect(picked.over).toBeNull();
	});

	it("does not show a sharp layer that is older than the base layer under it", () => {
		// 改稿后基础层已经按新源码截好，2 倍层还是上一版：放大时宁可略糊，也不显示旧设计。
		const edited = raster(layer(0.125, [true], 1), layer(0.5, [true], 1), layer(1, [true], 1), layer(2, [true], 0));
		expect(pickLayers(edited, 2).under?.ratio).toBe(1);
		// 2 倍层重截好了就接着用它。
		const refreshed = raster(layer(0.125, [true], 1), layer(0.5, [true], 1), layer(1, [true], 1), layer(2, [true], 1));
		expect(pickLayers(refreshed, 2).under?.ratio).toBe(2);
	});

	it("shows a sharp layer as stale as everything below it", () => {
		// agent 一直在改、基础层也还没重截完：各层一样旧，清晰的照用。
		const storm = { ...raster(layer(0.5, [true], 0), layer(1, [true], 0), layer(2, [true], 0)), generation: 3 };
		expect(pickLayers(storm, 2).under?.ratio).toBe(2);
	});

	it("does not lay sharp tiles older than the base over it", () => {
		const sharp: RasterLayer = {
			...layer(2, [true, true, false]),
			tiles: [
				{ generation: 0, bytes: 1, url: "blob:old" },
				{ generation: 1, bytes: 1, url: "blob:new" },
				null,
			],
		};
		const edited = raster(layer(0.5, [true, true, true], 1), layer(1, [true, true, true], 1), sharp);
		const view = { zoom: 1, viewport: { x: 0, y: 0, width: 100, height: 300 } };
		const selection = selectTiles(edited, view, { x: 0, y: 0 }, 2);
		expect(selection.under?.ratio).toBe(1);
		expect(selection.over?.ratio).toBe(2);
		expect(selection.overIndices).toEqual([1]);
	});

	it("lays the thumbnail under whatever layer is on show, once every tile of it can be drawn", () => {
		const view = { zoom: 1, viewport: { x: 0, y: 0, width: 100, height: 200 } };
		const whole = raster(layer(0.125, [true, true]), layer(0.5, [true, true]), layer(1, [true, true]));
		const selection = selectTiles(whole, view, { x: 0, y: 0 }, 1);
		expect(selection.under?.ratio).toBe(1);
		expect(selection.backdrop?.ratio).toBe(0.125);
		// 缺一块的缩略层垫不住那一块，不如不垫。
		const partial = raster(layer(0.125, [true, false]), layer(0.5, [true, true]), layer(1, [true, true]));
		expect(selectTiles(partial, view, { x: 0, y: 0 }, 1).backdrop).toBeNull();
	});

	it("needs no backdrop when the thumbnail is itself the layer on show", () => {
		const far = { zoom: 0.05, viewport: { x: 0, y: 0, width: 2_000, height: 4_000 } };
		const selection = selectTiles(raster(layer(0.125, [true]), layer(0.5, [true]), layer(1, [true])), far, { x: 0, y: 0 }, 1);
		expect(selection.under?.ratio).toBe(0.125);
		expect(selection.backdrop).toBeNull();
	});

	it("has nothing to draw before any layer has a tile", () => {
		expect(pickLayers(raster(layer(0.125, [false]), layer(0.5, [false])), 1)).toEqual({ under: null, over: null });
	});
});
