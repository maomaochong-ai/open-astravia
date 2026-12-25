// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";
import {
	activeFilterPreset,
	FILTER_PRESETS,
	getPreviewCssFilter,
	resolveCssColorToHex,
	resolveSubtitleStyle,
	SUBTITLE_PRESET_HEX_FALLBACKS,
	SUBTITLE_STYLE_PRESETS,
	SUBTITLE_PRESET_IDS,
} from "../src/timeline/editor-filters";

describe("editor subtitle/filter presets", () => {
	it("defines theme-token based subtitle presets that resolve to #rrggbb", () => {
		for (const id of SUBTITLE_PRESET_IDS) {
			expect(SUBTITLE_STYLE_PRESETS[id].color).toContain("var(--");
			expect(SUBTITLE_STYLE_PRESETS[id].outlineColor).toContain("var(--");
			const resolved = resolveSubtitleStyle(
				{ fontSize: 48, color: "#ffffff", outlineColor: "#000000", alignment: "bottom" },
				id,
			);
			expect(resolved.color).toMatch(/^#[0-9a-f]{6}$/);
			expect(resolved.outlineColor).toMatch(/^#[0-9a-f]{6}$/);
		}
	});

	it("normalizes hex and rgb colors and falls back when no document is available", () => {
		expect(resolveCssColorToHex("#abc", "#000000")).toBe("#aabbcc");
		expect(resolveCssColorToHex("#112233", "#000000")).toBe("#112233");
		expect(resolveCssColorToHex("rgb(255, 128, 0)", "#000000")).toBe("#ff8000");
		expect(resolveCssColorToHex("red", "#000000")).toBe("#ff0000");

		const originalDocument = globalThis.document;
		try {
			vi.stubGlobal("document", undefined);
			expect(resolveCssColorToHex("var(--otv-warning)", "#f59e0b")).toBe("#f59e0b");
			expect(resolveCssColorToHex("not-a-color", SUBTITLE_PRESET_HEX_FALLBACKS.classic.color)).toBe("#ffffff");
		} finally {
			vi.stubGlobal("document", originalDocument);
		}
	});

	it("keeps filter preview and preset matching behavior unchanged", () => {
		expect(getPreviewCssFilter(null)).toBe("none");
		expect(getPreviewCssFilter({ brightness: 0.1, contrast: 1.2, saturation: 0.8 })).toBe(
			"brightness(1.100) contrast(1.200) saturate(0.800)",
		);
		const warm = FILTER_PRESETS.find((preset) => preset.id === "warm")!;
		expect(activeFilterPreset(warm)).toBe("warm");
		expect(activeFilterPreset({ brightness: 0.5, contrast: 1, saturation: 1 })).toBe("custom");
		expect(activeFilterPreset(null)).toBe("none");
	});
});
