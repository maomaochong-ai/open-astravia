// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import { loadExportPreferences, saveExportPreferences } from "../src/studio/export-preferences";

describe("export preferences", () => {
	afterEach(() => localStorage.clear());

	it("returns an empty object when nothing is stored", () => {
		expect(loadExportPreferences()).toEqual({});
	});

	it("round-trips saved export options", () => {
		saveExportPreferences({
			aspect: "9:16",
			resolution: "1080p",
			fps: 24,
			keepOriginalAudio: false,
			subtitles: false,
		});
		expect(loadExportPreferences()).toEqual({
			aspect: "9:16",
			resolution: "1080p",
			fps: 24,
			keepOriginalAudio: false,
			subtitles: false,
		});
	});

	it("ignores invalid JSON and invalid field values", () => {
		localStorage.setItem("astravia.content.exportPrefs", "{not-json");
		expect(loadExportPreferences()).toEqual({});
		localStorage.setItem(
			"astravia.content.exportPrefs",
			JSON.stringify({ aspect: "21:9", resolution: "4k", fps: 60, subtitles: "yes" }),
		);
		expect(loadExportPreferences()).toEqual({});
	});
});
