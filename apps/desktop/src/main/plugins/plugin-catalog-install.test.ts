import { existsSync, readFileSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import AdmZip from "adm-zip";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { InstalledPlugin, PluginManifest } from "../../preload/api-types/plugins.js";

const testPaths = vi.hoisted(() => {
	const root = `${process.cwd()}/.tmp-plugin-catalog-install-${process.pid}`;
	return { root, home: `${root}/home`, resources: `${root}/resources` };
});
const sendToRenderer = vi.hoisted(() => vi.fn());

vi.mock("@astravia/action-rpc", () => ({ getAstraviaHomePath: () => testPaths.home }));
vi.mock("electron", () => ({
	app: { isPackaged: true, resourcesPath: testPaths.resources },
	webContents: {
		getAllWebContents: () => [{ isDestroyed: () => false, send: sendToRenderer }],
	},
}));
vi.mock("../abilities/ability-ledger.js", () => ({
	isPluginBlocked: vi.fn(() => false),
	recordAbilityInstall: vi.fn(),
	removeAbilityLedgerEntry: vi.fn(),
}));
vi.mock("../credentials/desktop-credential-vault.js", () => ({ getDesktopCredentialVault: () => ({}) }));
vi.mock("../logger.js", () => ({
	getAppLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

import { isPluginBlocked, recordAbilityInstall } from "../abilities/ability-ledger.js";
import {
	applyPluginSetup,
	getInstalledPluginPackage,
	getPluginsBaseDir,
	installPluginFromArchive,
	installPluginFromPath,
	previewPluginPackage,
	setPluginEnabled,
	uninstallPlugin,
} from "./plugin-catalog.js";
import { writePluginPackage } from "./plugin-package-export.js";

const PLUGIN_ID = "install-activation-demo";
const originalResourcesPath = Object.getOwnPropertyDescriptor(process, "resourcesPath");

function manifest(version: string, overrides: Partial<PluginManifest> = {}): PluginManifest {
	return {
		id: PLUGIN_ID,
		name: `Demo ${version}`,
		version,
		pluginApiVersion: "^2.0.0",
		entry: "dist/mf-manifest.json",
		moduleFederation: { remoteName: "install_activation_demo", expose: "./plugin" },
		...overrides,
	};
}

/** 与用户手动安装的 zip 同构：根目录一个 plugin.json，外加打包产物。 */
function archive(version: string, overrides: Partial<PluginManifest> = {}): Buffer {
	const zip = new AdmZip();
	zip.addFile("plugin.json", Buffer.from(JSON.stringify(manifest(version, overrides))));
	zip.addFile("dist/mf-manifest.json", Buffer.from(JSON.stringify({ version })));
	return zip.toBuffer();
}

function activeEntryFile(plugin: InstalledPlugin): string {
	return readFileSync(join(plugin.rootPath, "dist/mf-manifest.json"), "utf-8");
}

beforeAll(async () => {
	Object.defineProperty(process, "resourcesPath", { configurable: true, value: testPaths.resources });
	await rm(testPaths.root, { recursive: true, force: true });
	await mkdir(join(testPaths.resources, "system-plugins"), { recursive: true });
	await mkdir(testPaths.home, { recursive: true });
});

beforeEach(() => {
	sendToRenderer.mockClear();
});

afterAll(async () => {
	await rm(testPaths.root, { recursive: true, force: true });
	if (originalResourcesPath) Object.defineProperty(process, "resourcesPath", originalResourcesPath);
	else Reflect.deleteProperty(process, "resourcesPath");
});

describe("installPluginFromArchive", () => {
	it("安装完成后只通知渲染进程重载目标插件", async () => {
		await installPluginFromArchive(archive("0.0.0"), { source: "archive" });

		expect(sendToRenderer).toHaveBeenCalledOnce();
		expect(sendToRenderer).toHaveBeenCalledWith("astravia:plugins:changed", { pluginIds: [PLUGIN_ID] });
	});

	it("从 .astraviapkg 路径安装，并继续兼容旧 .zip 插件包", async () => {
		const packagePath = join(testPaths.root, "install-activation-demo-0.0.0.astraviapkg");
		const legacyPath = join(testPaths.root, "install-activation-demo-0.0.0.zip");
		const invalidPath = join(testPaths.root, "plugin.tar");
		const bytes = archive("0.0.0");
		await Promise.all([writeFile(packagePath, bytes), writeFile(legacyPath, bytes), writeFile(invalidPath, bytes)]);

		await expect(installPluginFromPath(packagePath)).resolves.toMatchObject({ activeVersion: "0.0.0" });
		await expect(installPluginFromPath(legacyPath)).resolves.toMatchObject({ activeVersion: "0.0.0" });
		await expect(installPluginFromPath(invalidPath)).rejects.toThrow(".astraviapkg");
	});

	it("手动装了新版本 zip 之后，无需任何重载动作就加载新版本内容", async () => {
		const first = await installPluginFromArchive(archive("0.0.1"), { source: "archive", enable: true });
		expect(first.activeVersion).toBe("0.0.1");
		expect(activeEntryFile(first)).toContain("0.0.1");

		const upgraded = await installPluginFromArchive(archive("0.0.2"), { source: "archive" });

		expect(upgraded.version).toBe("0.0.2");
		expect(upgraded.activeVersion).toBe("0.0.2");
		expect(upgraded.pendingVersion).toBeUndefined();
		expect(activeEntryFile(upgraded)).toContain("0.0.2");
		// 资源 URL 必须指向新版本，并带上让渲染进程丢弃旧远端的 reload token。
		expect(upgraded.entryUrl).toContain("/versions/0.0.2/dist/mf-manifest.json");
		expect(upgraded.entryUrl).toContain("&reload=");
		expect(upgraded.name).toBe("Demo 0.0.2");
		// 启用状态等用户态跨升级保留。
		expect(upgraded.enabled).toBe(true);
		expect(existsSync(join(getPluginsBaseDir(), PLUGIN_ID, "versions", "0.0.1"))).toBe(true);
		expect(recordAbilityInstall).toHaveBeenLastCalledWith("plugin", PLUGIN_ID, "0.0.2");
	});

	it("升级带来的新权限与新命令声明不会被自动授予", async () => {
		const granted = await installPluginFromArchive(
			archive("0.1.0", { permissions: ["agent.skills.control"], commands: ["demo.run"] }),
			{ source: "archive", grantedPermissions: ["agent.skills.control"] },
		);
		expect(granted.grantedPermissions).toEqual(["agent.skills.control"]);

		const upgraded = await installPluginFromArchive(
			archive("0.2.0", {
				permissions: ["agent.skills.control", "agent.command.run"],
				commands: ["demo.run", "demo.build"],
			}),
			{ source: "archive" },
		);

		expect(upgraded.activeVersion).toBe("0.2.0");
		expect(upgraded.permissions).toEqual(["agent.skills.control", "agent.command.run"]);
		expect(upgraded.grantedPermissions).toEqual(["agent.skills.control"]);
		expect(upgraded.declaredCommands).toEqual(["demo.run", "demo.build"]);
		expect(upgraded.grantedCommandNames).toEqual([]);
	});

	it("被移除的权限与命令在升级后从授权集合中消失", async () => {
		const upgraded = await installPluginFromArchive(archive("0.3.0"), { source: "archive" });

		expect(upgraded.permissions).toEqual([]);
		expect(upgraded.grantedPermissions).toEqual([]);
		expect(upgraded.declaredCommands).toEqual([]);
		expect(upgraded.grantedCommandNames).toEqual([]);
	});
});

describe("插件包的授权预览与分享", () => {
	const permissions: PluginManifest["permissions"] = ["agent.skills.control"];

	it("预览只读取插件包，不安装，并给出本地化名称与包内图标", async () => {
		uninstallPlugin(PLUGIN_ID);
		const zip = new AdmZip(
			archive("1.0.0", { name: "%plugin.name%", icon: "icon.svg", permissions, commands: ["demo.run"] }),
		);
		zip.addFile("icon.svg", Buffer.from("<svg/>"));
		zip.addFile("locales/zh.json", Buffer.from(JSON.stringify({ "plugin.name": "示例插件" })));
		const packagePath = join(testPaths.root, "preview.astraviapkg");
		await writeFile(packagePath, zip.toBuffer());

		const preview = await previewPluginPackage(packagePath);

		expect(preview).toMatchObject({
			fileName: "preview.astraviapkg",
			id: PLUGIN_ID,
			version: "1.0.0",
			permissions,
			commands: ["demo.run"],
			locales: { zh: { "plugin.name": "示例插件" } },
			iconUrl: `data:image/svg+xml;base64,${Buffer.from("<svg/>").toString("base64")}`,
		});
		expect(preview.blocked).toBeUndefined();
		expect(preview.installed).toBeUndefined();
		expect(existsSync(join(getPluginsBaseDir(), PLUGIN_ID))).toBe(false);
	});

	it("预览之后被换掉的文件不会被安装", async () => {
		const packagePath = join(testPaths.root, "swapped.astraviapkg");
		await writeFile(packagePath, archive("1.0.0"));
		const preview = await previewPluginPackage(packagePath);
		await writeFile(packagePath, archive("1.0.0", { permissions }));

		await expect(installPluginFromPath(packagePath, { expectedSha256: preview.sha256 })).rejects.toThrow();
		expect(existsSync(join(getPluginsBaseDir(), PLUGIN_ID))).toBe(false);
	});

	it("接口版本不兼容的插件包在预览时就标为不可安装", async () => {
		const packagePath = join(testPaths.root, "incompatible.astraviapkg");
		await writeFile(packagePath, archive("1.0.0", { pluginApiVersion: "^99.0.0" }));

		expect((await previewPluginPackage(packagePath)).blocked).toBe("incompatible-api");
	});

	it("分享出的插件包可以在卸载后重新装上，内容不变且不带授权", async () => {
		await installPluginFromArchive(archive("1.1.0", { permissions }), {
			source: "archive",
			enable: true,
			grantedPermissions: permissions,
		});
		const { sourceDir, version } = getInstalledPluginPackage(PLUGIN_ID);
		expect(version).toBe("1.1.0");
		await writeFile(join(sourceDir, ".DS_Store"), "noise");
		const targetPath = join(testPaths.root, "shared.astraviapkg");
		await writePluginPackage({ pluginId: PLUGIN_ID, sourceDir, targetPath });
		expect(new AdmZip(targetPath).getEntries().map((entry) => entry.entryName)).toEqual([
			"dist/mf-manifest.json",
			"plugin.json",
		]);
		expect((await previewPluginPackage(targetPath)).installed).toMatchObject({
			version: "1.1.0",
			enabled: true,
			grantedPermissions: permissions,
		});

		uninstallPlugin(PLUGIN_ID);
		const reinstalled = await installPluginFromPath(targetPath);

		expect(activeEntryFile(reinstalled)).toContain("1.1.0");
		expect(reinstalled.enabled).toBe(false);
		expect(reinstalled.grantedPermissions).toEqual([]);
	});

	it("导出失败时保留原来的同名文件", async () => {
		const { sourceDir } = getInstalledPluginPackage(PLUGIN_ID);
		const targetPath = join(testPaths.root, "existing.astraviapkg");
		await writeFile(targetPath, "previous");
		await rm(join(sourceDir, "dist"), { recursive: true });

		await expect(writePluginPackage({ pluginId: PLUGIN_ID, sourceDir, targetPath })).rejects.toThrow("missing");

		expect(readFileSync(targetPath, "utf-8")).toBe("previous");
	});
});

describe("a plugin blocked by its marketplace", () => {
	it("cannot be enabled by either route, but can still be turned off", async () => {
		await installPluginFromArchive(archive("1.0.0"));
		vi.mocked(isPluginBlocked).mockReturnValue(true);
		try {
			const setup = { grantedPermissions: [], grantedCommands: [] };
			expect(() => setPluginEnabled(PLUGIN_ID, true)).toThrow(/blocked/);
			expect(() => applyPluginSetup(PLUGIN_ID, { enabled: true, ...setup })).toThrow(/blocked/);
			expect(setPluginEnabled(PLUGIN_ID, false).enabled).toBe(false);
		} finally {
			vi.mocked(isPluginBlocked).mockReturnValue(false);
			await uninstallPlugin(PLUGIN_ID);
		}
	});
});
