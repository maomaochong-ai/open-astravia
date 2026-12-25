import { describe, expect, it } from "vitest";
import { getContentNodeEmptySize, getContentNodeSize, parseContentAspectRatio } from "../src/node/geometry";

describe("content node geometry", () => {
	it("parses supported aspect ratio notation", () => {
		expect(parseContentAspectRatio("16:9")).toBeCloseTo(16 / 9);
		expect(parseContentAspectRatio("9:16")).toBeCloseTo(9 / 16);
		expect(parseContentAspectRatio("invalid")).toBeNull();
	});

	it("uses the upstream aspect-ratio anchor table for media generators", () => {
		expect(getContentNodeSize("image-generator", "1:1")).toEqual({ width: 280, height: 280 });
		expect(getContentNodeSize("video-generator", "16:9")).toEqual({ width: 344, height: 194 });
		expect(getContentNodeSize("image-generator", "9:16")).toEqual({ width: 236, height: 420 });
		expect(getContentNodeSize("image-generator", "4:3")).toEqual({ width: 312, height: 234 });
		expect(getContentNodeSize("image-generator", "21:9")).toEqual({ width: 368, height: 158 });
		expect(getContentNodeSize("image-generator", undefined)).toEqual({ width: 288, height: 180 });
	});

	it("uses the upstream empty-state sizes", () => {
		expect(getContentNodeEmptySize("prompt")).toEqual({ width: 292, height: 248 });
		expect(getContentNodeEmptySize("audio-generator")).toEqual({ width: 292, height: 248 });
		expect(getContentNodeEmptySize("video-generator")).toEqual({ width: 320, height: 320 });
		expect(getContentNodeEmptySize("image-generator")).toEqual({ width: 420, height: 263 });
		expect(getContentNodeEmptySize("editor")).toEqual({ width: 400, height: 260 });
		expect(getContentNodeEmptySize("stage3d")).toEqual({ width: 380, height: 248 });
		expect(getContentNodeEmptySize("director")).toEqual({ width: 440, height: 300 });
		expect(getContentNodeSize("audio-generator")).toEqual({ width: 400, height: 248 });
	});

	it("sizes media nodes from the produced asset ratio so the stage fills the card", () => {
		// 1920×1080 output: same ratio as the 16:9 anchor (344 wide) and an exact 16:9 box.
		expect(getContentNodeSize("image-generator", "1:1", { width: 1920, height: 1080 })).toEqual({
			width: 344,
			height: 194,
		});
		// 1080×1920 portrait output follows the portrait anchor instead of the configured ratio.
		const portrait = getContentNodeSize("video-generator", "16:9", { width: 1080, height: 1920 });
		expect(portrait).toEqual({ width: 236, height: 420 });
		// Missing asset dimensions fall back to the configured aspect ratio.
		expect(getContentNodeSize("image-generator", "1:1", { width: 0, height: 0 })).toEqual({
			width: 280,
			height: 280,
		});
	});
});
