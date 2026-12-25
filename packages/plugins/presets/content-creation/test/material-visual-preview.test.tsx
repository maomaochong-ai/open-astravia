// @vitest-environment jsdom

import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MaterialCategoryIcon, MaterialVisualPreview, getMaterialCategoryIconClass } from "../src/canvas/MaterialVisualPreview";
import {
	MATERIAL_CATEGORY_TABS,
	type MaterialCategory,
	OFFICIAL_MATERIAL_PRESETS,
	getMaterialPresetDescription,
	getMaterialPresetName,
	getMaterialPresetText,
} from "../src/canvas/material-presets";

describe("MaterialVisualPreview", () => {
	afterEach(cleanup);

	it("renders an image or SVG for every official preset in all six categories", () => {
		for (const category of MATERIAL_CATEGORY_TABS) {
			const presets = OFFICIAL_MATERIAL_PRESETS.filter((preset) => preset.category === category.id);
			expect(presets.length).toBeGreaterThan(0);
			for (const preset of presets) {
				const { container, unmount } = render(
					<MaterialVisualPreview preset={preset} category={category.id} />,
				);
				const visual = container.querySelector(".otv-material-visual-card");
				expect(visual, `${category.id}/${preset.id}`).toBeTruthy();
				const img = visual?.querySelector("img");
				const svg = visual?.querySelector("svg");
				expect(Boolean(img?.getAttribute("src") || svg), `${category.id}/${preset.id}`).toBe(true);
				unmount();
			}
		}
	});

	it("uses cover images for character and style presets that have one", () => {
		const character = OFFICIAL_MATERIAL_PRESETS.find((preset) => preset.category === "character");
		const style = OFFICIAL_MATERIAL_PRESETS.find((preset) => preset.category === "style");
		expect(character?.coverUrl).toBeTruthy();
		expect(style?.coverUrl).toBeTruthy();

		const { container: characterContainer, unmount: unmountCharacter } = render(
			<MaterialVisualPreview preset={character} category="character" />,
		);
		expect(characterContainer.querySelector("img")?.getAttribute("src")).toBe(character?.coverUrl);
		unmountCharacter();

		const { container: styleContainer, unmount: unmountStyle } = render(
			<MaterialVisualPreview preset={style} category="style" />,
		);
		expect(styleContainer.querySelector("img")?.getAttribute("src")).toBe(style?.coverUrl);
		unmountStyle();
	});

	it("switches preset name and description by locale", () => {
		for (const preset of OFFICIAL_MATERIAL_PRESETS) {
			expect(preset.nameEn, preset.id).toBeTruthy();
			expect(preset.descriptionEn, preset.id).toBeTruthy();
			expect(getMaterialPresetName(preset, "zh")).toBe(preset.name);
			expect(getMaterialPresetName(preset, "zh-CN")).toBe(preset.name);
			expect(getMaterialPresetName(preset, "en")).toBe(preset.nameEn);
			expect(getMaterialPresetDescription(preset, "en")).toBe(preset.descriptionEn);
			expect(getMaterialPresetDescription(preset, "zh")).toBe(preset.description);
			expect(preset.tagsEn, preset.id).toBeTruthy();
			expect(getMaterialPresetText(preset, "en").tags).toEqual(preset.tagsEn);
			expect(getMaterialPresetText(preset, "zh").tags).toEqual(preset.tags);
		}
	});

	it("supports the upstream size thumbnail mode", () => {
		const preset = OFFICIAL_MATERIAL_PRESETS[0];
		const { container, unmount } = render(
			<MaterialVisualPreview preset={preset} category={preset.category} size="sm" />,
		);
		const box = container.querySelector(".otv-material-visual.otv-material-visual-sm") as HTMLElement | null;
		expect(box).toBeTruthy();
		expect(box?.style.width).toBe("32px");
		expect(box?.style.height).toBe("32px");
		expect(Boolean(box?.querySelector("img, svg"))).toBe(true);
		unmount();
	});

	it("provides a distinct icon class for each of the six categories", () => {
		const classes = MATERIAL_CATEGORY_TABS.map((tab) => getMaterialCategoryIconClass(tab.id));
		expect(new Set(classes).size).toBe(6);
		for (const tab of MATERIAL_CATEGORY_TABS) {
			const { container, unmount } = render(<MaterialCategoryIcon category={tab.id as MaterialCategory} />);
			expect(container.querySelector("span")?.className).toContain(getMaterialCategoryIconClass(tab.id));
			unmount();
		}
	});
});
