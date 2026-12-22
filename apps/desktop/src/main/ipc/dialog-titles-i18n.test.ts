import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ASTRAVIA_HOME_ENV } from "@astravia/action-rpc";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// 语言偏好走真实的桌面配置（临时 ASTRAVIA_HOME），文案走真实的 mainT；
// 只替换 Electron 这个进程外边界，记录原生对话框收到的参数。
const electron = vi.hoisted(() => ({
	handlers: new Map<string, (...args: unknown[]) => unknown>(),
	openOptions: [] as unknown[],
	saveOptions: [] as unknown[],
}));

vi.mock("electron", () => ({
	app: { getSystemLocale: () => "en-US", getLocale: () => "en-US" },
	ipcMain: {
		handle: (channel: string, handler: (...args: unknown[]) => unknown) => electron.handlers.set(channel, handler),
		removeHandler: (channel: string) => electron.handlers.delete(channel),
	},
	dialog: {
		showOpenDialog: async (options: unknown) => {
			electron.openOptions.push(options);
			return { canceled: true, filePaths: [] };
		},
		showSaveDialog: async (options: unknown) => {
			electron.saveOptions.push(options);
			return { canceled: true, filePath: undefined };
		},
	},
}));

// Linux 上选文件夹会先试 XDG portal，那是进程外的系统对话框。测试里让它失败，
// 让所有平台都落到同一个 Electron 分支（portal 成功时会直接返回，不碰标题）。
vi.mock("./linux-portal-dialog.js", () => ({
	selectFoldersWithLinuxPortal: async () => {
		throw new Error("portal unavailable in tests");
	},
}));

const HAN = /[\u4e00-\u9fff]/;
const roots: string[] = [];
const previousHome = process.env[ASTRAVIA_HOME_ENV];

async function register(language: "en" | "zh") {
	const home = mkdtempSync(join(tmpdir(), "astravia-dialog-i18n-"));
	roots.push(home);
	writeFileSync(join(home, "desktop-config.json"), JSON.stringify({ language }), "utf8");
	process.env[ASTRAVIA_HOME_ENV] = home;
	vi.resetModules();
	electron.handlers.clear();
	electron.openOptions.length = 0;
	electron.saveOptions.length = 0;
	const { initAppLanguage } = await import("../i18n/index.js");
	initAppLanguage();
	const { registerDialogIpc } = await import("./dialog.js");
	registerDialogIpc();
	return {
		openFileContents: (options: unknown) =>
			electron.handlers.get("astravia:dialog:open-file-contents")?.({}, options),
		saveHtml: () => electron.handlers.get("astravia:dialog:save-html")?.({}, "chat.html", "<p>x</p>"),
		selectImages: () => electron.handlers.get("astravia:dialog:select-images")?.({}),
		selectProjectFolder: () => electron.handlers.get("astravia:dialog:select-folder")?.({}),
		selectFolders: () => electron.handlers.get("astravia:dialog:select-folders")?.({}),
		saveData: () => electron.handlers.get("astravia:dialog:save-data")?.({}, "report.csv", "a,b"),
	};
}

// logger.ts 在加载时就确定日志目录，所以热身之前必须先把 ASTRAVIA_HOME 指到临时目录；
// 首次 import 还要转译整个对话框模块图，放在 beforeAll 里不占用例自己的超时。
beforeAll(async () => {
	const warmupHome = mkdtempSync(join(tmpdir(), "astravia-dialog-i18n-warmup-"));
	roots.push(warmupHome);
	process.env[ASTRAVIA_HOME_ENV] = warmupHome;
	await import("../i18n/index.js");
	await import("./dialog.js");
}, 60_000);

afterAll(() => {
	if (previousHome === undefined) delete process.env[ASTRAVIA_HOME_ENV];
	else process.env[ASTRAVIA_HOME_ENV] = previousHome;
	for (const root of roots) rmSync(root, { recursive: true, force: true });
});

describe("native dialog titles follow the app language", () => {
	it("titles the open-file-contents picker in English when the caller gives no title", async () => {
		const dialogs = await register("en");

		await dialogs.openFileContents({});
		await dialogs.openFileContents({ title: "   " });

		expect(electron.openOptions).toEqual([
			{ properties: ["openFile"], title: "Select File" },
			{ properties: ["openFile"], title: "Select File" },
		]);
	});

	it("keeps a title provided by the caller", async () => {
		const dialogs = await register("en");

		await dialogs.openFileContents({ title: "Import Backup" });

		expect(electron.openOptions).toEqual([{ properties: ["openFile"], title: "Import Backup" }]);
	});

	it("titles the HTML export save dialog in English", async () => {
		const dialogs = await register("en");

		await dialogs.saveHtml();

		expect(electron.saveOptions).toEqual([
			{
				title: "Export Conversation as HTML",
				defaultPath: "chat.html",
				filters: [{ name: "HTML", extensions: ["html"] }],
			},
		]);
		expect(JSON.stringify(electron.saveOptions)).not.toMatch(HAN);
	});

	it("keeps the Chinese titles when the app language is Chinese", async () => {
		const dialogs = await register("zh");

		await dialogs.openFileContents({});
		await dialogs.saveHtml();

		expect(electron.openOptions).toEqual([{ properties: ["openFile"], title: "选择文件" }]);
		expect(electron.saveOptions).toEqual([
			{
				title: "导出会话 HTML",
				defaultPath: "chat.html",
				filters: [{ name: "HTML", extensions: ["html"] }],
			},
		]);
	});

	it("titles the image, project folder and folder pickers in English", async () => {
		const dialogs = await register("en");

		await dialogs.selectImages();
		await dialogs.selectProjectFolder();
		await dialogs.selectFolders();

		expect(electron.openOptions.map((options) => (options as { title: string }).title)).toEqual([
			"Select Images",
			"Select Project Folder",
			"Select Folders",
		]);
		expect(JSON.stringify(electron.openOptions)).not.toMatch(HAN);
	});

	it("titles the generic save dialog in English", async () => {
		const dialogs = await register("en");

		await dialogs.saveData();

		expect(electron.saveOptions).toEqual([
			{ title: "Save File", defaultPath: "report.csv", filters: [{ name: "CSV", extensions: ["csv"] }] },
		]);
	});

	it("keeps the Chinese titles for those pickers when the app language is Chinese", async () => {
		const dialogs = await register("zh");

		await dialogs.selectImages();
		await dialogs.selectProjectFolder();
		await dialogs.selectFolders();
		await dialogs.saveData();

		expect(electron.openOptions.map((options) => (options as { title: string }).title)).toEqual([
			"选择图片",
			"选择项目文件夹",
			"选择文件夹",
		]);
		expect((electron.saveOptions[0] as { title: string }).title).toBe("保存文件");
	});
});
