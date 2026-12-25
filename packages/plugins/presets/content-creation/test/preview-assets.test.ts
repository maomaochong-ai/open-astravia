import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { UPSTREAM_COVERS, UPSTREAM_STILLS, getUpstreamCover, getUpstreamStill } from "../src/assets/preview-assets";

function assetExists(url: string): boolean {
	if (url.startsWith("data:")) return url.length > 32;
	if (url.startsWith("file:")) return existsSync(fileURLToPath(url));
	return existsSync(join(process.cwd(), url.split("?")[0].replace(/^\//, "")));
}

describe("upstream preview assets", () => {
	it("maps all 8 upstream covers to existing files", () => {
		expect(Object.keys(UPSTREAM_COVERS)).toHaveLength(10);
		for (const [id, url] of Object.entries(UPSTREAM_COVERS)) {
			expect(url, id).toBeTruthy();
			expect(assetExists(url), `${id} -> ${url}`).toBe(true);
		}
		expect(getUpstreamCover("ab-compare")).toBe(UPSTREAM_COVERS["ab-compare"]);
	});

	it("maps all 19 upstream stills to existing files", () => {
		expect(Object.keys(UPSTREAM_STILLS)).toHaveLength(20);
		for (const [id, url] of Object.entries(UPSTREAM_STILLS)) {
			expect(url, id).toBeTruthy();
			expect(assetExists(url), `${id} -> ${url}`).toBe(true);
		}
		expect(getUpstreamStill("project-storyboard")).toBe(UPSTREAM_STILLS["project-storyboard"]);
	});
});
