import { describe, expect, it } from "vitest";
import { computeMinimapInset } from "../src/canvas/minimap-placement";

const frame = { top: 0, right: 1200, bottom: 800, left: 0 };

describe("computeMinimapInset", () => {
	it("uses the stylesheet bottom-right position when nothing covers the minimap", () => {
		expect(
			computeMinimapInset({
				frame,
				dock: { top: 120, right: 700, bottom: 220, left: 100 },
				mapWidth: 200,
				mapHeight: 150,
				baseBottom: 72,
			}),
		).toBe("");
	});

	it("lifts the minimap above a dock at the lower-right while keeping the right edge", () => {
		expect(
			computeMinimapInset({
				frame,
				dock: { top: 600, right: 1100, bottom: 790, left: 300 },
				mapWidth: 200,
				mapHeight: 150,
				baseBottom: 72,
			}),
		).toBe("auto 16px 208px auto");
	});

	it("stays on the right even when the dock spans the full width and is tall", () => {
		expect(
			computeMinimapInset({
				frame,
				dock: { top: 100, right: 1190, bottom: 790, left: 200 },
				mapWidth: 200,
				mapHeight: 150,
				baseBottom: 72,
			}),
		).toBe("auto 16px 638px auto");
	});

	it("ignores a dock that only overlaps on the left side", () => {
		expect(
			computeMinimapInset({
				frame,
				dock: { top: 600, right: 500, bottom: 700, left: 0 },
				mapWidth: 200,
				mapHeight: 150,
				baseBottom: 72,
			}),
		).toBe("");
	});
});
