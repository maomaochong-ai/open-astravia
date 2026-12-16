import { join } from "node:path";
import { app, BrowserWindow, nativeTheme } from "electron";
import { isSpeechInputBuildEnabled } from "../shared/feature-flags.js";
import { getWindowIconOverride } from "./app-icon/app-icon-service.js";
import { setAppMonitorWindowVisible } from "./app-monitor/app-monitor-service.js";
import { getLanguageState } from "./i18n/index.js";
import { type RendererConsoleLevel, shouldPersistRendererConsoleMessage } from "./logger/renderer-console-policy.js";
import { getAppLogger } from "./logger.js";
import { isAppSelfNavigation } from "./main-window-navigation.js";
import { openExternalUrl } from "./open-external.js";
import { configureMainWindowMediaPermissions } from "./speech-input/media-permissions.js";
import { attachUiZoom, getInitialTrafficLightPosition } from "./ui-zoom/ui-zoom-service.js";

const isMac = process.platform === "darwin";
const appRoot = app.isPackaged ? app.getAppPath() : process.cwd();
const resDir = app.isPackaged ? appRoot : join(appRoot, "dist");
const buildDir = app.isPackaged ? join(process.resourcesPath, "build") : join(appRoot, "build");
const devServerUrl = process.env.ASTRAVIA_DESKTOP_DEV_URL;
const RESIZE_OBSERVER_DELIVERY_WARNING = "ResizeObserver loop completed with undelivered notifications.";

function isChromiumResizeObserverDiagnostic(message: string, line: number, sourceId: string): boolean {
	return line === 0 && sourceId === "" && message === RESIZE_OBSERVER_DELIVERY_WARNING;
}

export const iconPath: Record<string, string> = {
	darwin: join(buildDir, "icon.icns"),
	win32: join(buildDir, "icon.ico"),
	linux: join(buildDir, "icon.png"),
};

// 彩色 PNG logo：用作原生拖拽图标、引导页这类需要位图的地方。
export const appIconPngPath = join(buildDir, "icon.png");

// 托盘图标：macOS 用模板图（文件名以 Template 结尾，同目录 @2x 自动加载），系随菜单栏深浅反色；
// Windows 按任务栏深浅二选一，Linux 按面板深浅二选一。
export const trayIconPaths = {
	macTemplate: join(buildDir, "tray", "mac", "trayTemplate.png"),
	winLightTaskbar: join(buildDir, "tray", "win", "tray-light-taskbar.ico"),
	winDarkTaskbar: join(buildDir, "tray", "win", "tray-dark-taskbar.ico"),
	linuxLightPanel: join(buildDir, "tray", "linux", "tray-light-panel.png"),
	linuxDarkPanel: join(buildDir, "tray", "linux", "tray-dark-panel.png"),
};

let mainWindow: BrowserWindow | null = null;

export function getMainWindow(): BrowserWindow | null {
	return mainWindow;
}

export function setMainWindow(win: BrowserWindow | null): void {
	mainWindow = win;
}

export function createWindow(): BrowserWindow {
	const windowLog = getAppLogger("window");
	const rendererLog = getAppLogger("renderer", "render");
	const preloadPath = join(resDir, "preload/index.js");
	const rendererPath = join(resDir, "renderer/index.html");
	const { language: initialLanguage, preference: initialLanguagePreference } = getLanguageState();
	windowLog.info("create", {
		devServerUrl,
		iconPath: iconPath[process.platform],
		preloadPath,
		rendererPath,
	});

	mainWindow = new BrowserWindow({
		width: 1280,
		height: 800,
		show: false,
		// 最小尺寸：低于此值会过度收缩导致布局不可用。窄屏响应式在此宽度下仍生效。
		minWidth: 380,
		minHeight: 600,
		// 创建时就带用户选过的图标：否则首帧到 applyAppIcon 跑完之前会先闪一下默认图标。
		icon: getWindowIconOverride() ?? iconPath[process.platform],
		// macOS 不开 transparent：vibrancy 不需要它，只要下面的 backgroundColor 全透明即可。
		// 透明窗口无法被系统做遮挡剔除，旁边或背后的窗口一变化就要连带整窗重新合成，
		// 实测窗口自己完全静止时 WindowServer 仍多占约 10% GPU。
		transparent: false,
		frame: isMac,
		titleBarStyle: isMac ? "hiddenInset" : undefined,
		// 红绿灯位置由渲染进程实测页头图标中线后上报，ui-zoom-service 持续维护（含缩放、全屏进出）；
		// 这里只给首帧的初始值，不再写死页头相关的数字。
		trafficLightPosition: isMac ? getInitialTrafficLightPosition() : undefined,
		vibrancy: isMac ? "sidebar" : undefined,
		visualEffectState: isMac ? "active" : undefined,
		backgroundColor: isMac ? "#00000000" : nativeTheme.shouldUseDarkColors ? "#161616" : "#f5f5f7",
		webPreferences: {
			contextIsolation: true,
			nodeIntegration: false,
			preload: preloadPath,
			additionalArguments: [
				`--astravia-lang=${initialLanguage}`,
				`--astravia-lang-pref=${initialLanguagePreference}`,
			],
			// 会话级内置浏览器用 <webview> 标签渲染预览页面。
			webviewTag: true,
		},
	});
	if (isSpeechInputBuildEnabled()) {
		configureMainWindowMediaPermissions(mainWindow.webContents.session, mainWindow.webContents);
	}
	// 界面缩放跟窗口绑定：窗口创建与每次重新加载后都要把持久化的比例重新套上。
	attachUiZoom(mainWindow.webContents);

	// 内置浏览器（<webview>）单窗预览：页面内的 window.open/target=_blank 不另开窗口，
	// 重定向到同一 webview 加载，保持单窗体验。
	mainWindow.webContents.on("did-attach-webview", (_event, webviewContents) => {
		webviewContents.setWindowOpenHandler(({ url }) => {
			if (/^https?:\/\//i.test(url)) {
				void webviewContents.loadURL(url).catch((error: unknown) => {
					windowLog.error("webview open in-place failed", { url, error });
				});
			}
			return { action: "deny" };
		});
	});
	setAppMonitorWindowVisible(mainWindow.isVisible());

	mainWindow.on("ready-to-show", () => {
		windowLog.info("ready-to-show");
	});
	mainWindow.on("show", () => {
		windowLog.info("show");
		setAppMonitorWindowVisible(true);
	});
	mainWindow.on("hide", () => {
		windowLog.info("hide");
		setAppMonitorWindowVisible(false);
	});
	mainWindow.on("close", () => {
		windowLog.info("close");
	});
	mainWindow.on("closed", () => {
		windowLog.info("closed");
		setAppMonitorWindowVisible(false);
	});
	mainWindow.webContents.on("did-finish-load", () => {
		windowLog.info("did-finish-load", mainWindow?.webContents.getURL());
	});
	mainWindow.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
		windowLog.error("did-fail-load", {
			errorCode,
			errorDescription,
			validatedURL,
			isMainFrame,
		});
	});
	mainWindow.webContents.on("preload-error", (_event, preloadPathForError, error) => {
		windowLog.error("preload-error", { preloadPath: preloadPathForError, error });
	});
	mainWindow.webContents.on("console-message", (_event, level, message, line, sourceId) => {
		// Chromium defers remaining ResizeObserver callbacks to the next frame while a split pane is
		// continuously resized. It reports that normal delivery behavior as an internal console error.
		if (isChromiumResizeObserverDiagnostic(message, line, sourceId)) return;
		const levelLabel: RendererConsoleLevel = (["log", "info", "warn", "error"] as const)[level] ?? "log";
		if (!shouldPersistRendererConsoleMessage(levelLabel, message)) return;
		rendererLog[levelLabel](`[${sourceId}:${line}] ${message}`);
	});
	mainWindow.webContents.on("unresponsive", () => {
		windowLog.error("unresponsive");
	});
	mainWindow.webContents.on("responsive", () => {
		windowLog.info("responsive");
	});
	mainWindow.webContents.setWindowOpenHandler(({ url }) => {
		void openExternalUrl(url).catch((error: unknown) => {
			windowLog.error("open external failed", { url, error });
		});
		return { action: "deny" };
	});
	const mainContents = mainWindow.webContents;
	mainContents.on("will-navigate", (event) => {
		const { url } = event;
		if (isAppSelfNavigation(url, mainContents.getURL())) return;
		event.preventDefault();
		windowLog.warn("blocked main window navigation", { url });
		if (/^(https?|mailto):/i.test(url)) {
			void openExternalUrl(url).catch((error: unknown) => {
				windowLog.error("open external failed", { url, error });
			});
		}
	});

	return mainWindow;
}

export async function loadMainWindow(win: BrowserWindow): Promise<void> {
	if (win.isDestroyed()) return;
	const windowLog = getAppLogger("window");
	const rendererPath = join(resDir, "renderer/index.html");
	const startedAt = Date.now();
	try {
		if (devServerUrl) {
			await win.loadURL(devServerUrl);
		} else {
			await win.loadFile(rendererPath);
		}
		windowLog.info("main-renderer-ready", { durationMs: Date.now() - startedAt });
		// E2E (ASTRAVIA_E2E=1): skip auto DevTools so extra windows do not steal WebdriverIO focus.
		if (app.isPackaged || process.env.ASTRAVIA_E2E === "1" || win.isDestroyed()) return;
		win.webContents.openDevTools({ mode: "detach", activate: true });
		windowLog.info("open-devtools", { opened: win.webContents.isDevToolsOpened() });
	} catch (error) {
		windowLog.error(devServerUrl ? "loadURL failed" : "loadFile failed", error);
	}
}

/**
 * Show a BrowserWindow, with a Windows STARTUPINFO workaround.
 *
 * If the process was started with STARTF_USESHOWWINDOW + SW_HIDE (older
 * windows-launcher used HideWindow:true), Windows ignores the first
 * ShowWindow nCmdShow and forces hide. Electron still emits "show", but
 * the HWND has WS_VISIBLE cleared. A second show makes it actually visible.
 * Harmless when the launcher no longer sets HideWindow.
 */
/** 每个窗口只做一次「双 show」：那是一次性把 SW_HIDE 痕迹拉直的兜底。 */
const revealedWindows = new WeakSet<BrowserWindow>();

export function revealMainWindow(win: BrowserWindow): void {
	if (win.isDestroyed()) return;
	win.show();
	// 旧实现无条件在 win32 上调两次 show()。对已可见的窗口，第二次 show 会重新激活：
	// 用户点任务栏按钮时，窗口就在「显示 → 回任务栏 → 再显示」之间跳。
	// 双 show 只在首次揭晓时做，之后就是一次干净的 show + focus。
	if (process.platform === "win32" && !win.isDestroyed() && !revealedWindows.has(win)) {
		revealedWindows.add(win);
		win.show();
	}
}

export function showMainWindow(): BrowserWindow {
	if (!mainWindow || mainWindow.isDestroyed()) {
		const win = createWindow();
		win.once("ready-to-show", () => {
			if (win.isDestroyed()) return;
			revealMainWindow(win);
			win.focus();
		});
		void loadMainWindow(win);
		return win;
	}

	// macOS 上仅靠 BrowserWindow.focus() 无法将后台应用带到前台，
	// 必须先通过 app.focus() 让应用成为活动应用。
	if (isMac) {
		app.focus({ steal: true });
	}

	if (mainWindow.isMinimized()) {
		mainWindow.restore();
	}
	revealMainWindow(mainWindow);
	mainWindow.focus();
	return mainWindow;
}
