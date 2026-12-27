import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { TEMPLATE_COVERS, TEMPLATE_STILLS, getTemplateCover, getTemplateStill } from "../src/assets/preview-assets";

function assetExists(url: string): boolean {
	if (url.startsWith("data:")) return url.length > 32;
	if (url.startsWith("file:")) return existsSync(fileURLToPath(url));
	return existsSync(join(process.cwd(), url.split("?")[0].replace(/^\//, "")));
}

describe("upstream preview assets", () => {
	it("maps all 8 upstream covers to existing files", () => {
		expect(Object.keys(TEMPLATE_COVERS)).toHaveLength(10);
		for (const [id, url] of Object.entries(TEMPLATE_COVERS)) {
			expect(url, id).toBeTruthy();
			expect(assetExists(url), `${id} -> ${url}`).toBe(true);
		}
		expect(getTemplateCover("ab-compare")).toBe(TEMPLATE_COVERS["ab-compare"]);
	});

	it("maps all 19 upstream stills to existing files", () => {
		expect(Object.keys(TEMPLATE_STILLS)).toHaveLength(20);
		for (const [id, url] of Object.entries(TEMPLATE_STILLS)) {
			expect(url, id).toBeTruthy();
			expect(assetExists(url), `${id} -> ${url}`).toBe(true);
		}
		expect(getTemplateStill("project-storyboard")).toBe(TEMPLATE_STILLS["project-storyboard"]);
	});
});
