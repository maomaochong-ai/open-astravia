/**
 * 应用图标：id 持久化在 desktop-config 的 `appIconId`。设置页经 `setAppIconId` 进来，
 * 启动时 `applyAppIcon` 套用一次。
 *
 * 运行时只能换 Dock / 窗口图标；访达里 `.app` 文件的图标与安装包图标由打包决定，这里改不了。
 *
 * Windows 多一层：任务栏按钮的图标不只看 `BrowserWindow.setIcon`，还会看窗口绑定的
 * AppUserModelID 所指向的图标路径。固定项读的是快捷方式自己的 IconLocation，
 * 两者都不随 setIcon 变，所以换图标时要额外同步（见 windows-shortcuts）。
 */

import { basename, join } from "node:path";
import { app, BrowserWindow, type NativeImage, nativeImage } from "electron";
import {
	APP_ICON_DEFAULT,
	APP_USER_MODEL_ID,
	type AppIconId,
	appIconAssetDir,
	appIconFileSuffix,
	appIconIcoFile,
	normalizeAppIconId,
} from "../../shared/app-icon.js";
import { readAppIconIdSync, updateDesktopConfig } from "../config/desktop-config-store.js";
import { getAppLogger } from "../logger.js";
import { shortcutDirectories, stableAppIconPath, syncWindowsShortcutIcons } from "./windows-shortcuts.js";

export const APP_ICON_CHANGED_CHANNEL = "astravia:app-icon:changed";

const buildDir = app.isPackaged ? join(process.resourcesPath, "build") : join(process.cwd(), "build");

let currentId: AppIconId | undefined;
/** 本进程是否用 setIcon 覆盖过 Dock 图标。 */
let dockIconOverridden = false;

export function getAppIconId(): AppIconId {
	currentId ??= normalizeAppIconId(readAppIconIdSync());
	return currentId;
}

/** 出厂图标走打包默认（Dock 用 icon-dock.png，自带 824 本体与边距），返回 undefined 表示「用默认」。 */
function appIconImage(id: AppIconId): NativeImage | undefined {
	if (id === APP_ICON_DEFAULT) return undefined;
	// Dock / 任务栏都不会给 setIcon 的图片加遮罩，所以每个图标都按平台取好景：
	// macOS 用自带留白的 `-mac`，其余平台用自带圆角的 `-round`。
	const dir = appIconAssetDir(id);
	const image = nativeImage.createFromPath(join(buildDir, dir, `${id}${appIconFileSuffix(id)}.png`));
	return image.isEmpty() ? undefined : image;
}

/** 非 macOS 的窗口图标：创建窗口时用，选了非默认图标才覆盖。 */
export function getWindowIconOverride(): NativeImage | undefined {
	return process.platform === "darwin" ? undefined : appIconImage(getAppIconId());
}

/**
 * Windows 任务栏按钮的图标绑定。
 *
 * 光靠 `setIcon` 不够：任务栏按钮与固定项优先取 AppUserModelID 对应的图标路径。
 * 这里把当前选中图标的 .ico 指向稳定路径（与快捷方式同步的是同一份），
 * 窗口一创建就绑定上；换图标时重新绑一次即可。
 */
function bindWindowsTaskbarIcon(win: BrowserWindow): void {
	if (process.platform !== "win32" || win.isDestroyed()) return;
	// 只给 appIconPath：图标由同步好的稳定 .ico 提供，换图标后重新绑一次即可生效。
	win.setAppDetails({
		appId: APP_USER_MODEL_ID,
		appIconPath: stableAppIconPath(app.getPath("userData")),
		appIconIndex: 0,
	});
}

export function applyAppIcon(): void {
	const id = getAppIconId();
	const image = appIconImage(id);
	// 稳定 .ico 由调用方在套用前先落盘（见 `prepareWindowsAppIcon`）：任务栏按钮只认那个
	// 路径，若在它还是上一版时就绑定，重启后看到的就是旧图标。
	if (process.platform === "darwin") {
		if (image) {
			dockIconOverridden = true;
			app.dock?.setIcon(image);
		} else if (!app.isPackaged) {
			// 开发态没有我们的 .app 包，Dock 只能手动给图。
			app.dock?.setIcon(nativeImage.createFromPath(join(buildDir, "icon-dock.png")));
		} else if (dockIconOverridden) {
			// 出厂图标由系统按 Assets.car 绘制，不能自己 setIcon；从自定义切回时清掉覆盖。
			dockIconOverridden = false;
			app.dock?.setIcon(nativeImage.createEmpty());
		}
		return;
	}
	const fallback = nativeImage.createFromPath(join(buildDir, process.platform === "win32" ? "icon.ico" : "icon.png"));
	// Windows 任务栏图标最终回退到打包的 exe 图标；这里如果连 icon.ico 都加载成空，
	// 说明打包产物缺图标资源（`resources/build/icon.ico` 未落位），会显示 Electron 默认图标。
	if (fallback.isEmpty()) {
		getAppLogger("app-icon").warn("fallback window icon is empty", { platform: process.platform, buildDir });
	}
	for (const win of BrowserWindow.getAllWindows()) {
		if (win.isDestroyed()) continue;
		win.setIcon(image ?? fallback);
		// 任务栏按钮读的是 AppUserModelID 指向的图标，光 setIcon 改不了它。
		bindWindowsTaskbarIcon(win);
	}
}

/**
 * Windows 专用：把选中图标的 .ico 同步给固定项与桌面快捷方式。
 *
 * 失败只记日志：换图标不能因为某个快捷方式被占用而中断，用户下次切换会重试。
 */
async function syncWindowsShortcuts(id: AppIconId): Promise<void> {
	/*
	 * 只改「指向本安装包 exe」的快捷方式：开发态跑的是 electron.exe，而用户的任务栏固定
	 * 项指向已安装的 Astravia.exe。若不区分，在 dev 里换个图标就会静默改掉正式版的固定项
	 * 与桌面快捷方式——那不是用户点的那个应用的设置。
	 */
	const executables = app.isPackaged ? ["Astravia.exe"] : [basename(process.execPath)];
	try {
		await syncWindowsShortcutIcons({
			iconSourcePath: join(buildDir, appIconIcoFile(id)),
			userDataDir: app.getPath("userData"),
			appExecutables: executables,
			directories: shortcutDirectories(),
			log: (message) => getAppLogger("app-icon").info(message),
		});
	} catch (error) {
		getAppLogger("app-icon").warn("windows shortcut icon sync failed", { iconId: id, error: String(error) });
	}
}

/**
 * 启动阶段：把用户选中的图标先落成稳定 `.ico`，再由调用方 `applyAppIcon()` 绑定。
 * 分开两步是因为绑定是同步的，而写文件是异步的——先绑会指向上一版图标。
 */
export async function prepareWindowsAppIcon(): Promise<void> {
	if (process.platform !== "win32") return;
	await syncWindowsShortcuts(getAppIconId());
}

export async function setAppIconId(value: unknown): Promise<AppIconId> {
	const next = normalizeAppIconId(value);
	if (next === getAppIconId()) return next;
	currentId = next;
	// 先把选中图标落成稳定 .ico，再套用：任务栏按钮绑的是那个路径，
	// 反过来先绑定就会先指向上一版图标，要等下次切换才正。
	if (process.platform === "win32") await syncWindowsShortcuts(next);
	applyAppIcon();
	for (const win of BrowserWindow.getAllWindows()) {
		if (!win.isDestroyed()) win.webContents.send(APP_ICON_CHANGED_CHANNEL, next);
	}
	await updateDesktopConfig((config) => ({ ...config, appIconId: next }));
	return next;
}
