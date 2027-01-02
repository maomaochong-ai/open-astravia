import { describe, expect, it } from "vitest";
import {
	expandedHeight,
	fitScale,
	panToReveal,
	placeNewFrame,
	previewShellFor,
	rectsOverlap,
} from "../src/pages/home/host/design-layout";

const frame = { x: 12, y: 72, width: 180, height: 302 };
const size = { width: 165, height: 358 };

describe("新建 Frame 落点", () => {
	it("视口中心没有重叠时居中放置", () => {
		const at = placeNewFrame(size, { x: 600, y: 300 }, [frame], 34);
		expect(at).toEqual({ x: 518, y: 121 });
		expect(rectsOverlap({ ...at, ...size }, frame)).toBe(false);
	});

	it("中心被占用时放到所有 frame 右侧并与顶部对齐，留出间距", () => {
		const frames = [
			frame,
			{ x: 206, y: 72, width: 180, height: 302 },
			{ x: 400, y: 72, width: 108, height: 140 },
			{ x: 12, y: 409, width: 500, height: 252 },
		];
		const at = placeNewFrame(size, { x: 200, y: 200 }, frames, 34);
		expect(at).toEqual({ x: 546, y: 72 });
		const placed = { ...at, ...size };
		for (const existing of frames) expect(rectsOverlap(placed, existing)).toBe(false);
	});

	it("没有已有 frame 时仍然居中", () => {
		expect(placeNewFrame(size, { x: 300, y: 200 }, [], 34)).toEqual({ x: 218, y: 21 });
	});

	it("连续新建的 frame 互不重叠", () => {
		const frames = [
			frame,
			{ x: 12, y: 409, width: 500, height: 252 },
		];
		const first = placeNewFrame(size, { x: 100, y: 200 }, frames, 34);
		const second = placeNewFrame(size, { x: 100, y: 200 }, [...frames, { ...first, ...size }], 34);
		expect(rectsOverlap({ ...first, ...size }, { ...second, ...size })).toBe(false);
		expect(second.x).toBeGreaterThan(first.x + size.width);
	});
});

describe("交互预览外壳", () => {
	it("手机与手表外壳保持画框宽高比，并带机身厚度", () => {
		const phone = previewShellFor("mobile", { width: 180, height: 302 });
		expect(phone.outer.width).toBe(phone.screen.width + 32);
		expect(phone.outer.height).toBe(phone.screen.height + 32);
		expect(phone.screen.width / phone.screen.height).toBeCloseTo(180 / 302, 2);
		expect(phone.contentScale).toBeGreaterThan(1);

		const watch = previewShellFor("watch", { width: 108, height: 140 });
		expect(watch.outer.width).toBe(watch.screen.width + 52);
		expect(watch.outer.height).toBe(watch.screen.height + 56);
		expect(watch.screen.width / watch.screen.height).toBeCloseTo(108 / 140, 2);
	});

	it("桌面外壳是一圈 8px 边框，屏幕保持画框比例", () => {
		const desktop = previewShellFor("desktop", { width: 500, height: 252 });
		expect(desktop.outer.width).toBe(desktop.screen.width + 16);
		expect(desktop.outer.height).toBe(desktop.screen.height + 16);
		expect(desktop.outerRadius).toBe(0);
		expect(desktop.screen.width / desktop.screen.height).toBeCloseTo(500 / 252, 2);
	});

	it("fitScale 只缩小不放大，并给舞台四周留白", () => {
		expect(fitScale({ width: 1000, height: 1000 }, { width: 200, height: 300 }, 24)).toBe(1);
		expect(fitScale({ width: 400, height: 300 }, { width: 400, height: 300 }, 24)).toBeCloseTo(0.84, 2);
		expect(fitScale({ width: 0, height: 0 }, { width: 100, height: 100 }, 24)).toBe(1);
	});
});

describe("展开与平移", () => {
	it("展开高度按固定比例增长", () => {
		expect(expandedHeight(302)).toBe(453);
	});

	it("新 frame 在视口外时平移回可见区域", () => {
		const target = { x: 546, y: 72, width: 165, height: 358 };
		const viewport = { width: 500, height: 480 };
		const next = panToReveal({ x: 0, y: 0 }, target, viewport, 1, {
			top: 44,
			right: 14,
			bottom: 62,
			left: 14,
		});
		expect(target.x + next.x).toBeGreaterThanOrEqual(14);
		expect((target.x + target.width) + next.x).toBeLessThanOrEqual(viewport.width - 14);
		expect(target.y + next.y).toBeGreaterThanOrEqual(44);
		expect((target.y + target.height) + next.y).toBeLessThanOrEqual(viewport.height - 62);
	});

	it("已经在可见区域时不改动平移", () => {
		const pan = { x: 0, y: 0 };
		expect(
			panToReveal(pan, { x: 20, y: 60, width: 100, height: 100 }, { width: 500, height: 480 }, 1, {
				top: 44,
				right: 14,
				bottom: 62,
				left: 14,
			}),
		).toEqual(pan);
	});
});
