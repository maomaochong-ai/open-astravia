import { app, Menu, nativeImage, Tray } from "electron";
import { getTrayIconPath, onAppIconChanged } from "./app-icon/app-icon-service.js";
import { mainT } from "./i18n/index.js";
import { getAppLogger } from "./logger.js";
import { getMainWindow, iconPath, showMainWindow } from "./window-manager.js";

const log = getAppLogger("tray");

const isMac = process.platform === "darwin";

let tray: Tray | null = null;
let hideToTrayOnClose = true;

export function getHideToTrayOnClose(): boolean {
	return hideToTrayOnClose;
}

export function setHideToTrayOnClose(value: boolean): void {
	hideToTrayOnClose = value;
	rebuildTrayContextMenu();
}

export function getTray(): Tray | null {
	return tray;
}

function buildTrayMenu(): Electron.Menu {
	const mainWindow = getMainWindow();
	const isVisible = mainWindow?.isVisible() ?? false;
	const toggleItem = {
		label: isVisible ? mainT("tray.hideWindow") : mainT("tray.showWindow"),
		click: () => {
			const win = getMainWindow();
			if (!win) return;
			if (win.isVisible()) {
				win.hide();
			} else {
				showMainWindow();
			}
			rebuildTrayContextMenu();
		},
	};

	// Mac 不接入 hide-to-tray 分支（close 走 Electron 默认隐藏窗口、应用留 Dock），
	// 菜单只保留显示/隐藏 + 退出，避免暴露在 Mac 上无效的切换项。
	if (isMac) {
		return Menu.buildFromTemplate([
			toggleItem,
			{ type: "separator" },
			{
				label: mainT("tray.quitAstravia"),
				click: () => {
					(app as typeof app & { isQuitting?: boolean }).isQuitting = true;
					if (tray) {
						tray.destroy();
						tray = null;
					}
					app.quit();
				},
			},
		]);
	}

	return Menu.buildFromTemplate([
		toggleItem,
		{
			label: hideToTrayOnClose ? mainT("tray.quit") : mainT("tray.hideToTray"),
			click: () => {
				(app as typeof app & { isQuitting?: boolean }).isQuitting = true;
				if (tray) {
					tray.destroy();
					tray = null;
				}
				app.quit();
			},
		},
	]);
}

/**
 * 托盘图标取当前选中的应用图标。
 *
 * 之前固定用打包图标，于是设置 → 外观 → 应用图标 选了别的，任务栏抽屉展开的那一排里
 * 仍是出厂水滴。Windows 走该图标的 `.ico`，不 resize：缩放会丢掉 @2x 与 .ico 的多尺寸，
 * 图标重新变糊。也不声明模板图：`icon.icns` 是彩色应用图标，按模板处理会被画成单色剪影。
 */
function loadTrayIcon(): Electron.NativeImage {
	// macOS 菜单栏是状态项，保持打包图标：换成彩色应用图会与系统状态栏观感相悖。
	const selectedPath = isMac ? undefined : getTrayIconPath();
	if (selectedPath) {
		const selected = nativeImage.createFromPath(selectedPath);
		if (!selected.isEmpty()) return selected;
		log.warn(`Selected tray icon is empty, falling back: ${selectedPath}`);
	}
	return nativeImage.createFromPath(iconPath[process.platform] ?? iconPath.linux!);
}

/** 换图标后重设托盘图：`createTray` 之后托盘对象一直存在，热更新即可，不用重建。 */
function refreshTrayIcon(): void {
	if (!tray || tray.isDestroyed()) return;
	const image = loadTrayIcon();
	if (image.isEmpty()) return;
	tray.setImage(image);
	log.info(`Icon refreshed, source=${isMac ? "bundle" : getTrayIconPath()}`);
}

export function createTray(): void {
	if (tray) return;

	const trayIcon = loadTrayIcon();
	log.debug(`Icon loaded: platform=${process.platform}, isEmpty=${trayIcon.isEmpty()}`);
	if (trayIcon.isEmpty()) {
		log.warn("Icon not found, skipping tray creation");
		return;
	}

	tray = new Tray(trayIcon);
	log.info("Created successfully");
	tray.setToolTip("Astravia");
	tray.setContextMenu(buildTrayMenu());
	// 设置页换图标只走主进程的 applyAppIcon，托盘收不到窗口那轮循环，自己订阅一次。
	onAppIconChanged(refreshTrayIcon);
	// Mac 状态栏惯例：左/右键都由 setContextMenu 默认弹菜单，不另绑 click。
	// Win/Linux：左键切换主窗口显隐，右键走上下文菜单。
	if (!isMac) {
		tray.on("click", () => {
			const win = getMainWindow();
			if (!win) return;
			if (win.isVisible()) {
				win.hide();
			} else {
				showMainWindow();
			}
			rebuildTrayContextMenu();
		});
	}
}

export function rebuildTrayContextMenu(): void {
	if (!tray) return;
	tray.setContextMenu(buildTrayMenu());
}
