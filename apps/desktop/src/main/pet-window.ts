import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { app, BrowserWindow, Menu, type MenuItemConstructorOptions, screen } from "electron";
import { PET_ACTIONS } from "../shared/pet-actions.js";
import { getPetBubbleStyle, type PetBubbleStyleId } from "../shared/pet-bubbles.js";
import {
	DEFAULT_PET_CONFIG,
	getPetScaledVideoSize,
	getPetVideoBaseSize,
	getPetVideoScaleForSize,
	normalizePetConfig,
	normalizePetSize,
	normalizePetVideoScale,
	normalizePetVideoSize,
	normalizePetVideoSizeForWindow,
	PET_SIZE_MAX,
	PET_SIZE_STEP,
	PET_VIDEO_SIZE_STEP,
	type PetConfig,
} from "../shared/pet-config.js";
import {
	PET_COMMAND_CHANNEL,
	type PetCommand,
	type PetContentBounds,
	type PetResizeCorner,
	type PetVideoHitbox,
} from "../shared/pet-ipc.js";
import { isDevToolsAllowed } from "./devtools-policy.js";
import { mainT } from "./i18n/index.js";
import { allowProjectRoot } from "./ipc/fs.js";
import { getAppLogger } from "./logger.js";
import { MEDIA_PROTOCOL_SCHEME } from "./media-protocol.js";
import { nextPetMousePollMs } from "./pet/pet-mouse-poll.js";
import {
	DEFAULT_PET_CONTENT_OFFSET,
	initialPetVideoScreen,
	layoutPetWidget,
	normalizePetContentBounds,
	type PetWidgetLayout,
	squarePetContent,
	videoScreenForContentResize,
	videoScreenRectFromWindow,
} from "./pet/pet-widget-bounds.js";
import { readPetConfigSync, writePetConfig } from "./pet-config-store.js";
import { iconPath } from "./window-manager.js";

const log = getAppLogger("pet-window");
const appRoot = app.isPackaged ? app.getAppPath() : process.cwd();
const resDir = app.isPackaged ? appRoot : join(appRoot, "dist");
const buildDir = app.isPackaged ? join(process.resourcesPath, "build") : join(appRoot, "build");
const petMediaDir = join(buildDir, "pet");
const devServerUrl = process.env.ASTRAVIA_DESKTOP_DEV_URL;
const petPreloadPath = join(resDir, "preload/pet.js");
const PET_SCREEN_EDGE_MARGIN = 24;

let petWindow: BrowserWindow | null = null;
let petWindowReady = false;
let latestPetStateCommand: Extract<PetCommand, { type: "set-state" }> | undefined;
let petConfig: PetConfig = DEFAULT_PET_CONFIG;
let persistSizeTimer: ReturnType<typeof setTimeout> | undefined;
let windowMoveSession: PetWindowMoveSession | undefined;
let windowResizeSession: PetWindowResizeSession | undefined;
let isMousePassthroughEnabled = false;
let petVideoHitbox: PetVideoHitbox | undefined;
let petContentOffset = { ...DEFAULT_PET_CONTENT_OFFSET };
let petContentLayout: PetContentBounds | undefined;
let lastVideoScreen: { x: number; y: number; width: number; height: number } | undefined;
let mousePassthroughPollTimer: ReturnType<typeof setTimeout> | undefined;
let petWindowCreatedListener: (() => void) | undefined;

type PetWindowResizeSession = {
	corner: PetResizeCorner;
};

type PetWindowMoveSession = {
	startAnchor: Electron.Point;
	startCursor: Electron.Point;
	lastCursor: Electron.Point;
};

type PetVideoResolution = {
	id: string;
	fileName: string;
	path: string;
	found: boolean;
	url?: string;
};

function resolvePetVideo(action: (typeof PET_ACTIONS)[number]): PetVideoResolution {
	const videoPath = join(petMediaDir, action.fileName);
	if (!existsSync(videoPath)) {
		return {
			id: action.id,
			fileName: action.fileName,
			path: videoPath,
			found: false,
		};
	}
	return {
		id: action.id,
		fileName: action.fileName,
		path: videoPath,
		found: true,
		url: `${MEDIA_PROTOCOL_SCHEME}://local/stream?path=${encodeURIComponent(videoPath)}&kind=video`,
	};
}

function resolvePetBubbleDecorUrl(styleId: PetBubbleStyleId): string | undefined {
	const decor = getPetBubbleStyle(styleId).decor;
	if (!decor) return undefined;

	const decorPath = join(petMediaDir, decor.fileName);
	if (!existsSync(decorPath)) return undefined;
	return `${MEDIA_PROTOCOL_SCHEME}://local/stream?path=${encodeURIComponent(decorPath)}`;
}

function getStoredPetConfig(): PetConfig {
	return readPetConfigSync();
}

function getInitialBounds(): Electron.Rectangle {
	const workArea = screen.getPrimaryDisplay().workArea;
	const size = normalizePetSize(petConfig.size);
	petContentLayout = squarePetContent(size);
	const layout = layoutPetWidget({
		workArea,
		videoScreen: initialPetVideoScreen(workArea, size, PET_SCREEN_EDGE_MARGIN),
		content: petContentLayout,
	});
	lastVideoScreen = layout.videoScreen;
	return layout.windowBounds;
}

function buildPetQuery(config: PetConfig, contentOffset: Electron.Point): string {
	const params = new URLSearchParams();
	const bubbleDecorUrl = resolvePetBubbleDecorUrl(config.bubbleStyleId);
	params.set("bubbleStyle", config.bubbleStyleId);
	if (bubbleDecorUrl) params.set("bubbleDecor", bubbleDecorUrl);
	for (const action of PET_ACTIONS) {
		const video = resolvePetVideo(action);
		if (video.url) {
			params.set(action.id, video.url);
		}
		params.set(`${action.id}VideoBaseSize`, String(getPetVideoBaseSize(config, action.id)));
	}
	params.set("videoScale", String(config.videoScale));
	params.set("autoMode", String(config.autoMode));
	params.set("debugFrame", String(config.debugFrame));
	// 首屏定位走 URL，避免 did-finish-load 的 set-content-offset 与 React 监听注册竞态后卡在中心。
	params.set("contentOffsetX", String(contentOffset.x));
	params.set("contentOffsetY", String(contentOffset.y));
	return params.toString();
}

function currentPetContent(): PetContentBounds {
	return petContentLayout ?? squarePetContent(normalizePetSize(petConfig.size));
}

function currentPetWidgetLayout(videoScreen: Electron.Rectangle): PetWidgetLayout {
	const workArea = screen.getDisplayNearestPoint({ x: videoScreen.x, y: videoScreen.y }).workArea;
	return layoutPetWidget({ workArea, videoScreen, content: currentPetContent() });
}

/**
 * 精灵的逻辑位置只由拖动决定：气泡撑窗时靠放置方向与水平平移让位，不把窗口夹紧结果回写成精灵坐标。
 * `resyncContent` 用于处理渲染层的内容上报：上报的布局若不是目标布局，即使偏移值没变也重发一次，
 * 避免 set-content-offset 在页面监听注册前丢失后窗口永远对不齐。
 */
function applyPetWidgetBounds(
	win: BrowserWindow,
	videoScreen: Electron.Rectangle,
	options: { resyncContent?: boolean } = {},
): void {
	const layout = currentPetWidgetLayout(videoScreen);
	lastVideoScreen = layout.videoScreen;
	setPetOverlayBounds(win, layout.windowBounds);
	sendPetContentOffset(win, layout.contentOffset, options.resyncContent === true && !layout.contentInSync);
}

function getPetAnchorScreenPoint(win: BrowserWindow): Electron.Point {
	const video = videoScreenRectFromWindow(win.getBounds(), petVideoHitbox);
	return {
		x: Math.round(video.x + video.width / 2),
		y: Math.round(video.y + video.height / 2),
	};
}

function setPetOverlayBounds(win: BrowserWindow, bounds: Electron.Rectangle): void {
	const current = win.getBounds();
	if (
		current.x === bounds.x &&
		current.y === bounds.y &&
		current.width === bounds.width &&
		current.height === bounds.height
	) {
		return;
	}
	win.setBounds(bounds, false);
}

function sendPetContentOffset(win: BrowserWindow, offset: { x: number; y: number }, force = false): void {
	const x = Math.round(offset.x);
	const y = Math.round(offset.y);
	const changed = petContentOffset.x !== x || petContentOffset.y !== y;
	if (!changed && !force) return;
	petContentOffset = { x, y };
	sendPetCommand(win, { type: "set-content-offset", x, y });
}

async function persistPetWindowSize(size: number): Promise<void> {
	const nextSize = normalizePetSize(size);
	if (petConfig.size === nextSize) return;
	petConfig = { ...petConfig, size: nextSize };
	await writePetConfig(petConfig);
}

function schedulePersistPetWindowSize(size: number): void {
	if (persistSizeTimer) {
		clearTimeout(persistSizeTimer);
	}
	persistSizeTimer = setTimeout(() => {
		persistSizeTimer = undefined;
		void persistPetWindowSize(size);
	}, 300);
}

async function persistPetVideoScale(scale: number): Promise<void> {
	const nextScale = normalizePetVideoScale(scale);
	if (petConfig.videoScale === nextScale) return;
	petConfig = { ...petConfig, videoScale: nextScale };
	await writePetConfig(petConfig);
}

async function persistPetVideoBaseSize(actionId: (typeof PET_ACTIONS)[number]["id"], baseSize: number): Promise<void> {
	const nextBaseSize = normalizePetVideoSizeForWindow(baseSize, PET_SIZE_MAX);
	if (getPetVideoBaseSize(petConfig, actionId) === nextBaseSize) return;
	petConfig = {
		...petConfig,
		videoBaseSizeByAction: {
			...petConfig.videoBaseSizeByAction,
			[actionId]: nextBaseSize,
		},
	};
	await writePetConfig(petConfig);
}

function getPetEntryUrl(query: string): string {
	if (devServerUrl) {
		return query.length > 0 ? `${devServerUrl}/pet.html?${query}` : `${devServerUrl}/pet.html`;
	}
	const petEntryUrl = pathToFileURL(join(resDir, "renderer/pet.html"));
	petEntryUrl.search = query;
	return petEntryUrl.toString();
}

function loadPetEntry(win: BrowserWindow): void {
	petContentOffset = currentPetWidgetLayout(
		videoScreenForContentResize({
			lastVideoScreen,
			windowBounds: win.getBounds(),
			hitbox: petVideoHitbox,
		}),
	).contentOffset;
	const query = buildPetQuery(petConfig, petContentOffset);
	const url = getPetEntryUrl(query);
	log.info("load entry", {
		mode: devServerUrl ? "dev-server" : "file",
		devServerUrl,
		url,
		contentOffset: petContentOffset,
	});
	const loadPromise = win.loadURL(url);

	void loadPromise.catch((error: unknown) => {
		log.error("loadURL failed", error);
	});
}

function sendPetCommand(win: BrowserWindow, command: PetCommand): void {
	win.webContents.send(PET_COMMAND_CHANNEL, command);
}

export function sendPetCommandToWindow(command: PetCommand): void {
	if (command.type === "set-state") latestPetStateCommand = command;
	if (!petWindow || petWindow.isDestroyed()) return;
	if (command.type === "set-state" && !petWindowReady) return;
	sendPetCommand(petWindow, command);
}

function syncPetOverlayToAnchor(win: BrowserWindow, anchor = getPetAnchorScreenPoint(win)): void {
	const content = currentPetContent();
	const videoWidth = petVideoHitbox?.width ?? content.anchor.width;
	const videoHeight = petVideoHitbox?.height ?? content.anchor.height;
	applyPetWidgetBounds(win, {
		x: anchor.x - videoWidth / 2,
		y: anchor.y - videoHeight / 2,
		width: videoWidth,
		height: videoHeight,
	});
}

function isCursorOverPetVideo(win: BrowserWindow): boolean {
	if (!petVideoHitbox) return false;
	const cursor = screen.getCursorScreenPoint();
	const bounds = win.getBounds();
	const x = cursor.x - bounds.x;
	const y = cursor.y - bounds.y;
	return (
		x >= petVideoHitbox.x &&
		x <= petVideoHitbox.x + petVideoHitbox.width &&
		y >= petVideoHitbox.y &&
		y <= petVideoHitbox.y + petVideoHitbox.height
	);
}

function syncPetMousePassthroughForCursor(): void {
	if (!petWindow || petWindow.isDestroyed()) return;
	if (windowMoveSession) {
		setPetMousePassthrough(false);
		return;
	}
	setPetMousePassthrough(!isCursorOverPetVideo(petWindow));
}

function startMousePassthroughPolling(): void {
	if (mousePassthroughPollTimer) return;
	tickMousePassthroughPoll();
}

function tickMousePassthroughPoll(): void {
	syncPetMousePassthroughForCursor();
	const win = getLivePetWindow();
	if (!win) return;
	const delay = nextPetMousePollMs({
		dragging: Boolean(windowMoveSession),
		cursor: screen.getCursorScreenPoint(),
		windowBounds: win.getBounds(),
	});
	mousePassthroughPollTimer = setTimeout(tickMousePassthroughPoll, delay);
}

function stopMousePassthroughPolling(): void {
	if (!mousePassthroughPollTimer) return;
	clearTimeout(mousePassthroughPollTimer);
	mousePassthroughPollTimer = undefined;
}

function shouldShowPetDevToolsMenuItem(): boolean {
	return isDevToolsAllowed() || process.env.ASTRAVIA_PET_DEVTOOLS === "1";
}

function destroyPetWindow(): void {
	const win = petWindow;
	if (!win || win.isDestroyed()) {
		petWindow = null;
		return;
	}
	stopMousePassthroughPolling();
	if (!win.webContents.isDestroyed()) {
		sendPetCommand(win, { type: "set-playback", playing: false });
	}
	win.destroy();
}

async function disablePetFromContextMenu(): Promise<void> {
	const nextConfig = { ...petConfig, enabled: false };
	await writePetConfig(nextConfig);
	petConfig = nextConfig;
	destroyPetWindow();
}

function showContextMenu(win: BrowserWindow): void {
	const alwaysOnTop = win.isAlwaysOnTop();
	const template: MenuItemConstructorOptions[] = [
		{
			label: mainT("pet.menuActions"),
			submenu: [
				...PET_ACTIONS.map((action) => ({
					label: mainT(`pet:settings.actions.items.${action.id}.label`),
					click: () => {
						sendPetCommand(win, { type: "set-action", actionId: action.id, source: "user", holdMs: 10_000 });
					},
				})),
				{ type: "separator" as const },
				{
					label: mainT("pet.menuRandomAction"),
					click: () => {
						sendPetCommand(win, { type: "random-action", source: "user", holdMs: 10_000 });
					},
				},
			],
		},
		{
			label: mainT("pet.menuAutoSwitch"),
			type: "checkbox",
			checked: petConfig.autoMode,
			click: (menuItem) => {
				petConfig = { ...petConfig, autoMode: menuItem.checked };
				sendPetCommand(win, { type: "set-auto-mode", enabled: petConfig.autoMode });
			},
		},
		{ type: "separator" },
		{
			label: mainT("pet.menuHide"),
			click: () => {
				void disablePetFromContextMenu().catch((error: unknown) => {
					log.error("hide from context menu failed", error);
					destroyPetWindow();
				});
			},
		},
		{
			label: alwaysOnTop ? mainT("pet.menuCancelAlwaysOnTop") : mainT("pet.menuAlwaysOnTop"),
			click: () => {
				win.setAlwaysOnTop(!alwaysOnTop, "screen-saver");
			},
		},
		...(shouldShowPetDevToolsMenuItem()
			? [
					{ type: "separator" as const },
					{
						label: mainT("pet.openDevTools"),
						click: () => {
							win.webContents.openDevTools({ mode: "detach" });
						},
					},
				]
			: []),
		{ type: "separator" },
		{
			label: mainT("pet.menuClose"),
			click: () => {
				void disablePetFromContextMenu().catch((error: unknown) => {
					log.error("close from context menu failed", error);
					destroyPetWindow();
				});
			},
		},
	];
	Menu.buildFromTemplate(template).popup({ window: win });
}

export function getPetWindow(): BrowserWindow | null {
	return petWindow;
}

export function setPetWindowCreatedListener(listener: (() => void) | undefined): void {
	petWindowCreatedListener = listener;
}

function getLivePetWindow(): BrowserWindow | undefined {
	return petWindow && !petWindow.isDestroyed() ? petWindow : undefined;
}

function getOrCreateEnabledPetWindow(): BrowserWindow | undefined {
	const live = getLivePetWindow();
	if (live) return live;
	if (!petConfig.enabled) return undefined;
	return createPetWindow();
}

export function getPetConfig(): PetConfig {
	return petConfig;
}

export function initializePetWindow(): BrowserWindow | null {
	petConfig = getStoredPetConfig();
	if (!petConfig.enabled) {
		log.info("startup skipped", petConfig);
		return null;
	}
	return createPetWindow();
}

export function createPetWindow(): BrowserWindow {
	petConfig = getStoredPetConfig();
	if (petWindow && !petWindow.isDestroyed()) {
		log.info("reuse existing window", {
			isVisible: petWindow.isVisible(),
			bounds: petWindow.getBounds(),
		});
		return petWindow;
	}

	const initialBounds = getInitialBounds();
	allowProjectRoot(petMediaDir);
	const videos = PET_ACTIONS.map(resolvePetVideo);
	const foundVideos = videos.filter((video) => video.found);
	log.info("create requested", {
		isPackaged: app.isPackaged,
		appRoot,
		resDir,
		buildDir,
		petMediaDir,
		devServerUrl,
		initialBounds,
		foundVideos: foundVideos.map((video) => video.fileName),
		missingVideos: videos.filter((video) => !video.found).map((video) => video.fileName),
		petConfig,
	});

	petWindow = new BrowserWindow({
		...initialBounds,
		frame: false,
		resizable: false,
		movable: false,
		show: false,
		skipTaskbar: true,
		transparent: true,
		enableLargerThanScreen: process.platform === "darwin",
		hasShadow: false,
		alwaysOnTop: petConfig.alwaysOnTop,
		backgroundColor: "#00000000",
		icon: iconPath[process.platform],
		webPreferences: {
			contextIsolation: true,
			nodeIntegration: false,
			preload: petPreloadPath,
		},
	});
	petWindowReady = false;

	isMousePassthroughEnabled = false;
	setPetMousePassthrough(true);
	petWindow.setAlwaysOnTop(petConfig.alwaysOnTop, "screen-saver");
	// macOS: 默认情况下 setVisibleOnAllWorkspaces 会在 UIElementApplication 与
	// ForegroundApplication 之间切换进程类型（transformProcessType），每次调用都会短暂
	// 隐藏窗口和 Dock —— 这正是桌宠开启时的卡顿/闪烁、Dock 图标消失，以及 dev 下 devtools
	// 打不开（进程重新向窗口服务器注册、焦点被打断）的根因。`screen-saver` 层级已能浮在全屏
	// 应用之上，故用 skipTransformProcessType 跳过这次转换，既保留全屏浮层又不丢 Dock、不卡顿。
	petWindow.setVisibleOnAllWorkspaces(true, {
		visibleOnFullScreen: true,
		skipTransformProcessType: true,
	});
	petWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
	petWindow.webContents.on("preload-error", (_event, preloadPathForError, error) => {
		log.error("preload-error", { preloadPath: preloadPathForError, error });
	});
	petWindow.webContents.on("context-menu", (event) => {
		event.preventDefault();
		if (!petWindow || petWindow.isDestroyed()) return;
		showContextMenu(petWindow);
	});
	petWindow.on("system-context-menu", (event) => {
		event.preventDefault();
		if (!petWindow || petWindow.isDestroyed()) return;
		showContextMenu(petWindow);
	});
	const handleDisplayMetricsChanged = () => {
		if (!petWindow || petWindow.isDestroyed()) return;
		syncPetOverlayToAnchor(petWindow);
	};
	screen.on("display-added", handleDisplayMetricsChanged);
	screen.on("display-removed", handleDisplayMetricsChanged);
	screen.on("display-metrics-changed", handleDisplayMetricsChanged);
	petWindow.on("ready-to-show", () => {
		if (!petWindow || petWindow.isDestroyed()) return;
		petWindow.showInactive();
		log.info("ready-to-show", {
			isVisible: petWindow.isVisible(),
			bounds: petWindow.getBounds(),
			isAlwaysOnTop: petWindow.isAlwaysOnTop(),
		});
	});
	petWindow.webContents.on("did-finish-load", () => {
		if (!petWindow || petWindow.isDestroyed()) return;
		petWindowReady = true;
		sendPetContentOffset(petWindow, petContentOffset, true);
		if (latestPetStateCommand) sendPetCommand(petWindow, latestPetStateCommand);
		petWindowCreatedListener?.();
		log.info("did-finish-load", {
			url: petWindow.webContents.getURL(),
			isVisible: petWindow.isVisible(),
			bounds: petWindow.getBounds(),
		});
	});
	petWindow.on("closed", () => {
		screen.off("display-added", handleDisplayMetricsChanged);
		screen.off("display-removed", handleDisplayMetricsChanged);
		screen.off("display-metrics-changed", handleDisplayMetricsChanged);
		stopMousePassthroughPolling();
		petVideoHitbox = undefined;
		petContentLayout = undefined;
		lastVideoScreen = undefined;
		petContentOffset = { ...DEFAULT_PET_CONTENT_OFFSET };
		windowMoveSession = undefined;
		windowResizeSession = undefined;
		isMousePassthroughEnabled = false;
		petWindowReady = false;
		petWindow = null;
		log.info("closed");
	});
	petWindow.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
		log.error("did-fail-load", {
			errorCode,
			errorDescription,
			validatedURL,
			isMainFrame,
		});
	});

	loadPetEntry(petWindow);
	return petWindow;
}

export function showPetWindow(): BrowserWindow {
	const win = petWindow && !petWindow.isDestroyed() ? petWindow : createPetWindow();
	if (!win.isVisible()) {
		win.showInactive();
	}
	log.info("show requested", {
		isVisible: win.isVisible(),
		bounds: win.getBounds(),
	});
	return win;
}

export function applyPetConfig(config: PetConfig): void {
	petConfig = normalizePetConfig(config);

	if (!petConfig.enabled) {
		destroyPetWindow();
		log.debug("config applied destroyed", petConfig);
		return;
	}

	const win = petWindow && !petWindow.isDestroyed() ? petWindow : createPetWindow();
	win.setAlwaysOnTop(petConfig.alwaysOnTop, "screen-saver");
	if (!win.isVisible()) {
		win.showInactive();
	}
	sendPetCommand(win, { type: "set-auto-mode", enabled: petConfig.autoMode });
	sendPetCommand(win, { type: "set-debug-frame", enabled: petConfig.debugFrame });
	sendPetCommand(win, { type: "set-video-scale", scale: petConfig.videoScale });
	const bubbleDecorUrl = resolvePetBubbleDecorUrl(petConfig.bubbleStyleId);
	sendPetCommand(win, {
		type: "set-bubble-style",
		styleId: petConfig.bubbleStyleId,
		...(bubbleDecorUrl ? { decorUrl: bubbleDecorUrl } : {}),
	});
	for (const action of PET_ACTIONS) {
		sendPetCommand(win, {
			type: "set-video-base-size",
			actionId: action.id,
			baseSize: getPetVideoBaseSize(petConfig, action.id),
		});
	}
	log.debug("config applied", {
		petConfig,
		isVisible: win.isVisible(),
		bounds: win.getBounds(),
	});
}

export async function resizePetWindowByWheel(deltaY: number): Promise<void> {
	if (typeof deltaY !== "number" || !Number.isFinite(deltaY) || deltaY === 0) return;
	const win = getOrCreateEnabledPetWindow();
	if (!win) return;
	const direction = deltaY < 0 ? 1 : -1;
	const nextSize = normalizePetSize(petConfig.size + direction * PET_SIZE_STEP);
	if (nextSize === petConfig.size) return;
	await persistPetWindowSize(nextSize);
	applyPetWidgetBounds(
		win,
		videoScreenForContentResize({
			lastVideoScreen,
			windowBounds: win.getBounds(),
			hitbox: petVideoHitbox,
		}),
	);
}

export function beginPetWindowMove(): void {
	const win = getOrCreateEnabledPetWindow();
	if (!win) return;
	const startCursor = screen.getCursorScreenPoint();
	windowMoveSession = {
		startAnchor: getPetAnchorScreenPoint(win),
		startCursor,
		lastCursor: startCursor,
	};
}

export function movePetWindow(): void {
	const session = windowMoveSession;
	if (!session) return;
	const win = getLivePetWindow();
	if (!win) return;
	const cursor = screen.getCursorScreenPoint();
	if (cursor.x === session.lastCursor.x && cursor.y === session.lastCursor.y) return;

	const anchor = {
		x: Math.round(session.startAnchor.x + cursor.x - session.startCursor.x),
		y: Math.round(session.startAnchor.y + cursor.y - session.startCursor.y),
	};
	windowMoveSession = { ...session, lastCursor: cursor };
	syncPetOverlayToAnchor(win, anchor);
}

export function endPetWindowMove(): void {
	windowMoveSession = undefined;
	syncPetMousePassthroughForCursor();
}

export function beginPetWindowResize(corner: PetResizeCorner): void {
	windowResizeSession = {
		corner,
	};
}

export async function setPetWindowSize(size: number, corner?: PetResizeCorner): Promise<void> {
	if (!Number.isFinite(size)) return;
	const nextSize = normalizePetSize(size);
	const session = windowResizeSession && windowResizeSession.corner === corner ? windowResizeSession : undefined;
	if (session) {
		return;
	}
	schedulePersistPetWindowSize(nextSize);
}

export function setPetWindowContentSize(content: number | PetContentBounds): void {
	const win = getLivePetWindow();
	if (!win) return;
	petContentLayout = normalizePetContentBounds(content);
	applyPetWidgetBounds(
		win,
		videoScreenForContentResize({
			lastVideoScreen,
			windowBounds: win.getBounds(),
			hitbox: petVideoHitbox,
		}),
		{ resyncContent: true },
	);
}

export async function endPetWindowResize(size: number): Promise<void> {
	windowResizeSession = undefined;
	if (!Number.isFinite(size)) return;
	const nextSize = normalizePetSize(size);
	await persistPetWindowSize(nextSize);
}

/** 设置页的动作预览要用的素材清单：每个动作一条，素材缺失也要列出来（卡片上标「缺素材」）。 */
export function listPetActionVideos(): Array<{ id: (typeof PET_ACTIONS)[number]["id"]; found: boolean; url?: string }> {
	return PET_ACTIONS.map((action) => {
		const video = resolvePetVideo(action);
		return {
			id: action.id,
			found: video.found,
			...(video.url ? { url: video.url } : {}),
		};
	});
}

export async function resizePetVideoByWheel(
	actionId: (typeof PET_ACTIONS)[number]["id"],
	deltaY: number,
): Promise<void> {
	if (typeof deltaY !== "number" || !Number.isFinite(deltaY) || deltaY === 0) return;
	const win = getOrCreateEnabledPetWindow();
	if (!win) return;
	const direction = deltaY < 0 ? 1 : -1;
	const currentSize = getPetScaledVideoSize(petConfig, actionId);
	const nextSize = normalizePetVideoSize(currentSize + direction * PET_VIDEO_SIZE_STEP);
	const nextScale = getPetVideoScaleForSize(petConfig, actionId, nextSize);
	if (nextScale === petConfig.videoScale) return;
	await persistPetVideoScale(nextScale);
	sendPetCommand(win, {
		type: "set-video-scale",
		scale: nextScale,
	});
}

export function setPetMousePassthrough(enabled: boolean): void {
	const win = petWindow && !petWindow.isDestroyed() ? petWindow : undefined;
	if (!win) return;
	if (enabled && windowMoveSession) return;
	if (isMousePassthroughEnabled === enabled) return;
	isMousePassthroughEnabled = enabled;
	// 小窗内仍有透明像素（气泡与精灵之间的空隙）。不要用 { forward: true }：
	// forward 会把 mousemove 送进桌宠页，CSS cursor-move 会在空隙上抢下层光标。
	// 命中检测仍由主进程轮询 screen 光标 + video hitbox 完成。
	if (enabled) {
		win.setIgnoreMouseEvents(true);
	} else {
		win.setIgnoreMouseEvents(false);
	}
}

export function setPetVideoHitbox(hitbox: PetVideoHitbox | undefined): void {
	const win = petWindow && !petWindow.isDestroyed() ? petWindow : undefined;
	const bounds = win?.getBounds();
	if (hitbox && bounds && hitbox.width > 0 && hitbox.height > 0) {
		const left = Math.max(0, Math.round(hitbox.x));
		const top = Math.max(0, Math.round(hitbox.y));
		const right = Math.min(bounds.width, Math.round(hitbox.x + hitbox.width));
		const bottom = Math.min(bounds.height, Math.round(hitbox.y + hitbox.height));
		petVideoHitbox =
			right > left && bottom > top
				? {
						x: left,
						y: top,
						width: right - left,
						height: bottom - top,
					}
				: undefined;
	} else {
		petVideoHitbox = undefined;
	}
	if (petVideoHitbox) {
		startMousePassthroughPolling();
		syncPetMousePassthroughForCursor();
		return;
	}
	stopMousePassthroughPolling();
	setPetMousePassthrough(true);
}

export async function setPetVideoBaseSize(
	actionId: (typeof PET_ACTIONS)[number]["id"],
	baseSize: number,
): Promise<void> {
	const win = getOrCreateEnabledPetWindow();
	if (!win) return;
	const nextBaseSize = normalizePetVideoSizeForWindow(baseSize, PET_SIZE_MAX);
	await persistPetVideoBaseSize(actionId, nextBaseSize);
	sendPetCommand(win, {
		type: "set-video-base-size",
		actionId,
		baseSize: nextBaseSize,
	});
}
