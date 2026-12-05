// Windows 任务栏身份：真正运行的是 versions/<版本>/Astravia.exe，默认情况下用户从任务栏「固定」
// 会固定到这个带版本号的 exe，更新后它会打开旧版或失效。这里声明统一的 AppUserModelID，
// 让窗口告诉系统「固定时请用稳定启动器」，并修正已经固定到版本目录的快捷方式。

import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { win32 } from "node:path";
import { app, type ShortcutDetails, shell } from "electron";
import { getAppLogger } from "./logger.js";

/** 与 scripts/prepare-pack.js 的 appId、build/installer.iss 的 AppUserModelId 保持一致。 */
export const WINDOWS_APP_USER_MODEL_ID = "com.astravia.desktop";

const EXECUTABLE_NAME = "Astravia.exe";

export interface WindowsInstallPaths {
	execPath: string;
	localAppData: string;
	/** 开始菜单快捷方式指向的程序；安装目录可由用户自选，后台更新后只有它还记得位置。 */
	startMenuTarget?: string;
}

export interface WindowsLauncher {
	path: string;
	/** 这些目录下的 <版本>\Astravia.exe 都由该启动器负责打开。 */
	versionRoots: string[];
}

function samePath(left: string, right: string): boolean {
	return win32.normalize(left).toLowerCase() === win32.normalize(right).toLowerCase();
}

function isVersionedExecutable(path: string, versionRoots: readonly string[]): boolean {
	return (
		win32.basename(path).toLowerCase() === EXECUTABLE_NAME.toLowerCase() &&
		versionRoots.some((root) => samePath(win32.dirname(win32.dirname(path)), root))
	);
}

export function resolveWindowsLauncher(
	paths: WindowsInstallPaths,
	fileExists: (path: string) => boolean = existsSync,
): WindowsLauncher | undefined {
	const runningVersionsRoot = win32.dirname(win32.dirname(paths.execPath));
	if (win32.basename(runningVersionsRoot).toLowerCase() !== "versions") return undefined;

	const storeVersionsRoot = win32.join(paths.localAppData, "Astravia", "versions");
	const installed = [
		paths.startMenuTarget,
		win32.join(paths.localAppData, "Programs", "Astravia", EXECUTABLE_NAME),
	].find(
		(candidate): candidate is string =>
			candidate !== undefined &&
			win32.basename(candidate).toLowerCase() === EXECUTABLE_NAME.toLowerCase() &&
			// 开始菜单项本身也可能指向版本目录，那不是启动器。
			win32.basename(win32.dirname(win32.dirname(candidate))).toLowerCase() !== "versions" &&
			fileExists(candidate),
	);
	const sibling = win32.join(win32.dirname(runningVersionsRoot), EXECUTABLE_NAME);
	const path = fileExists(sibling)
		? sibling
		: samePath(runningVersionsRoot, storeVersionsRoot)
			? installed
			: undefined;
	if (!path) return undefined;

	const versionRoots = [win32.join(win32.dirname(path), "versions")];
	// 后台更新目录属于安装版；从 ZIP 解压运行的副本不能接管它的快捷方式。
	if (installed && samePath(path, installed)) versionRoots.push(storeVersionsRoot);
	return { path, versionRoots };
}

/** 需要修正时返回要写回的字段；与 Astravia 无关或已经正确的快捷方式返回 undefined。 */
export function planShortcutRepair(
	shortcut: Pick<ShortcutDetails, "target" | "appUserModelId">,
	launcher: WindowsLauncher,
): ShortcutDetails | undefined {
	const pointsToLauncher = samePath(shortcut.target, launcher.path);
	if (!pointsToLauncher && !isVersionedExecutable(shortcut.target, launcher.versionRoots)) return undefined;
	if (pointsToLauncher && shortcut.appUserModelId === WINDOWS_APP_USER_MODEL_ID) return undefined;
	return {
		target: launcher.path,
		cwd: win32.dirname(launcher.path),
		icon: launcher.path,
		iconIndex: 0,
		appUserModelId: WINDOWS_APP_USER_MODEL_ID,
	};
}

function readShortcutTarget(path: string): string | undefined {
	try {
		return shell.readShortcutLink(path).target || undefined;
	} catch {
		return undefined;
	}
}

async function repairShortcutsIn(directory: string, namePattern: RegExp, launcher: WindowsLauncher): Promise<void> {
	const log = getAppLogger("windows-taskbar");
	const names = await readdir(directory).catch(() => []);
	for (const name of names) {
		if (!namePattern.test(name)) continue;
		const shortcutPath = win32.join(directory, name);
		try {
			const repair = planShortcutRepair(shell.readShortcutLink(shortcutPath), launcher);
			if (!repair) continue;
			const updated = shell.writeShortcutLink(shortcutPath, "update", repair);
			log.info("shortcut repair", { shortcutPath, updated });
		} catch (error) {
			log.warn("shortcut repair failed", { shortcutPath, error });
		}
	}
}

/** 必须在创建任何窗口之前调用；非 Windows 安装包返回 undefined。 */
export function initWindowsTaskbarIdentity(): { repairShortcuts(): Promise<void> } | undefined {
	const localAppData = process.env.LOCALAPPDATA;
	if (process.platform !== "win32" || !app.isPackaged || !localAppData) return undefined;

	const startMenuDir = win32.join(
		app.getPath("appData"),
		"Microsoft",
		"Windows",
		"Start Menu",
		"Programs",
		"Astravia",
	);
	const launcher = resolveWindowsLauncher({
		execPath: process.execPath,
		localAppData,
		startMenuTarget: readShortcutTarget(win32.join(startMenuDir, "Astravia.lnk")),
	});
	app.setAppUserModelId(WINDOWS_APP_USER_MODEL_ID);
	if (!launcher) return undefined;

	app.on("browser-window-created", (_event, window) => {
		window.setAppDetails({
			appId: WINDOWS_APP_USER_MODEL_ID,
			appIconPath: launcher.path,
			appIconIndex: 0,
			relaunchCommand: `"${launcher.path}"`,
			relaunchDisplayName: "Astravia",
		});
	});

	return {
		async repairShortcuts() {
			const pinnedDir = win32.join(
				app.getPath("appData"),
				"Microsoft",
				"Internet Explorer",
				"Quick Launch",
				"User Pinned",
				"TaskBar",
			);
			// 旧版本固定出来的快捷方式可能叫 Electron.lnk，任务栏目录不能按名字筛。
			await repairShortcutsIn(pinnedDir, /\.lnk$/i, launcher);
			await repairShortcutsIn(startMenuDir, /\.lnk$/i, launcher);
			await repairShortcutsIn(app.getPath("desktop"), /astravia.*\.lnk$/i, launcher);
		},
	};
}
