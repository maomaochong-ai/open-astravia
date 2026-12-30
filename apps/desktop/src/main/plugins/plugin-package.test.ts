import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import AdmZip from "adm-zip";
import { afterEach, describe, expect, it } from "vitest";
import type { InstalledPlugin, PluginManifest } from "../../preload/api-types/plugins.js";
import {
	createInstalledPluginFromManifest,
	readPluginLocales,
	readPluginManifestFromArchive,
	readPluginThemes,
	validatePluginPackageResources,
} from "./plugin-package.js";

const manifest: PluginManifest = {
	id: "demo",
	name: "Demo",
	version: "2.0.0",
	pluginApiVersion: "^2.0.0",
	entry: "dist/mf-manifest.json",
	moduleFederation: { remoteName: "demo", expose: "./plugin" },
	permissions: ["agent.skills.control", "agent.command.run"],
	commands: ["demo.run"],
};

function previousPlugin(): InstalledPlugin {
	return {
		id: "demo",
		name: "Demo",
		version: "1.0.0",
		activeVersion: "1.0.0",
		pluginApiVersion: "^2.0.0",
		moduleFederation: { remoteName: "package_test", expose: "./plugin" },
		entryUrl: "astravia-plugin://demo/versions/1.0.0/dist/mf-manifest.json?v=1.0.0",
		styleUrls: [],
		permissions: ["agent.skills.control"],
		grantedPermissions: ["agent.skills.control"],
		allowedNetworkHosts: [],
		allowedBrowserHosts: [],
		declaredCommands: [],
		grantedCommandNames: [],
		defaultLocale: "zh",
		locales: {},
		enabled: true,
		required: false,
		installedAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
		source: "archive",
		trustLevel: "local",
		rootPath: "C:/plugins/demo/versions/1.0.0",
	};
}

describe("createInstalledPluginFromManifest", () => {
	it("preserves explicitly granted command capabilities for remote packages", () => {
		const installed = createInstalledPluginFromManifest({
			manifest,
			options: { source: "remote", grantedPermissions: ["agent.skills.control", "agent.command.run"] },
			locales: {},
			themes: [],
			hostApiVersion: "2.0.0",
			rootPath: "C:/plugins/demo/versions/2.0.0",
			reloadToken: "1",
		});

		expect(installed).toMatchObject({
			trustLevel: "community",
			permissions: ["agent.skills.control", "agent.command.run"],
			grantedPermissions: ["agent.skills.control", "agent.command.run"],
			declaredCommands: ["demo.run"],
		});
	});

	it("activates the installed version and repoints every resource at it", () => {
		const installed = createInstalledPluginFromManifest({
			manifest,
			previous: previousPlugin(),
			locales: {},
			themes: [],
			hostApiVersion: "2.0.0",
			rootPath: "C:/plugins/demo/versions/2.0.0",
			reloadToken: "42",
		});

		expect(installed).toMatchObject({
			version: "2.0.0",
			activeVersion: "2.0.0",
			// 升级不自动扩大授权：新声明的 agent.command.run 仍未授予。
			grantedPermissions: ["agent.skills.control"],
			entryUrl: "astravia-plugin://demo/versions/2.0.0/dist/mf-manifest.json?v=2.0.0&reload=42",
			moduleFederation: { remoteName: "demo", expose: "./plugin" },
		});
		expect(installed.pendingVersion).toBeUndefined();
	});

	it("prunes removed permissions without granting new declarations on update", () => {
		const installed = createInstalledPluginFromManifest({
			manifest: { ...manifest, permissions: ["agent.command.run"] },
			previous: previousPlugin(),
			options: { source: "remote" },
			locales: {},
			themes: [],
			hostApiVersion: "2.0.0",
			rootPath: "C:/plugins/demo/versions/2.0.0",
			reloadToken: "1",
		});

		expect(installed.permissions).toEqual(["agent.command.run"]);
		expect(installed.grantedPermissions).toEqual([]);
	});
});

describe("readPluginManifestFromArchive", () => {
	it.each(["plugin.json", "demo/plugin.json"])("recognizes a Astravia package whose manifest is at %s", (path) => {
		const archive = new AdmZip();
		archive.addFile(path, Buffer.from(JSON.stringify(manifest)));

		expect(readPluginManifestFromArchive(archive.toBuffer())).toMatchObject({ id: "demo", version: "2.0.0" });
	});

	it("rejects an archive without an identifiable plugin manifest", () => {
		const archive = new AdmZip();
		archive.addFile("README.md", Buffer.from("not a plugin"));

		expect(() => readPluginManifestFromArchive(archive.toBuffer())).toThrow("plugin.json not found");
	});

	it("rejects an ambiguous nested package root", () => {
		const archive = new AdmZip();
		archive.addFile("demo/plugin.json", Buffer.from(JSON.stringify(manifest)));
		archive.addFile("other/readme.md", Buffer.from("unexpected second root"));

		expect(() => readPluginManifestFromArchive(archive.toBuffer())).toThrow("plugin.json not found");
	});
});

describe("readPluginLocales", () => {
	const logger = { warn: () => {} };

	function pluginDirWithLocales(files: Record<string, string>): string {
		const dir = mkdtempSync(join(tmpdir(), "plugin-locales-"));
		mkdirSync(join(dir, "locales"));
		for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, "locales", name), content);
		return dir;
	}

	it("带 UTF-8 BOM 的语言包照样能读，不会让整份 %key% 原样泄漏到界面", () => {
		// 编辑器另存为 UTF-8 with BOM 很常见；JSON.parse 不认 BOM，一旦整个文件被跳过，
		// 插件清单里的 %agent.designer.name% 就会原样渲染给用户。
		const dir = pluginDirWithLocales({
			"zh.json": `\uFEFF${JSON.stringify({ "agent.designer.name": "设计师" })}`,
		});

		expect(readPluginLocales(dir, logger)).toEqual({ zh: { "agent.designer.name": "设计师" } });
	});

	it("正常语言包按语言分组成扁平 key → 文案", () => {
		const dir = pluginDirWithLocales({
			"zh.json": JSON.stringify({ a: "甲" }),
			"en.json": JSON.stringify({ a: "A" }),
		});

		expect(readPluginLocales(dir, logger)).toEqual({ zh: { a: "甲" }, en: { a: "A" } });
	});

	it("非字符串值与损坏的 JSON 不会拖垮其他语言包", () => {
		const dir = pluginDirWithLocales({
			"zh.json": JSON.stringify({ a: "甲", bad: 1 }),
			"en.json": "{ not json",
		});

		expect(readPluginLocales(dir, logger)).toEqual({ zh: { a: "甲" } });
	});
});

describe("plugin color themes", () => {
	const created: string[] = [];
	const themePack: PluginManifest = {
		id: "theme-pack",
		name: "Theme pack",
		version: "1.0.0",
		pluginApiVersion: "^2.20.0",
		themes: [
			{ id: "nord", label: "Nord", path: "themes/nord.json" },
			{ id: "broken", label: "Broken", path: "themes/broken.json" },
		],
	};

	function writeThemePack(files: Record<string, unknown>): string {
		const dir = mkdtempSync(join(tmpdir(), "astravia-theme-pack-"));
		created.push(dir);
		mkdirSync(join(dir, "themes"));
		for (const [name, content] of Object.entries(files)) {
			writeFileSync(join(dir, "themes", name), JSON.stringify(content));
		}
		return dir;
	}

	afterEach(() => {
		for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
	});

	it("refuses to install a package whose theme file is invalid", () => {
		const dir = writeThemePack({
			"nord.json": { dark: { background: "#2e3440" } },
			"broken.json": { dark: { background: "url(https://example.com/a.png)" } },
		});
		expect(() => validatePluginPackageResources(dir, themePack)).toThrow("Invalid plugin theme themes/broken.json");
	});

	it("carries a theme's pairing along with its colors", () => {
		const dir = writeThemePack({ "nord.json": { dark: { background: "#2e3440" } } });
		const manifest: PluginManifest = {
			...themePack,
			themes: [{ id: "nord", label: "Nord", path: "themes/nord.json", pairing: { chat: "fjord" } }],
		};
		expect(readPluginThemes(dir, manifest, { warn: () => {} })).toEqual([
			{ id: "nord", label: "Nord", pairing: { chat: "fjord" }, dark: { background: "#2e3440" } },
		]);
	});

	it("keeps the readable themes of an installed plugin when one file went bad on disk", () => {
		const dir = writeThemePack({ "nord.json": { dark: { background: "#2e3440" } } });
		const warnings: string[] = [];
		const themes = readPluginThemes(dir, themePack, { warn: (message) => warnings.push(String(message)) });

		expect(themes).toEqual([{ id: "nord", label: "Nord", dark: { background: "#2e3440" } }]);
		expect(warnings).toEqual([expect.stringContaining("theme-pack/broken")]);

		const installed = createInstalledPluginFromManifest({
			manifest: themePack,
			locales: {},
			themes,
			hostApiVersion: "2.20.0",
			rootPath: dir,
			reloadToken: "1",
		});
		expect(installed.themes).toEqual(themes);
		expect(installed.entryUrl).toBeUndefined();
		expect(installed.moduleFederation).toBeUndefined();
	});
});

describe("plugin backgrounds and ornaments", () => {
	it("hands the renderer loadable image URLs with every default filled in", () => {
		const installed = createInstalledPluginFromManifest({
			manifest: {
				id: "decor",
				name: "Decor",
				version: "1.0.0",
				pluginApiVersion: "^2.20.0",
				backgrounds: [{ id: "snow", label: "Snow", image: "images/snow.svg", fit: "tile" }],
				ornaments: [{ id: "pine", label: "Pine", image: { light: "images/a.png", dark: "images/b.png" } }],
				appIcons: [{ id: "frost", label: "Frost", image: "icons/frost.png" }],
			},
			locales: {},
			themes: [],
			hostApiVersion: "2.20.0",
			rootPath: "/plugins/decor",
			reloadToken: "r1",
		});
		const url = (file: string) => `astravia-plugin://decor/versions/1.0.0/images/${file}?v=1.0.0&reload=r1`;

		expect(installed.backgrounds).toEqual([
			{
				id: "snow",
				label: "Snow",
				image: { light: url("snow.svg"), dark: url("snow.svg") },
				fit: "tile",
				opacity: 1,
				surfaces: ["new-session", "chat"],
			},
		]);
		expect(installed.ornaments).toEqual([
			{ id: "pine", label: "Pine", image: { light: url("a.png"), dark: url("b.png") }, width: 128, overlap: 0 },
		]);
		expect(installed.appIcons).toEqual([
			{
				id: "frost",
				label: "Frost",
				image: "astravia-plugin://decor/versions/1.0.0/icons/frost.png?v=1.0.0&reload=r1",
				path: "icons/frost.png",
			},
		]);
	});
});
