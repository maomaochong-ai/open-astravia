import { readFileSync } from "node:fs";
import { join, win32 } from "node:path";
import type { ShortcutDetails } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const launcherFiles = vi.hoisted(() => new Set<string>());
const windows = vi.hoisted(() => ({
	appIcon: "default",
	/** 完整路径 → 快捷方式内容。 */
	shortcuts: new Map<string, ShortcutDetails>(),
	/** readShortcutLink 读过的路径，按调用顺序。 */
	reads: [] as string[],
	iconFiles: [] as string[],
	onWindowCreated: undefined as ((event: unknown, window: unknown) => void) | undefined,
	open: [] as Array<{ isDestroyed(): boolean; setAppDetails(details: { appIconPath?: string }): void }>,
}));

vi.mock("electron", () => ({
	app: {
		isPackaged: true,
		getPath: (name: string) => (name === "desktop" ? "C:\\Users\\me\\Desktop" : "C:\\Users\\me\\AppData\\Roaming"),
		setAppUserModelId: vi.fn(),
		on: (_event: string, listener: typeof windows.onWindowCreated) => {
			windows.onWindowCreated = listener;
		},
	},
	BrowserWindow: { getAllWindows: () => windows.open },
	shell: {
		readShortcutLink: (path: string) => {
			windows.reads.push(path);
			const shortcut = windows.shortcuts.get(path);
			if (!shortcut) throw new Error("not found");
			return shortcut;
		},
		writeShortcutLink: (path: string, _operation: string, details: ShortcutDetails) => {
			windows.shortcuts.set(path, { ...windows.shortcuts.get(path), ...details });
			return true;
		},
	},
}));
vi.mock("node:fs", async (original) => ({
	...(await original<typeof import("node:fs")>()),
	existsSync: (path: string) => launcherFiles.has(path),
}));
vi.mock("node:fs/promises", () => ({
	readdir: async (directory: string) =>
		[...windows.shortcuts.keys()]
			.filter((path) => win32.dirname(path) === directory)
			.map((path) => win32.basename(path)),
}));
vi.mock("./app-icon/app-icon-service.js", () => ({
	getAppIconId: () => windows.appIcon,
	getAppIconFileKey: () => windows.appIcon,
	getWindowIconOverride: () => (windows.appIcon === "default" ? undefined : { id: windows.appIcon }),
	getWindowIconOverridePath: () => undefined,
}));
vi.mock("./app-icon/windows-icon-file.js", () => ({
	writeIconFile: (path: string) => windows.iconFiles.push(path),
}));
vi.mock("./logger.js", () => ({ getAppLogger: () => ({ info: vi.fn(), warn: vi.fn() }) }));

import {
	initWindowsTaskbarIdentity,
	planShortcutRepair,
	resolveWindowsLauncher,
	type ShortcutIcon,
	WINDOWS_APP_USER_MODEL_ID,
} from "./windows-taskbar-identity";

const localAppData = "C:\\Users\\me\\AppData\\Local";
const defaultLauncher = `${localAppData}\\Programs\\Astravia\\Astravia.exe`;
const storeExecutable = `${localAppData}\\Astravia\\versions\\0.6.39\\Astravia.exe`;
const iconDirectory = `${localAppData}\\Astravia\\icons`;
const factoryIcon: ShortcutIcon = { directory: iconDirectory };
const existing =
	(...paths: string[]) =>
	(path: string) =>
		paths.includes(path);

describe("resolveWindowsLauncher", () => {
	it("首次安装后运行：用安装目录里的启动器", () => {
		const launcher = resolveWindowsLauncher(
			{ execPath: `${localAppData}\\Programs\\Astravia\\versions\\0.6.39\\Astravia.exe`, localAppData },
			existing(defaultLauncher),
		);
		expect(launcher?.path).toBe(defaultLauncher);
	});

	it("后台更新后运行：从开始菜单找回用户自选的安装目录", () => {
		const custom = "D:\\软件\\Astravia\\Astravia.exe";
		const launcher = resolveWindowsLauncher(
			{ execPath: storeExecutable, localAppData, startMenuTarget: custom },
			existing(custom),
		);
		expect(launcher?.path).toBe(custom);
	});

	it("后台更新后没有开始菜单项：回落到默认安装目录，也没有则放弃", () => {
		const paths = { execPath: storeExecutable, localAppData };
		expect(resolveWindowsLauncher(paths, existing(defaultLauncher))?.path).toBe(defaultLauncher);
		expect(resolveWindowsLauncher(paths, existing())).toBeUndefined();
	});

	it("开始菜单项指向版本目录时不把它当启动器", () => {
		const launcher = resolveWindowsLauncher(
			{ execPath: storeExecutable, localAppData, startMenuTarget: storeExecutable },
			existing(storeExecutable, defaultLauncher),
		);
		expect(launcher?.path).toBe(defaultLauncher);
	});
});

describe("planShortcutRepair", () => {
	const installed = resolveWindowsLauncher({ execPath: storeExecutable, localAppData }, existing(defaultLauncher));
	if (!installed) throw new Error("launcher expected");

	it("固定到旧版本目录的快捷方式改指启动器，修正后不再重复改写", () => {
		const repaired = planShortcutRepair(
			{ target: `${localAppData.toLowerCase()}\\astravia\\versions\\0.6.30\\astravia.exe` },
			installed,
			factoryIcon,
		);
		expect(repaired).toMatchObject({
			target: defaultLauncher,
			icon: defaultLauncher,
			appUserModelId: WINDOWS_APP_USER_MODEL_ID,
		});
		expect(repaired && planShortcutRepair(repaired, installed, factoryIcon)).toBeUndefined();
	});

	it("老安装器建的快捷方式补上应用标识", () => {
		expect(planShortcutRepair({ target: defaultLauncher }, installed, factoryIcon)?.appUserModelId).toBe(
			WINDOWS_APP_USER_MODEL_ID,
		);
	});

	it("不碰其它程序的快捷方式", () => {
		expect(
			planShortcutRepair({ target: "C:\\Other\\versions\\1.0.0\\Astravia.exe" }, installed, factoryIcon),
		).toBeUndefined();
		expect(planShortcutRepair({ target: "C:\\Windows\\explorer.exe" }, installed, factoryIcon)).toBeUndefined();
		expect(planShortcutRepair({ target: "" }, installed, factoryIcon)).toBeUndefined();
	});

	it("ZIP 解压运行的副本不接管安装版的快捷方式", () => {
		const portable = resolveWindowsLauncher(
			{ execPath: "E:\\Astravia\\versions\\0.6.39\\Astravia.exe", localAppData },
			existing("E:\\Astravia\\Astravia.exe", defaultLauncher),
		);
		if (!portable) throw new Error("launcher expected");
		expect(portable.path).toBe("E:\\Astravia\\Astravia.exe");
		expect(planShortcutRepair({ target: storeExecutable }, portable, factoryIcon)).toBeUndefined();
	});
});

describe("快捷方式跟随应用图标", () => {
	const pinned =
		"C:\\Users\\me\\AppData\\Roaming\\Microsoft\\Internet Explorer\\Quick Launch\\User Pinned\\TaskBar\\Astravia.lnk";
	const desktop = "C:\\Users\\me\\Desktop\\Astravia.lnk";
	const icons = () => [pinned, desktop].map((path) => windows.shortcuts.get(path)?.icon);

	function start() {
		const identity = initWindowsTaskbarIdentity();
		if (!identity) throw new Error("identity expected");
		return identity;
	}

	beforeEach(() => {
		vi.stubGlobal("process", {
			...process,
			platform: "win32",
			execPath: "E:\\Astravia\\versions\\0.6.50\\Astravia.exe",
			env: { LOCALAPPDATA: localAppData },
		});
		launcherFiles.add("E:\\Astravia\\Astravia.exe");
		windows.appIcon = "default";
		windows.open.length = 0;
		windows.iconFiles.length = 0;
		windows.shortcuts.clear();
		windows.reads.length = 0;
		for (const path of [pinned, desktop]) {
			windows.shortcuts.set(path, {
				target: "E:\\Astravia\\Astravia.exe",
				appUserModelId: WINDOWS_APP_USER_MODEL_ID,
				icon: "",
			});
		}
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		launcherFiles.clear();
	});

	it("换图标后任务栏固定项、桌面快捷方式与已开窗口一起换，换回默认后一起还原", async () => {
		const identity = start();
		let windowIcon: string | undefined;
		const window = {
			isDestroyed: () => false,
			setAppDetails: (details: { appIconPath?: string }) => {
				windowIcon = details.appIconPath;
			},
		};
		windows.onWindowCreated?.({}, window);
		windows.open.push(window);
		expect(windowIcon).toBe("E:\\Astravia\\Astravia.exe");

		windows.appIcon = "mini";
		await identity.sync();
		const mini = `${iconDirectory}\\mini.ico`;
		expect(windows.iconFiles).toEqual([mini]);
		expect(icons()).toEqual([mini, mini]);
		expect(windowIcon).toBe(mini);

		windows.appIcon = "default";
		await identity.sync();
		expect(icons()).toEqual(["E:\\Astravia\\Astravia.exe", "E:\\Astravia\\Astravia.exe"]);
		expect(windowIcon).toBe("E:\\Astravia\\Astravia.exe");
	});

	it("任务栏上固定了其它程序时，不读取它们的快捷方式", async () => {
		const pinnedDir = win32.dirname(pinned);
		const oldElectronPin = `${pinnedDir}\\Electron.lnk`;
		const foreignPins = [`${pinnedDir}\\WeChat.lnk`, `${pinnedDir}\\Microsoft Edge.lnk`];
		windows.shortcuts.set(oldElectronPin, { target: "E:\\Astravia\\versions\\0.6.30\\Astravia.exe" });
		for (const path of foreignPins) windows.shortcuts.set(path, { target: "C:\\Other\\app.exe" });

		await start().sync();

		expect(windows.reads.filter((path) => foreignPins.includes(path))).toEqual([]);
		expect(windows.reads).toContain(pinned);
		expect(windows.shortcuts.get(oldElectronPin)).toMatchObject({
			target: "E:\\Astravia\\Astravia.exe",
			appUserModelId: WINDOWS_APP_USER_MODEL_ID,
		});
	});

	it("连续换图标时以最后一次为准", async () => {
		const identity = start();
		windows.appIcon = "mini";
		const first = identity.sync();
		windows.appIcon = "rabbit";
		await Promise.all([first, identity.sync()]);
		expect(icons()).toEqual([`${iconDirectory}\\rabbit.ico`, `${iconDirectory}\\rabbit.ico`]);
	});

	it("用默认图标时，不覆盖用户自己在快捷方式属性里换的图标", async () => {
		const own = "D:\\我的图标\\v.ico";
		windows.shortcuts.set(desktop, {
			target: "E:\\Astravia\\Astravia.exe",
			appUserModelId: WINDOWS_APP_USER_MODEL_ID,
			icon: own,
		});
		await start().sync();
		expect(windows.shortcuts.get(desktop)?.icon).toBe(own);
	});
});

it("安装包、安装器与运行时使用同一个应用标识", () => {
	const root = join(import.meta.dirname, "..", "..");
	expect(readFileSync(join(root, "scripts", "prepare-pack.js"), "utf8")).toContain(
		`appId: "${WINDOWS_APP_USER_MODEL_ID}"`,
	);
	const installer = readFileSync(join(root, "build", "installer.iss"), "utf8");
	expect(installer).toContain(`#define AppUserModelId "${WINDOWS_APP_USER_MODEL_ID}"`);
	expect(installer.match(/AppUserModelID: "\{#AppUserModelId\}"/g)).toHaveLength(2);
});
