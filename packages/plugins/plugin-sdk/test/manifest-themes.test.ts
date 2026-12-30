import { describe, expect, it } from "vitest";
import {
	assertPluginAppIconImage,
	listPluginManifestResources,
	parsePluginManifest,
	parsePluginThemeFile,
} from "../src/manifest.js";

const themePack = {
	id: "nord-themes",
	name: "Nord",
	version: "1.0.0",
	pluginApiVersion: "^2.20.0",
	themes: [
		{ id: "nord", label: "%theme.nord%", path: "./themes/nord.json" },
		{ id: "nord-light", label: "Nord Light", path: "themes/nord-light.json" },
	],
} as const;

const codeFields = {
	entry: "dist/mf-manifest.json",
	moduleFederation: { remoteName: "nord_themes", expose: "./plugin" },
} as const;

describe("plugin manifest themes contract", () => {
	it("accepts a theme pack that ships no code and packages its theme files", () => {
		const manifest = parsePluginManifest(themePack);
		expect(manifest.entry).toBeUndefined();
		expect(manifest.moduleFederation).toBeUndefined();
		expect(listPluginManifestResources(manifest)).toEqual([
			{ field: "themes.path", path: "themes/nord.json", kind: "file" },
			{ field: "themes.path", path: "themes/nord-light.json", kind: "file" },
		]);
	});

	it("lets a plugin with code ship themes too, and leaves existing manifests untouched", () => {
		expect(parsePluginManifest({ ...themePack, ...codeFields }).themes).toHaveLength(2);
		const { themes: _themes, ...withoutThemes } = themePack;
		const existing = parsePluginManifest({ ...withoutThemes, ...codeFields });
		expect(existing.themes).toBeUndefined();
		expect(existing.entry).toBe("dist/mf-manifest.json");
	});

	it("rejects a plugin that has neither code nor themes, and a half-declared entry", () => {
		expect(() => parsePluginManifest({ ...themePack, themes: [] })).toThrow("entry is required");
		expect(() => parsePluginManifest({ ...themePack, entry: codeFields.entry })).toThrow("moduleFederation");
		expect(() => parsePluginManifest({ ...themePack, moduleFederation: codeFields.moduleFederation })).toThrow(
			"entry is required",
		);
	});

	it("rejects duplicate ids and paths outside the package", () => {
		expect(() => parsePluginManifest({ ...themePack, themes: [themePack.themes[0], themePack.themes[0]] })).toThrow(
			"duplicate id 'nord'",
		);
		expect(() =>
			parsePluginManifest({ ...themePack, themes: [{ id: "nord", label: "Nord", path: "../nord.json" }] }),
		).toThrow("themes.path");
	});
});

describe("plugin theme file contract", () => {
	it("accepts a theme that covers one mode and sets only some tokens", () => {
		const file = {
			$schema: "https://example.com/theme.json",
			dark: {
				background: "#2e3440",
				border: "rgba(236, 239, 244, 0.12)",
				radius: "0.5rem",
				shadowMd: "0px 2px 4px -1px hsl(0 0% 0% / 0.18), 0 1px 2px rgba(0, 0, 0, 0.2)",
			},
		};
		expect(parsePluginThemeFile(file, "nord.json")).toEqual({ dark: file.dark });
	});

	it.each([
		["misspelled token", { dark: { backgroud: "#000000" } }],
		["font token, which stays a user preference", { dark: { fontSans: "Comic Sans" } }],
		["remote url in a color", { dark: { background: "url(https://example.com/a.png)" } }],
		["remote url in a shadow", { dark: { shadow: "0 0 1px url(https://example.com/a.png)" } }],
		["host variable in a shadow", { dark: { shadow: "0 0 1px var(--primary)" } }],
		["extra declaration in a radius", { dark: { radius: "1px; color: red" } }],
		["color notation the terminal cannot read", { dark: { background: "oklch(0.2 0.1 200)" } }],
		["neither mode", {}],
	])("rejects %s", (_name, file) => {
		expect(() => parsePluginThemeFile(file, "bad.json")).toThrow("Invalid plugin theme bad.json");
	});
});

describe("plugin manifest backgrounds and ornaments contract", () => {
	const decorPack = {
		id: "fjord-decor",
		name: "Fjord",
		version: "1.0.0",
		pluginApiVersion: "^2.20.0",
		backgrounds: [
			{ id: "fjord", label: " Fjord ", image: { light: "./images/day.webp", dark: "images/night.webp" }, fit: "cover" },
			{ id: "snow", label: "Snow", image: "images/snow.svg", fit: "tile", tileSize: 160, surfaces: ["new-session"] },
		],
		ornaments: [{ id: "pine", label: "Pine", image: "images/pine.svg", width: 72 }],
	} as const;
	const withBackground = (overrides: Record<string, unknown>) => ({
		...decorPack,
		backgrounds: [{ ...decorPack.backgrounds[1], ...overrides }],
	});

	it("accepts a pack without code and packages every image it references", () => {
		const manifest = parsePluginManifest(decorPack);
		expect(manifest.entry).toBeUndefined();
		expect(manifest.backgrounds?.[0]).toMatchObject({
			label: "Fjord",
			image: { light: "images/day.webp", dark: "images/night.webp" },
		});
		expect(listPluginManifestResources(manifest).map(({ field, path }) => `${field} ${path}`)).toEqual([
			"backgrounds.image images/day.webp",
			"backgrounds.image images/night.webp",
			"backgrounds.image images/snow.svg",
			"ornaments.image images/pine.svg",
		]);
	});

	it.each([
		["a remote image", { image: "https://example.com/a.png" }],
		["a path that could break out of a CSS url()", { image: 'images/a").png' }],
		["an animated or unknown format", { image: "images/a.gif" }],
		["a path outside the package", { image: "../a.png" }],
		["only one of the two modes", { image: { light: "images/a.png" } }],
		["an invisible layer", { opacity: 0 }],
		["no page to show it on", { surfaces: [] }],
		["a tile size on a wallpaper", { fit: "cover" }],
	])("rejects %s", (_case, overrides) => {
		expect(() => parsePluginManifest(withBackground(overrides))).toThrow(/Invalid plugin/);
	});

	describe("theme pairing", () => {
		const paired = (pairing: Record<string, unknown>) => ({
			...decorPack,
			themes: [{ id: "winter", label: "Winter", path: "themes/winter.json", pairing }],
		});

		it("keeps the backgrounds and ornament a theme goes with", () => {
			const pairing = { newSession: "snow", chat: "fjord", ornament: "pine" };
			expect(parsePluginManifest(paired(pairing)).themes?.[0]?.pairing).toEqual(pairing);
			expect(parsePluginManifest(paired({ ornament: "pine" })).themes?.[0]?.pairing).toEqual({ ornament: "pine" });
		});

		it.each([
			["an undeclared background", { newSession: "aurora" }, "undeclared background 'aurora'"],
			["a background that is not offered on that page", { chat: "snow" }, 'surface "chat"'],
			["an undeclared ornament", { ornament: "globe" }, "undeclared ornament 'globe'"],
			["a misspelled slot", { chatBackground: "fjord" }, "Invalid plugin"],
			["an empty pairing", {}, "Invalid plugin"],
		])("rejects %s", (_case, pairing, message) => {
			expect(() => parsePluginManifest(paired(pairing))).toThrow(message);
		});
	});

	it("rejects an ornament wide enough to cover the composer", () => {
		expect(() =>
			parsePluginManifest({ ...decorPack, ornaments: [{ ...decorPack.ornaments[0], width: 900 }] }),
		).toThrow("ornaments");
	});
});

describe("plugin app icons and bubble color contract", () => {
	const iconPack = {
		id: "frost-pack",
		name: "Frost",
		version: "1.0.0",
		pluginApiVersion: "^2.25.0",
		appIcons: [{ id: "frost", label: " Frost ", image: "./icons/frost.png" }],
	} as const;
	const paired = (pairing: Record<string, unknown>) => ({
		...iconPack,
		themes: [{ id: "winter", label: "Winter", path: "themes/winter.json", pairing }],
	});

	it("accepts a pack that only ships app icons and packages their images", () => {
		const manifest = parsePluginManifest(iconPack);
		expect(manifest.entry).toBeUndefined();
		expect(manifest.appIcons).toEqual([{ id: "frost", label: "Frost", image: "icons/frost.png" }]);
		expect(listPluginManifestResources(manifest)).toEqual([
			{ field: "appIcons.image", path: "icons/frost.png", kind: "file" },
		]);
	});

	it.each([
		["a format the Dock cannot draw", "icons/frost.svg"],
		["a remote image", "https://example.com/a.png"],
		["a path outside the package", "../frost.png"],
	])("rejects %s", (_case, image) => {
		expect(() => parsePluginManifest({ ...iconPack, appIcons: [{ ...iconPack.appIcons[0], image }] })).toThrow(
			/Invalid plugin/,
		);
	});

	it.each([
		["a preset", "purple"],
		["a background whose text color the host picks", { background: "#0B3D91" }],
		["a background with its own text color", { background: "#0b3d91", foreground: "#f0f8ff" }],
	])("lets a theme pair the bubble color as %s, together with an app icon", (_case, bubble) => {
		const pairing = { bubble, appIcon: "frost" };
		expect(parsePluginManifest(paired(pairing)).themes?.[0]?.pairing).toEqual(pairing);
	});

	it.each([
		["an unknown preset", { bubble: "teal" }, "Invalid plugin"],
		["a text color without a background", { bubble: { foreground: "#ffffff" } }, "Invalid plugin"],
		["a color the picker cannot store", { bubble: { background: "rgb(0, 0, 0)" } }, "Invalid plugin"],
		["an undeclared app icon", { appIcon: "ember" }, "undeclared app icon 'ember'"],
	])("rejects %s", (_case, pairing, message) => {
		expect(() => parsePluginManifest(paired(pairing))).toThrow(message);
	});

	const png = (width: number, height: number) => {
		const bytes = new Uint8Array(24);
		bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
		const view = new DataView(bytes.buffer);
		view.setUint32(16, width);
		view.setUint32(20, height);
		return bytes;
	};

	it("accepts a square PNG and rejects images that would look wrong in the Dock", () => {
		expect(() => assertPluginAppIconImage(png(1024, 1024), "a.png")).not.toThrow();
		expect(() => assertPluginAppIconImage(png(1024, 768), "a.png")).toThrow("must be square, got 1024x768");
		expect(() => assertPluginAppIconImage(png(128, 128), "a.png")).toThrow("512 to 2048");
		expect(() => assertPluginAppIconImage(new TextEncoder().encode("<svg/>".repeat(8)), "a.png")).toThrow("not a PNG");
	});
});
