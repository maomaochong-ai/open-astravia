import { describe, expect, it } from "vitest";
import { getContentNodeEmptySize, getContentNodeSize, isContentNodeEmpty } from "../src/node/geometry";

describe("node default dimensions (upstream getDefaultNodeDimensions parity)", () => {
	it("maps every media aspect ratio to the upstream anchor size", () => {
		const expected: Record<string, { width: number; height: number }> = {
			"9:16": { width: 236, height: 420 },
			"2:3": { width: 248, height: 372 },
			"3:4": { width: 256, height: 341 },
			"1:1": { width: 280, height: 280 },
			"4:3": { width: 312, height: 234 },
			"3:2": { width: 328, height: 219 },
			"16:9": { width: 344, height: 194 },
			"21:9": { width: 368, height: 158 },
		};
		for (const [ratio, size] of Object.entries(expected)) {
			expect(getContentNodeSize("image-generator", ratio)).toEqual(size);
			expect(getContentNodeSize("video-generator", ratio)).toEqual(size);
		}
	});

	it("falls back to the 16:10 anchor when aspect ratio is missing or unknown", () => {
		expect(getContentNodeSize("image-generator")).toEqual({ width: 288, height: 180 });
		expect(getContentNodeSize("video-generator", "unknown")).toEqual({ width: 288, height: 180 });
	});

	it("returns the upstream default size for non-media node kinds", () => {
		expect(getContentNodeSize("audio-generator")).toEqual({ width: 400, height: 248 });
		expect(getContentNodeSize("prompt")).toEqual({ width: 380, height: 248 });
		expect(getContentNodeSize("editor")).toEqual({ width: 460, height: 300 });
		expect(getContentNodeSize("stage3d")).toEqual({ width: 380, height: 248 });
		expect(getContentNodeSize("director")).toEqual({ width: 440, height: 300 });
		expect(getContentNodeSize("asset")).toEqual({ width: 360, height: 240 });
		expect(getContentNodeSize("output")).toEqual({ width: 280, height: 150 });
	});

	it("exposes compact empty-state sizes", () => {
		expect(getContentNodeEmptySize("audio-generator")).toEqual({ width: 292, height: 248 });
		expect(getContentNodeEmptySize("prompt")).toEqual({ width: 292, height: 248 });
		expect(getContentNodeEmptySize("video-generator")).toEqual({ width: 320, height: 320 });
		expect(getContentNodeEmptySize("image-generator")).toEqual({ width: 420, height: 263 });
		expect(getContentNodeEmptySize("editor")).toEqual({ width: 400, height: 260 });
		expect(getContentNodeEmptySize("asset")).toEqual({ width: 360, height: 240 });
	});

	it("classifies empty prompt and media node data", () => {
		expect(isContentNodeEmpty("prompt", {})).toBe(true);
		expect(isContentNodeEmpty("prompt", { prompt: "hello" })).toBe(false);
		expect(isContentNodeEmpty("audio-generator", {})).toBe(true);
		expect(isContentNodeEmpty("audio-generator", { assetId: "a1" })).toBe(false);
		expect(isContentNodeEmpty("image-generator", { assetIds: ["a1"] })).toBe(false);
		expect(isContentNodeEmpty("stage3d", {})).toBe(false);
	});
});
