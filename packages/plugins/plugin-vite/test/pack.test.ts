import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { createAstraviaPluginPackage } from "../src/pack.js";

const temporaryDirectories: string[] = [];

interface FederationFixtureOptions {
	id: string;
	version: string;
	permissions?: string[];
	remoteEntryCode?: string;
}

afterEach(async () => {
	await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function createFederationFixture(options: FederationFixtureOptions): Promise<string> {
	const rootDir = await mkdtemp(join(fileURLToPath(new URL(".", import.meta.url)), "tmp-pack-"));
	temporaryDirectories.push(rootDir);
	await mkdir(join(rootDir, "dist", "assets"), { recursive: true });
	await writeFile(
		join(rootDir, "plugin.json"),
		JSON.stringify({
			id: options.id,
			name: options.id,
			version: options.version,
			pluginApiVersion: "^2.0.0",
			entry: "dist/mf-manifest.json",
			moduleFederation: { remoteName: options.id.replaceAll("-", "_"), expose: "./plugin" },
			permissions: options.permissions ?? [],
		}),
	);
	await writeFile(
		join(rootDir, "dist", "mf-manifest.json"),
		JSON.stringify({ metaData: { remoteEntry: { name: "remoteEntry.js" } } }),
	);
	await writeFile(join(rootDir, "dist", "remoteEntry.js"), options.remoteEntryCode ?? "export function activate() {}\n");
	return rootDir;
}

describe("createAstraviaPluginPackage", () => {
	it("packages the federation manifest and remote entry", async () => {
		const rootDir = await createFederationFixture({ id: "pack-test", version: "0.1.0" });
		await mkdir(join(rootDir, "locales"), { recursive: true });
		await writeFile(join(rootDir, "locales", "en.json"), JSON.stringify({ title: "Test" }));

		const result = await createAstraviaPluginPackage({ rootDir });

		expect(result.files.map((file) => file.archivePath)).toEqual([
			"dist/mf-manifest.json",
			"dist/remoteEntry.js",
			"locales/en.json",
			"plugin.json",
		]);
		expect(result.outputPath).toBe(join(rootDir, "release", "pack-test-0.1.0.astraviapkg"));
	});

	it("packages a theme pack that has no code, and refuses a broken theme file", async () => {
		const rootDir = await mkdtemp(join(fileURLToPath(new URL(".", import.meta.url)), "tmp-pack-"));
		temporaryDirectories.push(rootDir);
		await mkdir(join(rootDir, "themes"), { recursive: true });
		await writeFile(
			join(rootDir, "plugin.json"),
			JSON.stringify({
				id: "theme-pack",
				name: "Theme pack",
				version: "0.1.0",
				pluginApiVersion: "^2.20.0",
				themes: [{ id: "nord", label: "Nord", path: "themes/nord.json" }],
			}),
		);
		await writeFile(join(rootDir, "themes", "nord.json"), JSON.stringify({ dark: { background: "#2e3440" } }));

		const result = await createAstraviaPluginPackage({ rootDir });
		expect(result.files.map((file) => file.archivePath)).toEqual(["plugin.json", "themes/nord.json"]);

		await writeFile(join(rootDir, "themes", "nord.json"), JSON.stringify({ dark: { backgroud: "#2e3440" } }));
		await expect(createAstraviaPluginPackage({ rootDir })).rejects.toThrow("Invalid plugin theme themes/nord.json");
	});

	it("packages an app icon, and refuses one the Dock would stretch", async () => {
		const rootDir = await mkdtemp(join(fileURLToPath(new URL(".", import.meta.url)), "tmp-pack-"));
		temporaryDirectories.push(rootDir);
		await mkdir(join(rootDir, "icons"), { recursive: true });
		await writeFile(
			join(rootDir, "plugin.json"),
			JSON.stringify({
				id: "icon-pack",
				name: "Icon pack",
				version: "0.1.0",
				pluginApiVersion: "^2.25.0",
				appIcons: [{ id: "frost", label: "Frost", image: "icons/frost.png" }],
			}),
		);
		const pngHeader = (width: number, height: number) => {
			const header = Buffer.alloc(24);
			Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header);
			header.writeUInt32BE(width, 16);
			header.writeUInt32BE(height, 20);
			return header;
		};
		await writeFile(join(rootDir, "icons", "frost.png"), pngHeader(1024, 1024));
		const result = await createAstraviaPluginPackage({ rootDir });
		expect(result.files.map((file) => file.archivePath)).toEqual(["icons/frost.png", "plugin.json"]);

		await writeFile(join(rootDir, "icons", "frost.png"), pngHeader(1024, 600));
		await expect(createAstraviaPluginPackage({ rootDir })).rejects.toThrow("icons/frost.png: must be square");
	});

	it("packages ability details and presentation files", async () => {
		const rootDir = await createFederationFixture({ id: "ability-detail-test", version: "0.1.0" });
		await mkdir(join(rootDir, "presentation"), { recursive: true });
		await writeFile(join(rootDir, "presentation", "README.md"), "# Ability detail\n");
		await writeFile(
			join(rootDir, "ability.json"),
			JSON.stringify({
				schemaVersion: 1,
				type: "plugin",
				slug: "ability-detail-test",
				version: "0.1.0",
				detail: { blocks: [{ type: "markdown", path: "presentation/README.md" }] },
			}),
		);

		const result = await createAstraviaPluginPackage({ rootDir });

		expect(result.files.map((file) => file.archivePath)).toEqual([
			"ability.json",
			"dist/mf-manifest.json",
			"dist/remoteEntry.js",
			"plugin.json",
			"presentation/README.md",
		]);
	});

	it("writes a stable npm archive after validating package and plugin identity", async () => {
		const rootDir = await createFederationFixture({ id: "npm-pack-test", version: "0.2.0" });
		await writeFile(
			join(rootDir, "package.json"),
			JSON.stringify({
				name: "@example/astravia-plugin-npm-pack-test",
				version: "0.2.0",
				astravia: {
					schemaVersion: 1,
					type: "desktop-plugin",
					pluginId: "npm-pack-test",
					archive: "release/astravia-plugin.astraviapkg",
				},
			}),
		);

		const result = await createAstraviaPluginPackage({ rootDir, npmArchive: true });

		expect(result.npmOutputPath).toBe(join(rootDir, "release", "astravia-plugin.astraviapkg"));
		expect(await readFile(result.npmOutputPath!)).toEqual(await readFile(result.outputPath));
	});

	it("rejects npm package identity drift", async () => {
		const rootDir = await createFederationFixture({ id: "identity-test", version: "1.0.0" });
		await writeFile(
			join(rootDir, "package.json"),
			JSON.stringify({
				name: "@example/identity-test",
				version: "1.0.1",
				astravia: {
					schemaVersion: 1,
					type: "desktop-plugin",
					pluginId: "identity-test",
					archive: "release/astravia-plugin.astraviapkg",
				},
			}),
		);

		await expect(createAstraviaPluginPackage({ rootDir, npmArchive: true })).rejects.toThrow(
			"must match plugin version",
		);
	});

	it("rejects a runtime capability whose permission is missing before writing an archive", async () => {
		const rootDir = await createFederationFixture({
			id: "permission-test",
			version: "1.0.0",
			permissions: ["agent.systemPrompt.write"],
			remoteEntryCode:
				'export function activate(ctx) { ctx.agent.registerSystemPromptProvider({ handler: () => [{ type: "setToolEnabled", toolName: "write", enabled: false }] }); }\n',
		});

		await expect(createAstraviaPluginPackage({ rootDir })).rejects.toThrow('requires "agent.tools.control"');
		await expect(readFile(join(rootDir, "release", "permission-test-1.0.0.astraviapkg"))).rejects.toThrow();
	});
});
