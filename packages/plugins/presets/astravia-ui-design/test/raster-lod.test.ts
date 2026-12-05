import { describe, expect, it } from "vitest";
import { pickRasterLevel } from "../src/canvas/raster-lod";

// 长落地页的画布位图：1440 宽的 frame 按 2 倍截，源图 2880 像素宽。
const SOURCE = 2880;
const FRAME = 1440;

describe("pickRasterLevel", () => {
	it("画布缩到看全局时只用很小的一档，起手不必解码整张源图", () => {
		// 10% 缩放、2 倍屏：屏幕上 288 像素，留两倍余量要 576，1/4 档（720）就够。
		expect(pickRasterLevel(SOURCE, FRAME, 0.1, 2)).toBe(1 / 4);
		expect(pickRasterLevel(SOURCE, FRAME, 0.05, 2)).toBe(1 / 8);
	});

	it("放大到能看清细节时回到源图", () => {
		expect(pickRasterLevel(SOURCE, FRAME, 0.5, 2)).toBe(1);
		expect(pickRasterLevel(SOURCE, FRAME, 1, 2)).toBe(1);
	});

	it("中间缩放取刚好够用的一档，且档位不低于屏幕所需像素的两倍", () => {
		for (const zoom of [0.08, 0.12, 0.2, 0.25, 0.3]) {
			const level = pickRasterLevel(SOURCE, FRAME, zoom, 2);
			expect(SOURCE * level).toBeGreaterThanOrEqual(Math.min(SOURCE, FRAME * zoom * 2 * 2));
		}
		expect(pickRasterLevel(SOURCE, FRAME, 0.2, 2)).toBe(1 / 2);
	});

	it("尺寸未知或非法时退回源图", () => {
		expect(pickRasterLevel(0, FRAME, 0.1, 2)).toBe(1);
		expect(pickRasterLevel(SOURCE, 0, 0.1, 2)).toBe(1);
		expect(pickRasterLevel(SOURCE, FRAME, 0, 2)).toBe(1);
	});
});
