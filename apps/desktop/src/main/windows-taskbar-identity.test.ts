import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: {}, shell: {} }));
vi.mock("./logger.js", () => ({ getAppLogger: () => ({ info: vi.fn(), warn: vi.fn() }) }));

import { planShortcutRepair, resolveWindowsLauncher, WINDOWS_APP_USER_MODEL_ID } from "./windows-taskbar-identity";

const localAppData = "C:\\Users\\me\\AppData\\Local";
const defaultLauncher = `${localAppData}\\Programs\\Astravia\\Astravia.exe`;
const storeExecutable = `${localAppData}\\Astravia\\versions\\0.6.39\\Astravia.exe`;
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
		);
		expect(repaired).toMatchObject({
			target: defaultLauncher,
			icon: defaultLauncher,
			appUserModelId: WINDOWS_APP_USER_MODEL_ID,
		});
		expect(repaired && planShortcutRepair(repaired, installed)).toBeUndefined();
	});

	it("老安装器建的快捷方式补上应用标识", () => {
		expect(planShortcutRepair({ target: defaultLauncher }, installed)?.appUserModelId).toBe(
			WINDOWS_APP_USER_MODEL_ID,
		);
	});

	it("不碰其它程序的快捷方式", () => {
		expect(planShortcutRepair({ target: "C:\\Other\\versions\\1.0.0\\Astravia.exe" }, installed)).toBeUndefined();
		expect(planShortcutRepair({ target: "C:\\Windows\\explorer.exe" }, installed)).toBeUndefined();
		expect(planShortcutRepair({ target: "" }, installed)).toBeUndefined();
	});

	it("ZIP 解压运行的副本不接管安装版的快捷方式", () => {
		const portable = resolveWindowsLauncher(
			{ execPath: "E:\\Astravia\\versions\\0.6.39\\Astravia.exe", localAppData },
			existing("E:\\Astravia\\Astravia.exe", defaultLauncher),
		);
		if (!portable) throw new Error("launcher expected");
		expect(portable.path).toBe("E:\\Astravia\\Astravia.exe");
		expect(planShortcutRepair({ target: storeExecutable }, portable)).toBeUndefined();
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
