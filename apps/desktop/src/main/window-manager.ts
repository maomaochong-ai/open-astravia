import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { app, BrowserWindow, nativeTheme } from "electron";
import { APP_LAUNCH_ID_ARG_PREFIX } from "../shared/app-lifecycle-ipc.js";
import { isSpeechInputBuildEnabled } from "../shared/feature-flags.js";
import { getWindowIconOverride } from "./app-icon/app-icon-service.js";
import { setAppMonitorWindowVisible } from "./app-monitor/app-monitor-service.js";
import { getLanguageState } from "./i18n/index.js";
import { type RendererConsoleLevel, shouldPersistRendererConsoleMessage } from "./logger/renderer-console-policy.js";
import { getAppLogger } from "./logger.js";
import { isAppSelfNavigation } from "./main-window-navigation.js";
import { openExternalUrl } from "./open-external.js";
import { RendererReadyGate } from "./renderer-ready-gate.js";
import { RendererSuspensionController } from "./renderer-suspension.js";
import { configureMainWindowMediaPermissions } from "./speech-input/media-permissions.js";
import { attachUiZoom, getInitialTrafficLightPosition } from "./ui-zoom/ui-zoom-service.js";

const isMac = process.platform === "darwin";
const appRoot = app.isPackaged ? app.getAppPath() : process.cwd();
const resDir = app.isPackaged ? appRoot : join(appRoot, "dist");
const buildDir = app.isPackaged ? join(process.resourcesPath, "build") : join(appRoot, "build");
const devServerUrl = process.env.ASTRAVIA_DESKTOP_DEV_URL;
const RESIZE_OBSERVER_DELIVERY_WARNING = "ResizeObserver loop completed with undelivered notifications.";

function isChromiumResizeObserverDiagnostic(message: string, line: number): boolean {
	// Electron 37+ (Chromium 138) fills sourceId with the page URL instead of "", so match by line === 0 + exact text.
	return line === 0 && message === RESIZE_OBSERVER_DELIVERY_WARNING;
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

/** 本次应用启动的标识：同一进程内重载或重建窗口时不变，renderer 据此区分重新打开应用与界面重载。 */
const launchId = randomUUID();

let mainWindow: BrowserWindow | null = null;
/** 隐藏窗口闲置后释放渲染进程（下次显示时重新加载 renderer）。 */
export const RENDERER_SUSPEND_DELAY_MS = 10 * 60_000;
const RENDERER_SUSPEND_RETRY_MS = 30_000;
/** 恢复已回收的窗口时，最多等首帧这么久；加载异常也不能让窗口一直看不见。 */
const RESUME_PAINT_TIMEOUT_MS = 2_000;
/** 恢复被回收 renderer 的加载失败重试：只重试一次，仍失败就上报错误，避免窗口停在空白。 */
const SUSPENDED_RELOAD_MAX_ATTEMPTS = 2;
export const SUSPENDED_RELOAD_RETRY_DELAY_MS = 500;
/** 渲染进程意外崩溃自动重载的限流窗口与次数上限，防止坏页面陷入无限闪屏循环。 */
export const RENDERER_CRASH_WINDOW_MS = 30_000;
export const RENDERER_CRASH_MAX_RELOADS = 3;
const rendererSuspensions = new WeakMap<BrowserWindow, RendererSuspensionController>();
/** 窗口隐藏期间崩溃的渲染进程，等窗口再次显示时再重载。 */
const pendingCrashReloads = new WeakSet<BrowserWindow>();
let externalSuspensionBlocker: () => boolean = () => false;
let rendererReportedSuspensionBlocked = false;
let rendererSuspendedListener: (() => void) | undefined;
const rendererReadyGate = new RendererReadyGate();
const rendererBootPaintGate = new RendererReadyGate();

/** 主进程侧需要保留渲染进程的工作（运行中会话、终端等）。 */
export function setRendererSuspensionBlocker(blocker: () => boolean): void {
	externalSuspensionBlocker = blocker;
}

/** 渲染进程被回收后触发，用于联动回收主进程空闲会话与缓存。 */
export function setRendererSuspendedListener(listener: (() => void) | undefined): void {
	rendererSuspendedListener = listener;
}

/** 渲染进程上报的保留原因（未保存编辑、非空输入草稿等）。 */
export function setRendererSuspensionBlocked(blocked: boolean): void {
	rendererReportedSuspensionBlocked = blocked;
}

export function resetRendererSuspensionBlocked(): void {
	rendererReportedSuspensionBlocked = false;
}

function resetRendererIpcReady(): void {
	rendererReadyGate.reset();
}

/** 渲染端报告启动骨架已绘制；恢复已回收的窗口时据此揭开窗口。 */
export function markMainWindowBootPainted(): void {
	rendererBootPaintGate.markReady();
}

/** 渲染端报告已完成挂载；主进程事件发送方据此等待重载完成。 */
export function markMainWindowRendererReady(): void {
	rendererReadyGate.markReady();
}

export function waitForMainWindowRendererReady(timeoutMs = 5_000): Promise<void> {
	return rendererReadyGate.wait(timeoutMs);
}

function shouldBlockRendererSuspension(): boolean {
	return rendererReportedSuspensionBlocked || externalSuspensionBlocker();
}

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
				`${APP_LAUNCH_ID_ARG_PREFIX}${launchId}`,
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
	const win = mainWindow;
	if (!win) throw new Error("Main window was not created");
	resetRendererIpcReady();
	let intentionalSuspendInFlight = false;
	let crashReloadTimestamps: number[] = [];
	const suspension = new RendererSuspensionController({
		delayMs: RENDERER_SUSPEND_DELAY_MS,
		retryMs: RENDERER_SUSPEND_RETRY_MS,
		isBlocked: shouldBlockRendererSuspension,
		suspend: () => {
			// macOS 上窗口被完全挡住也会发 hide，但此时 isVisible() 为 true 且未最小化，不能回收；
			// 真正隐藏（!isVisible()）或最小化（isMinimized()）才允许回收渲染进程。
			if (win.isDestroyed() || (win.isVisible() && !win.isMinimized())) return false;
			if (win.webContents.isDestroyed()) return false;
			windowLog.info("renderer suspended while hidden or minimized");
			intentionalSuspendInFlight = true;
			try {
				win.webContents.forcefullyCrashRenderer();
			} finally {
				intentionalSuspendInFlight = false;
			}
			try {
				rendererSuspendedListener?.();
			} catch (error) {
				windowLog.warn("renderer suspended listener failed", error);
			}
			return true;
		},
	});
	rendererSuspensions.set(win, suspension);
	mainWindow.on("show", () => {
		windowLog.info("show");
		suspension.onShown();
		// ⌘Tab、从最小化还原等由系统直接显示窗口，不经过 showMainWindow。
		if (!resumeSuspendedRenderer(win, false)) {
			resumeCrashedRendererIfPending(win);
		}
		setAppMonitorWindowVisible(true);
	});
	mainWindow.on("hide", () => {
		windowLog.info("hide");
		suspension.onHidden();
		setAppMonitorWindowVisible(false);
	});
	mainWindow.on("minimize", () => {
		windowLog.info("minimize");
		suspension.onHidden();
		setAppMonitorWindowVisible(false);
	});
	mainWindow.on("restore", () => {
		windowLog.info("restore");
		suspension.onShown();
		if (!resumeSuspendedRenderer(win, false)) {
			resumeCrashedRendererIfPending(win);
		}
		setAppMonitorWindowVisible(true);
	});
	mainWindow.on("close", () => {
		windowLog.info("close");
	});
	mainWindow.on("closed", () => {
		windowLog.info("closed");
		suspension.dispose();
		rendererSuspensions.delete(win);
		pendingCrashReloads.delete(win);
		setAppMonitorWindowVisible(false);
	});
	mainWindow.webContents.on("did-start-navigation", (_event, _url, _isInPlace, isMainFrame) => {
		if (!isMainFrame) return;
		resetRendererSuspensionBlocked();
		resetRendererIpcReady();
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
	mainWindow.webContents.on("render-process-gone", (_event, details) => {
		resetRendererSuspensionBlocked();
		resetRendererIpcReady();
		if (intentionalSuspendInFlight || suspension.isSuspended() || details?.reason === "clean-exit") return;
		if (win.isDestroyed() || win.webContents.isDestroyed()) return;
		if (!win.isVisible() || win.isMinimized()) {
			pendingCrashReloads.add(win);
			windowLog.warn("renderer crashed while hidden or minimized; deferring reload until shown", {
				reason: details?.reason,
				exitCode: details?.exitCode,
			});
			return;
		}
		const now = Date.now();
		crashReloadTimestamps = crashReloadTimestamps.filter((ts) => now - ts <= RENDERER_CRASH_WINDOW_MS);
		if (crashReloadTimestamps.length >= RENDERER_CRASH_MAX_RELOADS) {
			windowLog.error("renderer crash reload limit reached; skipping auto reload", {
				reason: details?.reason,
				exitCode: details?.exitCode,
				attemptsInWindow: crashReloadTimestamps.length,
			});
			return;
		}
		crashReloadTimestamps.push(now);
		windowLog.warn("renderer crashed unexpectedly; reloading main window", {
			reason: details?.reason,
			exitCode: details?.exitCode,
			attempt: crashReloadTimestamps.length,
		});
		void loadMainWindow(win);
	});
	mainWindow.webContents.on("preload-error", (_event, preloadPathForError, error) => {
		windowLog.error("preload-error", { preloadPath: preloadPathForError, error });
	});
	mainWindow.webContents.on("console-message", (event) => {
		const { level, message, lineNumber, sourceId } = event;
		// Chromium defers remaining ResizeObserver callbacks to the next frame while a split pane is
		// continuously resized. It reports that normal delivery behavior as an internal console error.
		if (isChromiumResizeObserverDiagnostic(message, lineNumber)) return;
		const levelMap: Record<typeof level, RendererConsoleLevel> = {
			debug: "log",
			info: "info",
			warning: "warn",
			error: "error",
		};
		const levelLabel: RendererConsoleLevel = levelMap[level] ?? "log";
		if (!shouldPersistRendererConsoleMessage(levelLabel, message)) return;
		rendererLog[levelLabel](`[${sourceId}:${lineNumber}] ${message}`);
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

function resumeCrashedRendererIfPending(win: BrowserWindow): boolean {
	if (!pendingCrashReloads.delete(win)) return false;
	if (win.isDestroyed() || win.webContents.isDestroyed()) return false;
	getAppLogger("window").info("reloading renderer that crashed while hidden");
	void loadMainWindow(win);
	return true;
}

/**
 * 重载期间在首帧画好前保持全透明：回收后的 renderer 已被杀掉，窗口先显示只会露出一块空底色，
 * 不能改成先不显示——隐藏窗口不出帧，首帧永远等不到。
 */
function concealUntilBootPainted(win: BrowserWindow): void {
	win.setOpacity(0);
	void rendererBootPaintGate.wait(RESUME_PAINT_TIMEOUT_MS).then(() => {
		if (!win.isDestroyed()) win.setOpacity(1);
	});
}

function resumeSuspendedRenderer(win: BrowserWindow, keepHidden: boolean): boolean {
	const suspension = rendererSuspensions.get(win);
	if (!suspension?.takeSuspension()) return false;
	resetRendererSuspensionBlocked();
	getAppLogger("window").info(
		keepHidden ? "waking suspended renderer for background work" : "resuming suspended renderer",
	);
	if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
		rendererBootPaintGate.reset();
		// 所有平台都在首帧画好前藏起来：回收后 renderer 已被杀掉，窗口先显示出来只会是
		// 一整块空底色（Windows / Linux 深色下就是黑屏），等重载完成再露出真实界面。
		if (!keepHidden) concealUntilBootPainted(win);
		reloadSuspendedRenderer(win);
	}
	if (keepHidden) suspension.onHidden();
	return true;
}

/** 重载被回收的 renderer；失败时有限重试，最终失败必须留日志，不能静默停在空白窗口。 */
function reloadSuspendedRenderer(win: BrowserWindow, attempt = 1): void {
	void loadMainWindow(win).then((loaded) => {
		if (loaded || attempt >= SUSPENDED_RELOAD_MAX_ATTEMPTS) {
			if (!loaded) {
				getAppLogger("window").error("suspended renderer reload failed", {
					attempts: attempt,
					destroyed: win.isDestroyed(),
				});
			}
			return;
		}
		getAppLogger("window").warn("suspended renderer reload failed; retrying", { attempt });
		const timer = setTimeout(() => {
			if (win.isDestroyed() || win.webContents.isDestroyed()) return;
			reloadSuspendedRenderer(win, attempt + 1);
		}, SUSPENDED_RELOAD_RETRY_DELAY_MS);
		(timer as unknown as { unref?: () => void }).unref?.();
	});
}

/** 后台工作开始时唤醒仍隐藏的已回收 renderer，恢复插件工具与主进程事件的接收能力。 */
export function wakeSuspendedMainWindowRenderer(): boolean {
	if (!mainWindow || mainWindow.isDestroyed()) return false;
	return resumeSuspendedRenderer(mainWindow, true);
}

export async function loadMainWindow(win: BrowserWindow): Promise<boolean> {
	if (win.isDestroyed()) return false;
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
		if (app.isPackaged || process.env.ASTRAVIA_E2E === "1" || win.isDestroyed()) return true;
		win.webContents.openDevTools({ mode: "detach", activate: true });
		windowLog.info("open-devtools", { opened: win.webContents.isDevToolsOpened() });
		return true;
	} catch (error) {
		windowLog.error(devServerUrl ? "loadURL failed" : "loadFile failed", error);
		return false;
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

	if (!resumeSuspendedRenderer(mainWindow, false)) {
		resumeCrashedRendererIfPending(mainWindow);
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
