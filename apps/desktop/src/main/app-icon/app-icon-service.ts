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

import { existsSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { app, BrowserWindow, type NativeImage, nativeImage, systemPreferences } from "electron";
import {
	APP_ICON_DEFAULT,
	type AppIconChoice,
	type AppIconId,
	appIconAssetDir,
	appIconFileSuffix,
	appIconIcoFile,
	isPluginAppIconId,
	normalizeAppIconChoice,
	type PluginAppIconId,
	resolveAppUserModelId,
} from "../../shared/app-icon.js";
import { readAppIconIdSync, updateDesktopConfig } from "../config/desktop-config-store.js";
import { getAppLogger } from "../logger.js";
import { pluginAppIconAssetPath, removePluginAppIconAsset, writePluginAppIconAsset } from "./plugin-app-icon-asset.js";
import { writeIconFile } from "./windows-icon-file.js";
import {
	ensureStableAppIcon,
	shortcutDirectories,
	stableAppIconPath,
	syncWindowsShortcutIcons,
} from "./windows-shortcuts.js";

export const APP_ICON_CHANGED_CHANNEL = "astravia:app-icon:changed";

// 与 native/dock-tile/AstraviaDockTilePlugin.swift 的约定，改名要两边一起改。
const DOCK_TILE_ICON_KEY = "DockTileIcon";
const DOCK_TILE_ICON_FILE_KEY = "DockTileIconFile";
const DOCK_TILE_ICON_CHANGED = "com.astravia.desktop.DockTileIconChanged";

const buildDir = app.isPackaged ? join(process.resourcesPath, "build") : join(process.cwd(), "build");

let currentId: AppIconChoice | undefined;

export function getAppIconId(): AppIconChoice {
	currentId ??= normalizeAppIconChoice(readAppIconIdSync());
	return currentId;
}

function assetSuffix(): "-mac" | "-round" {
	return process.platform === "darwin" ? "-mac" : "-round";
}

/**
 * 内置图标 id 对应的 PNG，出厂图标（`monogram-m`）与其它图标同一套口径：
 * - macOS 用贴 Apple 网格的 `-mac`（1024 画布 / 824 本体）；
 * - 其余平台用自带圆角的 `-round`。
 */
function builtinIconSource(id: AppIconId): string {
	// Dock / 任务栏都不会给 setIcon 的图片加遮罩，所以每个图标都按平台取好景。
	return join(buildDir, appIconAssetDir(id), `${id}${appIconFileSuffix(id)}.png`);
}

/** 插件图标裁好的成品；还没生成或插件已停用时为 undefined。 */
function pluginIconSource(id: PluginAppIconId): string | undefined {
	const path = pluginAppIconAssetPath(id, assetSuffix());
	return existsSync(path) ? path : undefined;
}

/** 实际用于绘制的源文件；插件图标暂时用不了时回落到出厂图标。 */
function effectiveIconSource(id: AppIconChoice): { choice: AppIconChoice; path: string } {
	if (isPluginAppIconId(id)) {
		const path = pluginIconSource(id);
		if (path) return { choice: id, path };
		return { choice: APP_ICON_DEFAULT, path: builtinIconSource(APP_ICON_DEFAULT) };
	}
	return { choice: id, path: builtinIconSource(id) };
}

/** 用作文件名的图标标识；插件更新了图片时跟着变，资源管理器才不会继续用旧图的缓存。 */
export function getAppIconFileKey(): string {
	const id = getAppIconId();
	if (isPluginAppIconId(id)) {
		const path = pluginIconSource(id);
		if (!path) return APP_ICON_DEFAULT;
		return `${id.replace("/", "@")}@${Math.floor(statSync(path).mtimeMs)}`;
	}
	return id;
}

function appIconImage(id: AppIconChoice): NativeImage | undefined {
	const image = nativeImage.createFromPath(effectiveIconSource(id).path);
	return image.isEmpty() ? undefined : image;
}

/**
 * 通知区域（Windows 托盘 / 任务栏抽屉展开的隐藏图标）取图。
 *
 * Windows 用该图标的 `.ico`：系统按 16/20/24px 自己挑档位，比把 512 的 png 现缩清楚，
 * 也和出厂图标一直吃 `icon.ico` 的口径一致。其余平台与窗口图标取同一份 `-round` png。
 *
 * macOS 不在此列：菜单栏里是状态项，不该跟着换成彩色应用图标（见 tray-manager）。
 */
export function getTrayIconPath(): string | undefined {
	if (process.platform === "darwin") return undefined;
	const id = getAppIconId();
	if (isPluginAppIconId(id)) {
		const source = pluginIconSource(id);
		if (source) {
			if (process.platform !== "win32") return source;
			const ico = pluginIconIcoPath(source);
			if (ico) return ico;
		}
		return process.platform === "win32"
			? join(buildDir, appIconIcoFile(APP_ICON_DEFAULT))
			: builtinIconSource(APP_ICON_DEFAULT);
	}
	return process.platform === "win32" ? join(buildDir, appIconIcoFile(id)) : builtinIconSource(id);
}

/** 插件图标只有 PNG；Windows 托盘与快捷方式需要多尺寸 `.ico`，按成品图生成一份放在同一缓存目录。 */
function pluginIconIcoPath(source: string): string | undefined {
	const icoPath = `${source}.ico`;
	try {
		const image = nativeImage.createFromPath(source);
		if (image.isEmpty()) return undefined;
		writeIconFile(icoPath, image, { sourcePath: source });
		return icoPath;
	} catch (error) {
		getAppLogger("app-icon").warn("plugin app icon ico failed", { source, error: String(error) });
		return undefined;
	}
}

/**
 * 图标套用后的变更通知。
 *
 * 托盘不是 BrowserWindow，套用循环覆盖不到它，而托盘模块又依赖 window-manager，
 * 由本模块反向 import 会成环。这里留一个极小的订阅口，让托盘自己来取图。
 */
const iconChangedListeners = new Set<() => void>();

export function onAppIconChanged(listener: () => void): () => void {
	iconChangedListeners.add(listener);
	return () => {
		iconChangedListeners.delete(listener);
	};
}

function notifyAppIconChanged(): void {
	for (const listener of iconChangedListeners) {
		try {
			listener();
		} catch (error) {
			// 一个跟随方出错不该让换图标整体失败。
			getAppLogger("app-icon").warn("app icon listener failed", { error: String(error) });
		}
	}
}

/** 非 macOS 的窗口图标源文件路径；用于 Windows `.ico` 缓存新鲜度校验。 */
export function getWindowIconOverridePath(): string | undefined {
	return process.platform === "darwin" ? undefined : effectiveIconSource(getAppIconId()).path;
}

/** 非 macOS 的窗口图标：创建窗口时用，选了非默认图标才覆盖。 */
export function getWindowIconOverride(): NativeImage | undefined {
	return process.platform === "darwin" ? undefined : appIconImage(getAppIconId());
}

/** 把选择告诉 Dock 插件，让应用没运行时 Dock 也画同一个图标。开发态没有 .app 包，插件不存在。 */
function syncDockTilePlugin(id: AppIconChoice): void {
	if (!app.isPackaged) return;
	// 内置图标给 id，由插件去 .app 包里找图；插件图标不在包里，只能给成品的路径。两个键只留一个。
	const pluginPath = isPluginAppIconId(id) ? pluginIconSource(id) : undefined;
	const [key, value] = isPluginAppIconId(id)
		? [DOCK_TILE_ICON_FILE_KEY, pluginPath]
		: [DOCK_TILE_ICON_KEY, id === APP_ICON_DEFAULT ? undefined : id];
	for (const unused of [DOCK_TILE_ICON_KEY, DOCK_TILE_ICON_FILE_KEY]) {
		if (unused !== key || !value) systemPreferences.removeUserDefault(unused);
	}
	if (value) systemPreferences.setUserDefault(key, "string", value);
	systemPreferences.postNotification(DOCK_TILE_ICON_CHANGED, {}, true);
}

/** 已挂过 show 重绑的窗口，避免每次 applyAppIcon 都叠一个监听。 */
const showRebindBound = new WeakSet<BrowserWindow>();

/**
 * Windows 任务栏按钮的图标绑定。
 *
 * 光靠 `setIcon` 不够：任务栏按钮与固定项优先取 AppUserModelID 对应的图标路径。
 * 这里把当前选中图标的 .ico 指向稳定路径（与快捷方式同步的是同一份），
 * 窗口一创建就绑定上；换图标时重新绑一次即可。
 *
 * 另外要在窗口**首次显示**时再绑一次：启动期的 applyAppIcon 跑在窗口还隐藏的时候，
 * 任务栏按钮是窗口真正可见时才建出来的，它按那一刻的绑定取图。不重绑的话，
 * 「启动前就设定好的图标」可能一直停在按钮创建时的旧值上。
 */
function bindWindowsTaskbarIcon(win: BrowserWindow): void {
	if (process.platform !== "win32" || win.isDestroyed()) return;
	// 只给 appIconPath：图标由同步好的稳定 .ico 提供，换图标后重新绑一次即可生效。
	win.setAppDetails({
		appId: resolveAppUserModelId(app.isPackaged),
		// 稳定路径带上 id：同一个 id 文件名不变，换到别的 id 必须换路径。
		// 始终指向 `app-icon.ico` 时，快捷方式的 IconLocation 字符串永远相同，
		// 改写脚本会直接跳过，图标缓存也不会刷新——表现就是「切了但没变」。
		appIconPath: stableAppIconPath(app.getPath("userData"), getAppIconFileKey()),
		appIconIndex: 0,
	});
}

export function applyAppIcon(): void {
	const id = getAppIconId();
	const image = appIconImage(id);
	// 稳定 .ico 由调用方在套用前先落盘（见 `prepareWindowsAppIcon`）：任务栏按钮只认那个
	// 路径，若在它还是上一版时就绑定，重启后看到的就是旧图标。
	if (process.platform === "darwin") {
		// Dock 不补遮罩也不补留白：图片自身带 824/1024 的 Apple 网格边距，
		// 与系统图标同一尺寸，切回出厂图标也不需要再清覆盖。
		if (image) app.dock?.setIcon(image);
		else getAppLogger("app-icon").warn("dock icon image is empty", { iconId: id, buildDir });
		syncDockTilePlugin(id);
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
		// 启动期的套用发生在窗口还未显示时，而任务栏按钮是窗口可见后才建的。
		// 每个窗口只挂一次：在它首次显示的那一刻再绑一次图标与任务栏身份。
		if (process.platform === "win32" && !showRebindBound.has(win)) {
			showRebindBound.add(win);
			win.once("show", () => {
				if (win.isDestroyed()) return;
				const current = appIconImage(getAppIconId());
				if (current) win.setIcon(current);
				bindWindowsTaskbarIcon(win);
			});
		}
	}
	// 图标换没换、换成了哪张，只能从主进程看：窗口图标不进渲染层，出问题时没有别处可查。
	getAppLogger("app-icon").info("applied", {
		iconId: id,
		source: effectiveIconSource(id).path,
		tray: getTrayIconPath(),
		loaded: image !== undefined,
		windows: BrowserWindow.getAllWindows().length,
	});
	notifyAppIconChanged();
}

/** 按插件的当前状态生成或删掉图标成品。返回成品是否变化。 */
async function syncPluginAppIconAsset(id: PluginAppIconId): Promise<boolean> {
	const assetPath = pluginAppIconAssetPath(id, assetSuffix());
	try {
		const { findPluginAppIcon } = await import("./plugin-app-icon-sync.js");
		const source = findPluginAppIcon(id);
		// 遮罩取自内置图标的 alpha，轮廓与内置图标完全一致。
		const maskPath = builtinIconSource(APP_ICON_DEFAULT);
		return source ? writePluginAppIconAsset(assetPath, source, maskPath) : removePluginAppIconAsset(assetPath);
	} catch (error) {
		getAppLogger("app-icon").warn("plugin app icon unavailable", { id, error: String(error) });
		return removePluginAppIconAsset(assetPath);
	}
}

/** 插件有变化时调用：当前选的不是插件图标就什么都不做。返回图标是否换了样子。 */
export async function refreshPluginAppIcon(): Promise<boolean> {
	const id = getAppIconId();
	if (!isPluginAppIconId(id) || !(await syncPluginAppIconAsset(id)) || id !== getAppIconId()) return false;
	applyAppIcon();
	return true;
}

/** Windows 用的稳定文件标识与源 `.ico`；插件图标现场从裁好的 PNG 生成。 */
function windowsIconAssets(id: AppIconChoice): { iconId: string; iconSourcePath: string } {
	const iconId = getAppIconFileKey();
	const effective = effectiveIconSource(id);
	if (isPluginAppIconId(effective.choice)) {
		const ico = pluginIconIcoPath(effective.path);
		if (ico) return { iconId, iconSourcePath: ico };
	}
	const builtin = isPluginAppIconId(effective.choice) ? APP_ICON_DEFAULT : effective.choice;
	return { iconId, iconSourcePath: join(buildDir, appIconIcoFile(builtin)) };
}

/**
 * Windows 专用：把选中图标的 .ico 同步给固定项与桌面快捷方式。
 *
 * 失败只记日志：换图标不能因为某个快捷方式被占用而中断，用户下次切换会重试。
 */
async function syncWindowsShortcuts(id: AppIconChoice, forceRefreshCache: boolean): Promise<void> {
	try {
		/*
		 * 只改「指向本安装包 exe」的快捷方式：开发态跑的是 electron.exe，而用户的任务栏固定
		 * 项指向已安装的 Astravia.exe。若不区分，在 dev 里换个图标就会静默改掉正式版的固定项
		 * 与桌面快捷方式——那不是用户点的那个应用的设置。
		 */
		const executables = app.isPackaged ? ["Astravia.exe"] : [basename(process.execPath)];
		const assets = windowsIconAssets(id);
		await syncWindowsShortcutIcons({
			iconId: assets.iconId,
			iconSourcePath: assets.iconSourcePath,
			userDataDir: app.getPath("userData"),
			appExecutables: executables,
			directories: shortcutDirectories(),
			forceRefreshCache,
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
	const id = getAppIconId();
	const assets = windowsIconAssets(id);
	// 只等落盘：`applyAppIcon()` 绑的就是这个路径。
	const { iconChanged } = await ensureStableAppIcon({
		iconId: assets.iconId,
		iconSourcePath: assets.iconSourcePath,
		userDataDir: app.getPath("userData"),
	});
	// 改写快捷方式要 spawn 一次 PowerShell 再逐个打开 .lnk，本机实测 1.5–4.7 秒。
	// 它只影响桌面/开始菜单里的图标，不影响窗口与任务栏——挂在启动路径上只会把首屏按住。
	// 失败由 `syncWindowsShortcuts` 自己记日志，下次启动或换图标会重试。
	// 图标字节确实变了（升级换了内置图标）时仍要刷一次缓存，否则任务栏会接着用旧位图。
	void syncWindowsShortcuts(id, iconChanged);
}

/** 设置图标：立即生效、广播给所有窗口，再落盘。返回实际生效的 id。 */
export async function setAppIconId(value: unknown): Promise<AppIconChoice> {
	const next = normalizeAppIconChoice(value);
	if (next === getAppIconId()) return next;
	currentId = next;
	if (isPluginAppIconId(next)) {
		await syncPluginAppIconAsset(next);
		// 生成期间用户又换了一枚：以后选的为准。
		if (getAppIconId() !== next) return getAppIconId();
	}
	// 先把选中图标落成稳定 .ico，再套用：任务栏按钮绑的是那个路径，
	// 反过来先绑定就会先指向上一版图标，要等下次切换才正。
	// 用户主动换图标时一律刷缓存：同一份字节也可能对应一张早就过期的位图。
	if (process.platform === "win32") await syncWindowsShortcuts(next, true);
	applyAppIcon();
	for (const win of BrowserWindow.getAllWindows()) {
		if (!win.isDestroyed()) win.webContents.send(APP_ICON_CHANGED_CHANNEL, next);
	}
	await updateDesktopConfig((config) => ({ ...config, appIconId: next }));
	return next;
}
