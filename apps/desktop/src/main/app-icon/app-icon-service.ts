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
import { app, BrowserWindow, type NativeImage, nativeImage, systemPreferences } from "electron";
import {
	APP_ICON_DEFAULT,
	type AppIconId,
	appIconAssetDir,
	appIconFileSuffix,
	appIconIcoFile,
	normalizeAppIconId,
	resolveAppUserModelId,
} from "../../shared/app-icon.js";
import { readAppIconIdSync, updateDesktopConfig } from "../config/desktop-config-store.js";
import { getAppLogger } from "../logger.js";
import {
	ensureStableAppIcon,
	shortcutDirectories,
	stableAppIconPath,
	syncWindowsShortcutIcons,
} from "./windows-shortcuts.js";

export const APP_ICON_CHANGED_CHANNEL = "astravia:app-icon:changed";

// 与 native/dock-tile/AstraviaDockTilePlugin.swift 的约定，改名要两边一起改。
const DOCK_TILE_ICON_KEY = "DockTileIcon";
const DOCK_TILE_ICON_CHANGED = "com.astravia.desktop.DockTileIconChanged";

const buildDir = app.isPackaged ? join(process.resourcesPath, "build") : join(process.cwd(), "build");

let currentId: AppIconId | undefined;

export function getAppIconId(): AppIconId {
	currentId ??= normalizeAppIconId(readAppIconIdSync());
	return currentId;
}

/**
 * 每个图标 id 对应的 PNG，出厂图标（`monogram-m`）与其它图标同一套口径：
 * - macOS 用贴 Apple 网格的 `-mac`（1024 画布 / 824 本体）；
 * - 其余平台用自带圆角的 `-round`。
 *
 * 之前出厂图标走的是另一条路径（Dock 吃 `icon-dock.png`、别处吃 `default.png`），于是同一张图
 * 在两处取景不同：Dock 上是 824 本体，任务栏上是满幅方图，切图标时还会出现「预览一张、套用另一张」。
 */
function appIconSource(id: AppIconId): string {
	// Dock / 任务栏都不会给 setIcon 的图片加遮罩，所以每个图标都按平台取好景。
	return join(buildDir, appIconAssetDir(id), `${id}${appIconFileSuffix(id)}.png`);
}

function appIconImage(id: AppIconId): NativeImage | undefined {
	const image = nativeImage.createFromPath(appIconSource(id));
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
	return process.platform === "win32" ? join(buildDir, appIconIcoFile(id)) : appIconSource(id);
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
	return process.platform === "darwin" ? undefined : appIconSource(getAppIconId());
}

/** 非 macOS 的窗口图标：创建窗口时用，选了非默认图标才覆盖。 */
export function getWindowIconOverride(): NativeImage | undefined {
	return process.platform === "darwin" ? undefined : appIconImage(getAppIconId());
}

/** 把选择告诉 Dock 插件，让应用没运行时 Dock 也画同一个图标。开发态没有 .app 包，插件不存在。 */
function syncDockTilePlugin(id: AppIconId): void {
	if (!app.isPackaged) return;
	if (id === APP_ICON_DEFAULT) systemPreferences.removeUserDefault(DOCK_TILE_ICON_KEY);
	else systemPreferences.setUserDefault(DOCK_TILE_ICON_KEY, "string", id);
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
		appIconPath: stableAppIconPath(app.getPath("userData"), getAppIconId()),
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
		source: appIconSource(id),
		tray: getTrayIconPath(),
		loaded: image !== undefined,
		windows: BrowserWindow.getAllWindows().length,
	});
	notifyAppIconChanged();
}

/**
 * Windows 专用：把选中图标的 .ico 同步给固定项与桌面快捷方式。
 *
 * 失败只记日志：换图标不能因为某个快捷方式被占用而中断，用户下次切换会重试。
 */
async function syncWindowsShortcuts(id: AppIconId, forceRefreshCache: boolean): Promise<void> {
	try {
		/*
		 * 只改「指向本安装包 exe」的快捷方式：开发态跑的是 electron.exe，而用户的任务栏固定
		 * 项指向已安装的 Astravia.exe。若不区分，在 dev 里换个图标就会静默改掉正式版的固定项
		 * 与桌面快捷方式——那不是用户点的那个应用的设置。
		 */
		const executables = app.isPackaged ? ["Astravia.exe"] : [basename(process.execPath)];
		await syncWindowsShortcutIcons({
			iconId: id,
			iconSourcePath: join(buildDir, appIconIcoFile(id)),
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
	// 只等落盘：`applyAppIcon()` 绑的就是这个路径。
	const { iconChanged } = await ensureStableAppIcon({
		iconId: id,
		iconSourcePath: join(buildDir, appIconIcoFile(id)),
		userDataDir: app.getPath("userData"),
	});
	// 改写快捷方式要 spawn 一次 PowerShell 再逐个打开 .lnk，本机实测 1.5–4.7 秒。
	// 它只影响桌面/开始菜单里的图标，不影响窗口与任务栏——挂在启动路径上只会把首屏按住。
	// 失败由 `syncWindowsShortcuts` 自己记日志，下次启动或换图标会重试。
	// 图标字节确实变了（升级换了内置图标）时仍要刷一次缓存，否则任务栏会接着用旧位图。
	void syncWindowsShortcuts(id, iconChanged);
}

export async function setAppIconId(value: unknown): Promise<AppIconId> {
	const next = normalizeAppIconId(value);
	if (next === getAppIconId()) return next;
	currentId = next;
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
