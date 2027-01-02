import "./telemetry/bootstrap.js";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { URL } from "node:url";
import { ASTRAVIA_HOME_ENV, getAstraviaHomePath } from "@astravia/action-rpc";
import { setClientVersion } from "@astravia/ai";
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, powerMonitor, protocol, session, shell } from "electron";
import type { ExternalApplicationKind } from "../preload/api-types/system.js";
import { resolveAppUserModelId } from "../shared/app-icon.js";
import { APP_RUNTIME_NAME } from "../shared/app-identity.js";
import { isCloudBuildEnabled } from "../shared/feature-flags.js";
import { PLUGIN_PACKAGE_OPEN_EVENT } from "../shared/plugin-ipc.js";
import { stopAllOpenMarketplaceMcpRuntimes } from "./abilities/open-marketplace/open-marketplace-mcp-runtime-host.js";
import { prewarmDesktopApplicationMcp } from "./agent-runtime/composition.js";
import { desktopSwarmActivity } from "./agent-swarm/swarm-activity.js";
import { ActionApprovalBroker } from "./app-actions/approval-broker.js";
import { createAppActionSystem } from "./app-actions/index.js";
import { createActionRpcRuntime } from "./app-actions/rpc.js";
import { createAppDebugRuntime } from "./app-debug/index.js";
import { createDebugRpcRuntime } from "./app-debug/rpc.js";
import { configureRendererCdp } from "./app-debug/ui/renderer-cdp.js";
import { applyAppIcon, prepareWindowsAppIcon } from "./app-icon/app-icon-service.js";
import { registerAppLifecycleIpc } from "./app-lifecycle.js";
import { installApplicationMenu } from "./app-menu.js";
import { initializeAppMonitor, shutdownAppMonitor } from "./app-monitor/app-monitor-service.js";
import { shutdownBatchTaskExecutor } from "./batch-tasks/batch-task-executor.js";
import { initializeDesktopBatchTaskService } from "./batch-tasks/batch-task-service.js";
import { shutdownBrowserAutomationService } from "./browser-automation/index.js";
import { detectCliMode } from "./cli/detect-cli-mode.js";
import type { CloudMainHandle } from "./cloud/index.js";
import { readDesktopConfig } from "./config/desktop-config-store.js";
import { getDesktopBusySessionPaths } from "./conversations/desktop-busy-session-paths.js";
import { prewarmConversationOwnership } from "./conversations/desktop-conversation-service.js";
import { startLocalCrashReporter } from "./crash-dumps.js";
import { ensureAstraviaCommandShim, ensureDevAstraviaCliShim, ensureDevCliShim } from "./dev-cli-shim.js";
import { getDiagnosticsLogPath, installChromiumFetchForMain, installMainDiagnostics } from "./diagnostics.js";
import { listExternalApplications, openPathWithApplication, openPathWithDefaultApplication } from "./external-apps.js";
import { fixPathAsync } from "./fix-path.js";
import { initAppLanguage } from "./i18n/index.js";
import { getImHost } from "./im-host/index.js";
import { cleanupOldImageCaches } from "./image-cache/image-cache-service.js";
import { syncAppshotGesture } from "./ipc/appshot.js";
import { disposeAllRemoteDirectoryWatchers, persistAstraviaCliPaths } from "./ipc/fs.js";
import { registerI18nIpc } from "./ipc/i18n.js";
import {
	type IpcTeardown,
	registerAllIpc,
	registerBatchTasksIpc,
	registerSchedulerIpc,
	teardownAllIpc,
} from "./ipc/index.js";
import { syncQuickPanelTrigger } from "./ipc/quickpanel.js";
import { disposeAllTerminals, hasActiveTerminals } from "./ipc/terminal.js";
import { registerKnowledgeIpc } from "./knowledge/ipc.js";
import { reloadKnowledgePoller, shutdownKnowledgePoller } from "./knowledge/poller.js";
import { getLocalRpcServerEndpointFilePath } from "./local-rpc/endpoint-file.js";
import { type DesktopLocalRpcServerHandle, startDesktopLocalRpcServer } from "./local-rpc/server.js";
import { getAppLogger } from "./logger.js";
import { createMemorySampler } from "./memory/memory-sampler.js";
import { startPresetModelsAutoSync } from "./models/presets/sync.js";
import { openExternalUrl } from "./open-external.js";
import { startPetIdleGuard } from "./pet/pet-idle-guard.js";
import { initializePetWindow } from "./pet-window.js";
import { stopAllPluginSpawns } from "./plugins/command-spawner.js";
import { PluginActionService } from "./plugins/plugin-action-service.js";
import {
	discoverSystemPlugins,
	listPlugins,
	onPluginsChanged,
	pluginDevLinkService,
} from "./plugins/plugin-catalog.js";
import { startConfiguredPluginDevWatches } from "./plugins/plugin-dev-bootstrap.js";
import { stopAllPluginDevWatches } from "./plugins/plugin-dev-watch.js";
import { migrateLegacyPluginSettings } from "./plugins/plugin-legacy-settings-migration.js";
import { pluginPackageOpenQueue } from "./plugins/plugin-package-open-queue.js";
import {
	APP_ASSET_PROTOCOL_PRIVILEGE,
	FILE_PROTOCOL_PRIVILEGE,
	MEDIA_PROTOCOL_PRIVILEGE,
	PLUGIN_PROTOCOL_PRIVILEGES,
	THEME_PROTOCOL_PRIVILEGE,
} from "./protocol-privileges.js";
import { refreshDesktopProxy } from "./proxy/proxy-host.js";
import { stopAllUiohookConsumers } from "./quickpanel-trigger.js";
import { createQuickPanelWindow } from "./quickpanel-window.js";
import { executeBeforeQuit, setQuitCleanup } from "./quit-cleanup.js";
import {
	getDesktopRemoteAccessManager,
	shutdownDesktopRemoteAccess,
} from "./remote-control/desktop-remote-access-instance.js";
import {
	startDesktopRemoteDesktopHost,
	stopDesktopRemoteDesktopHost,
} from "./remote-control/desktop-remote-desktop-host.js";
import { RemotePluginCallBridge } from "./remote-control/remote-plugin-call.js";
import { RemotePluginViewsHost } from "./remote-control/remote-plugin-views.js";
import { configureRemoteVideoEncoding } from "./remote-control/remote-video-encoding.js";
import { startRendererAfterSessionPreparation } from "./renderer-startup.js";
import {
	beginSharedRuntimeShutdown,
	disposeSharedRuntime,
	getSharedRuntime,
	onSharedRuntimeCreated,
	peekSharedRuntime,
} from "./runtime.js";
import { getRuntimeManager } from "./runtimes/manager.js";
import { initializeSandboxCapability } from "./sandbox/capability.js";
import { createDesktopSchedulerDependencies } from "./scheduler/desktop-scheduler-wiring.js";
import { initScheduler, shutdownScheduler } from "./scheduler/scheduler.js";
import { initializeDesktopSchedulerService } from "./scheduler/scheduler-service.js";
import { acquireSingleInstanceLockWithRetry } from "./single-instance-lock.js";
import { disposeSshPortForwardService } from "./ssh/port-forward-service.js";
import { disposeSshRuntime } from "./ssh/ssh-runtime.js";
import { createStartupTrace } from "./startup-trace.js";
import { initializeMainTelemetry, shutdownMainTelemetry } from "./telemetry/index.js";
import {
	createTray,
	getHideToTrayOnClose,
	getTray,
	rebuildTrayContextMenu,
	setHideToTrayOnClose,
} from "./tray-manager.js";
import { resetUiZoom, stepUiZoom } from "./ui-zoom/ui-zoom-service.js";
import { consumePendingUpdateRelaunch, hasPendingUpdateRelaunch } from "./update-relaunch-marker.js";
import { getAppVersion, runUpgradeE2e, updaterService } from "./updater.js";
import { applyWindowBackgroundColor } from "./window-background.js";
import {
	createWindow,
	getMainWindow,
	loadMainWindow,
	markMainWindowBootPainted,
	markMainWindowRendererReady,
	revealMainWindow,
	setMainWindow,
	setRendererSuspendedListener,
	setRendererSuspensionBlocked,
	setRendererSuspensionBlocker,
	showMainWindow,
	wakeSuspendedMainWindowRenderer,
} from "./window-manager.js";
import { initWindowsTaskbarIdentity } from "./windows-taskbar-identity.js";
import { startDesktopWorktreeAutoCleanup } from "./worktrees/worktree-auto-cleanup-host.js";

configureRemoteVideoEncoding(app.commandLine, process.platform, process.versions.chrome ?? "");

// 启动早期异步修复 GUI 进程的 PATH(补回 homebrew 等登录 shell 路径),不阻塞
// app.whenReady() 和首屏窗口创建。详见 fix-path.ts。
void fixPathAsync();

const PROTOCOL = "astravia";
// AppUserModelID 定义在 shared/app-icon：图标服务绑定窗口时用的是同一份。
// 三处（打包 appId、安装器、窗口绑定）不一致时任务栏会把同一个应用当成两个。
// registerSchemesAsPrivileged 整个进程只能调用一次且须在 ready 前：
// 所有自定义 scheme（插件、主题、应用资源、媒体流）的特权声明在此合并注册。
protocol.registerSchemesAsPrivileged([
	...PLUGIN_PROTOCOL_PRIVILEGES,
	THEME_PROTOCOL_PRIVILEGE,
	MEDIA_PROTOCOL_PRIVILEGE,
	FILE_PROTOCOL_PRIVILEGE,
	APP_ASSET_PROTOCOL_PRIVILEGE,
]);
const isMac = process.platform === "darwin";
const appRoot = app.isPackaged ? app.getAppPath() : process.cwd();
const devMainEntryPath = join(appRoot, "dist/main/index.js");
const packagedCliBinaryName = process.platform === "win32" ? "astravia.exe" : "astravia";
const packagedCliPlatformTag = `${process.platform}-${process.arch}`;
const packagedCliAppPath = join(process.resourcesPath, "cli-app", "bin", packagedCliPlatformTag, packagedCliBinaryName);
// 轻量探测一次性 CLI / agent-rpc 模式：只扫描 argv，各命令模块在 whenReady 后
// 按需动态导入，避免提前把完整 CLI 依赖图求值进常驻桌面主进程或短生命周期子进程。
// 次序与各命令解析器优先级一致（ocr > action > pdf > help > agent-rpc）。
// `--agent-rpc` 是 IM sidecar 的判别位：命中时直接短路进 coding-agent 的 main 并跳过
// 下方全部 UI/IPC bring-up，见 cli/agent-rpc-command.ts。
const cliMode = detectCliMode(process.argv);
const isCliMode = cliMode !== null;
const isAgentRpcMode = cliMode === "agent-rpc";

initializeMainTelemetry({ enabled: !isCliMode });

// 给 V8 老生代一个明确上限：超过会抛 `RangeError: Invalid string length` /
// JS heap out of memory，能被 uncaughtException 接到并落盘栈；否则任 RSS 自然
// 膨胀，最终被 Linux OOM Killer SIGKILL，进程静默消失、连一行日志都来不及写。
// 4096MB 是当前桌面端图片/PDF/批量任务工作集的经验上限，未来如果常驻数据更大
// 再上调；CLI 模式跑短任务，沿用默认值即可。
if (!isCliMode) {
	app.commandLine.appendSwitch("js-flags", "--max-old-space-size=4096");
	if (isMac) {
		// Electron 37 (Chromium 138) 在 macOS 上默认启用 SkiaGraphite，在毛玻璃窗口 +
		// 全屏 backdrop-filter 浮层上会触发 GPU 合成卡顿；回退到 Ganesh Metal。
		const disabled = app.commandLine
			.getSwitchValue("disable-features")
			.split(",")
			.map((value) => value.trim())
			.filter(Boolean);
		if (!disabled.some((value) => value.split(/[<:]/)[0] === "SkiaGraphite")) {
			app.commandLine.appendSwitch("disable-features", [...disabled, "SkiaGraphite"].join(","));
		}
	}
	// 尽早启动，覆盖 ready 之前就可能发生的原生崩溃（例如拉起 GPU / 渲染进程时 Chromium 自己 CHECK 失败）。
	startLocalCrashReporter();
}

// agent-rpc mode talks to its parent over stdout via the coding-agent
// RPC protocol (NDJSON). Two console-related hazards we have to defuse:
//
//   1) installMainDiagnostics() monkey-patches console.log into a file
//      logger. coding-agent's RPC output goes through `console.log` so
//      the patch would swallow every response and the sidecar hangs on
//      handshake. Skip it.
//   2) Other main-process modules (installChromiumFetchForMain,
//      registerLocalNetworkAccess, sandbox probes…) call `console.log`
//      for status. With (1) skipped, those land on raw stdout and
//      interleave with RPC NDJSON, corrupting the protocol. Redirect
//      every console method to stderr in agent-rpc mode so the only
//      thing on stdout is coding-agent's own JSON.
if (isAgentRpcMode) {
	const writeStderr = (level: string, args: unknown[]) => {
		const line = args.map((a) => (typeof a === "string" ? a : JSON.stringify(a, null, 0))).join(" ");
		process.stderr.write(`[${level}] ${line}\n`);
	};
	console.log = (...args: unknown[]) => writeStderr("log", args);
	console.info = (...args: unknown[]) => writeStderr("info", args);
	console.warn = (...args: unknown[]) => writeStderr("warn", args);
	console.error = (...args: unknown[]) => writeStderr("error", args);
	console.debug = (...args: unknown[]) => writeStderr("debug", args);
	// Quietly swallow stdin errors so a parent-side EPIPE / ECONNRESET
	// doesn't surface as a Node unhandledException before readline has
	// a chance to attach its own listeners. Deliberately do NOT call
	// resume() here — that would drain bytes the downstream readline
	// expects to read as the handshake line.
	if (process.stdin) {
		process.stdin.on("error", () => {});
	}
} else {
	installMainDiagnostics();
}
const mainLog = getAppLogger("main");
/**
 * 启动阶段打点：每个阶段一行 `[startup] <label> at=…ms delta=…ms`。
 * Windows「启动后无响应 / 闪退」只有用户日志能定性，所以这里覆盖到首屏与真实内容可见为止，
 * 并把进程启动前的 Electron 引导、单实例锁等待一起算进 at。
 */
const startupTrace = createStartupTrace({ log: mainLog });
startupTrace.mark("main-module-loaded");
/** 项目自建的 Cloudflare 中继；用户可在配置里改成自己的部署。换托管时改这个域名的指向，不改地址。 */
const DEFAULT_REMOTE_RELAY_BASE_URL = "wss://relay.astravia.dev";
/** 以前的默认中继：之前配对的手机还记着它，电脑在那里也等着，直到告诉过手机新地址。 */
const LEGACY_REMOTE_RELAY_BASE_URLS: readonly string[] = [];
const rendererCdp = configureRendererCdp({
	isCliMode,
	isPackaged: app.isPackaged,
	devServerUrl: process.env.ASTRAVIA_DESKTOP_DEV_URL,
	portValue: process.env.ASTRAVIA_DEBUG_CDP_PORT,
});
process.env[ASTRAVIA_HOME_ENV] = getAstraviaHomePath();

if (isCliMode) {
	const cliUserDataDir =
		cliMode === "ocr"
			? "astravia-ocr-cli"
			: cliMode === "pdf"
				? "astravia-pdf-cli"
				: cliMode === "action"
					? `astravia-action-cli-${process.pid}`
					: cliMode === "help"
						? `astravia-help-cli-${process.pid}`
						: `astravia-agent-rpc-${process.pid}`;
	app.setPath("userData", join(tmpdir(), cliUserDataDir));
	app.commandLine.appendSwitch("disable-gpu");
	app.commandLine.appendSwitch("disable-gpu-shader-disk-cache");
	app.commandLine.appendSwitch("disk-cache-size", "0");
	// Linux: the CLI/agent-rpc child is a headless Electron spawned from
	// within the parent Electron (im-gateway → coding-agent-spec bin =
	// process.execPath + --agent-rpc). Chromium's setuid/namespace sandbox
	// frequently fails to initialize for such a nested spawn (no suid
	// chrome-sandbox, restricted unprivileged user namespaces), and
	// `app.whenReady()` then never resolves — the IM host sees a 10s
	// "handshake timed out" with no child stderr because runAgentRpcCommand
	// runs inside whenReady(). The child renders no untrusted web content,
	// so disabling the sandbox here is safe. `disable-dev-shm-usage` avoids
	// the related /dev/shm-too-small hang on minimal Linux setups.
	if (process.platform === "linux") {
		app.commandLine.appendSwitch("no-sandbox");
		app.commandLine.appendSwitch("disable-dev-shm-usage");
	}
	// CLI mode is agent-driven: keep stderr clean of Electron's dev-time
	// security advisories so callers can rely on stderr being structured
	// NDJSON progress + errors only.
	process.env.ELECTRON_DISABLE_SECURITY_WARNINGS = "true";
}

// app 名字必须在任何 safeStorage 调用之前固定，且开发态与打包版取同一个值：
// safeStorage 按 app 名字定位主密钥，名字分叉会让两侧各持一把密钥，
// 共享 ~/.astravia 时表现为凭据"丢失"并互相覆盖（见 shared/app-identity.ts）。
app.name = APP_RUNTIME_NAME;

let ipcTeardown: IpcTeardown | undefined;
let teardownSchedulerIpc: (() => void) | undefined;
let teardownBatchTasksIpc: (() => void) | undefined;
let stopPresetAutoSync: (() => void) | undefined;
let stopSponsorRefresh: (() => void) | undefined;
let stopWorktreeAutoCleanup: (() => void) | undefined;
let localRpcServer: DesktopLocalRpcServerHandle | undefined;
let appMonitorInitializationPromise: Promise<void> | undefined;

function ensureAppMonitorInitialized(): Promise<void> {
	appMonitorInitializationPromise ??= initializeAppMonitor();
	return appMonitorInitializationPromise;
}

function attachMainWindowLifecycle(mainWindow: BrowserWindow): void {
	const sendWindowMaximizedChanged = () => {
		mainWindow.webContents.send("astravia:window:maximized-changed", mainWindow.isMaximized());
	};
	mainWindow.on("maximize", sendWindowMaximizedChanged);
	mainWindow.on("unmaximize", sendWindowMaximizedChanged);

	// 全屏不进最大化事件序列（macOS 上两者完全独立），需要单独广播，
	// 否则宿主标签栏的全屏切换按钮无法跟着系统行为（Esc / 绿灯）同步状态。
	const sendWindowFullScreenChanged = () => {
		mainWindow.webContents.send("astravia:window:full-screen-changed", mainWindow.isFullScreen());
	};
	mainWindow.on("enter-full-screen", sendWindowFullScreenChanged);
	mainWindow.on("leave-full-screen", sendWindowFullScreenChanged);

	// On macOS: close button hides window (follows macOS platform convention)
	// On Windows/Linux: close button hides to tray
	mainWindow.on("close", (event) => {
		if (isMac) {
			const appAny = app as typeof app & { isQuitting?: boolean };
			if (!appAny.isQuitting) {
				event.preventDefault();
				getMainWindow()?.hide();
				return;
			}
		} else if (getHideToTrayOnClose() && getTray()) {
			const appAny = app as typeof app & { isQuitting?: boolean };
			if (!appAny.isQuitting) {
				event.preventDefault();
				getMainWindow()?.hide();
				rebuildTrayContextMenu();
			}
		}
	});

	mainWindow.on("closed", () => {
		setMainWindow(null);
		if (ipcTeardown) {
			teardownAllIpc(ipcTeardown);
			ipcTeardown = undefined;
		}
		if (teardownSchedulerIpc) {
			teardownSchedulerIpc();
			teardownSchedulerIpc = undefined;
		}
		if (teardownBatchTasksIpc) {
			teardownBatchTasksIpc();
			teardownBatchTasksIpc = undefined;
		}
		stopWorktreeAutoCleanup?.();
		stopWorktreeAutoCleanup = undefined;
		stopSponsorRefresh?.();
		stopSponsorRefresh = undefined;
		if (stopPresetAutoSync) {
			stopPresetAutoSync();
			stopPresetAutoSync = undefined;
		}
	});
}

// Register the astravia:// protocol for pairing invites and other deep links.
// Deferred until after renderer content paint (with isDefaultProtocolClient guard)
// so Windows cold start avoids synchronous HKCU registry writes before app.whenReady().
function registerProtocolClient(): void {
	if (isCliMode) return;
	if (!app.isPackaged && process.platform === "win32") {
		if (!app.isDefaultProtocolClient(PROTOCOL, process.execPath, [devMainEntryPath])) {
			app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [devMainEntryPath]);
		}
		return;
	}
	if (!app.isDefaultProtocolClient(PROTOCOL)) {
		app.setAsDefaultProtocolClient(PROTOCOL);
	}
}

const windowsTaskbarIdentity = isCliMode ? undefined : initWindowsTaskbarIdentity();

function syncWindowsTaskbarIdentity(): void {
	windowsTaskbarIdentity?.sync().catch((err) => {
		mainLog.warn("failed to sync Windows shortcuts", err);
	});
}

// 云服务模块句柄：lite 构建（ASTRAVIA_CLOUD_ENABLED=false）恒为 null。
let cloudMain: CloudMainHandle | null = null;

function handleProtocolUrl(rawUrl: string): void {
	try {
		const parsed = new URL(rawUrl);
		// OAuth 回调（astravia://oauth/callback）由 cloud 模块处理；
		// lite 构建没有 cloud 模块，深链直接忽略。
		cloudMain?.handleProtocolUrl(parsed);
	} catch {
		// Ignore malformed URLs
	}
}

function receiveProtocolUrl(rawUrl: string): void {
	handleProtocolUrl(rawUrl);
	const mainWindow = getMainWindow();
	if (mainWindow) {
		if (mainWindow.isMinimized()) mainWindow.restore();
		// loopback 回调时前台是浏览器，只 focus 窗口不足以把应用抢回来。
		if (isMac) app.focus({ steal: true });
		mainWindow.focus();
	}
}

// 模型请求自报版本（OpenCode 的 User-Agent），版本号随发版自动跟上。
setClientVersion(getAppVersion());

// macOS: app may already be running when protocol URL is opened
app.on("open-url", (event, url) => {
	event.preventDefault();
	receiveProtocolUrl(url);
});

// Windows/Linux: second instance passes URL via argv
// 更新交棒后新进程可能在旧进程还没释放锁的时候就启动（Electron 在 shutdown 期间才
// spawn relaunch 目标，Windows 看门狗还会自行拉起一次）。此时直接放弃会走 exit(0)
// 静默消失，用户看到的是「点了重启，桌面没有应用」——所以只在更新重启时有限重试。
const relaunchingAfterUpdate = !isCliMode && hasPendingUpdateRelaunch(getAstraviaHomePath());
startupTrace.mark("single-instance-lock-check-start");
const gotSingleLock = isCliMode
	? true
	: acquireSingleInstanceLockWithRetry(() => app.requestSingleInstanceLock(), {
			retry: relaunchingAfterUpdate,
		});
startupTrace.mark("single-instance-lock-check-end");
if (!isCliMode) pluginPackageOpenQueue.enqueueFromArgv(process.argv);

// macOS Finder sends associated files through open-file. The queue holds
// startup events until the window can show the install authorization.
app.on("open-file", (event, filePath) => {
	if (!pluginPackageOpenQueue.enqueue(filePath)) return;
	event.preventDefault();
});

if (!gotSingleLock) {
	// 锁被另一个活着的实例持有：Electron 已经把这次启动转交给它（second-instance），
	// 本进程必须退出。旧代码只 exit(0)，用户在任务管理器里看到「启动一下又没了」，
	// 日志里却什么都没有。这里留下可检索的痕迹，用来区分「被转交」和「真的崩了」。
	mainLog.warn("[startup] single instance lock not acquired; exiting", {
		relaunchingAfterUpdate,
		cliMode: isCliMode,
	});
	startupTrace.mark("single-instance-lock-missing-exit");
	app.exit(0);
} else {
	app.on("second-instance", (_event, argv) => {
		const protocolUrl = argv.find((arg) => arg.startsWith(`${PROTOCOL}://`));
		if (protocolUrl) {
			handleProtocolUrl(protocolUrl);
		}
		pluginPackageOpenQueue.enqueueFromArgv(argv);
		showMainWindow();
	});
	/*
	 * Windows 只在「同一 AppUserModelID」上把窗口、任务栏按钮和固定到任务栏的快捷方式
	 * 认成同一个应用。不设时 Electron 用自己的默认 id，用户把应用固定到任务栏后，那个
	 * 快捷方式与运行中的窗口分属两个应用，图标只能退到 Electron 的内建图（看起来像
	 * React 图标）。安装器的 [Icons] 段写同一个 id，两边才对齐。
	 *
	 * 同一个 id 也意味着「同一个任务栏按钮只有一张图」：开发壳跑的是 electron.exe，跟已安装
	 * 的正式版共用一个 id 时会被并到一起，图标取系统给那个 id 记住的那张。所以开发壳用
	 * `.dev` 的独立 id（见 resolveAppUserModelId），它才能跟在设置里选的图标走。
	 */
	if (process.platform === "win32") app.setAppUserModelId(resolveAppUserModelId(app.isPackaged));

	app.whenReady().then(async () => {
		startupTrace.mark("app-ready");
		if (cliMode === "pdf") {
			const { parsePdfCliCommand, runPdfCliCommand } = await import("./cli/pdf-command.js");
			const command = parsePdfCliCommand(process.argv);
			const exitCode = command ? await runPdfCliCommand(command) : 1;
			// `app.quit()` does not honour `process.exitCode` reliably on macOS —
			// the graceful-quit flow can race with stdio flush and end up reporting
			// 0. Use `app.exit()` for headless one-shot CLI invocations.
			app.exit(exitCode);
			return;
		}

		if (cliMode === "ocr") {
			const { parseOcrCliCommand, runOcrCliCommand } = await import("./cli/ocr-command.js");
			const command = parseOcrCliCommand(process.argv);
			const exitCode = command ? await runOcrCliCommand(command) : 1;
			app.exit(exitCode);
			return;
		}

		if (cliMode === "action") {
			const { parseActionCliCommand, runActionCliCommand } = await import("./cli/action-command.js");
			const command = parseActionCliCommand(process.argv);
			const exitCode = command ? await runActionCliCommand(command) : 1;
			app.exit(exitCode);
			return;
		}

		if (cliMode === "help") {
			const { runHelpCliCommand } = await import("./cli/help-command.js");
			const exitCode = runHelpCliCommand();
			app.exit(exitCode);
			return;
		}

		if (cliMode === "agent-rpc") {
			const { parseAgentRpcCommand, runAgentRpcCommand } = await import("./cli/agent-rpc-command.js");
			const agentRpcArgs = parseAgentRpcCommand(process.argv);
			if (agentRpcArgs === null) {
				app.exit(1);
				return;
			}
			// agent-rpc 子进程会发出 LLM 网络请求；macOS 15 Local Network
			// Privacy 会拦截 Node 默认 fetch 对私网地址的访问。改为直接使用
			// electron.net.fetch（Chromium 网络栈），不在启动时发送探测连接，
			// 避免拉起 macOS 本地网络授权弹窗。PDF / OCR CLI 不需要这条，
			// 因为它们不发跨进程网络请求。
			installChromiumFetchForMain();
			const exitCode = await runAgentRpcCommand(agentRpcArgs);
			app.exit(exitCode);
			return;
		}

		// 内存工作集采样：把「用久了占多少内存、哪个进程涨的」变成可导出的证据。
		// 只在非 CLI 模式启动；CLI 是短任务且已在上方 return，不会走到这里。
		createMemorySampler({ log: mainLog });

		mainLog.info("diagnostics log", getDiagnosticsLogPath());
		mainLog.info("ready", {
			isPackaged: app.isPackaged,
			appPath: app.getAppPath(),
			resourcesPath: process.resourcesPath,
			execPath: process.execPath,
			argv: process.argv,
		});

		// 在创建任何窗口/托盘菜单之前同步定语言：读 desktop-config.language
		//（system | zh | en；缺省 = system）。托盘菜单与系统通知据此取文案。
		initAppLanguage();
		// 必须在 initAppLanguage 之后：菜单文案在构建期解析。不装配则 mac 会沿用
		// Electron 默认菜单，打包版把 Reload / DevTools 直接暴露给终端用户。
		installApplicationMenu();
		// 必须在 createWindow 之前注册：renderer preload 一加载就 sendSync 取初值，
		// 若晚于 createWindow 注册会与异步 page-load 抢跑、读到 undefined 回落错语言（首帧闪）。
		// i18n IPC 与具体窗口无关（广播给全部窗口），故脱离 registerAllIpc 独立早注册、app 级常驻。
		registerI18nIpc();
		const appLifecycle = registerAppLifecycleIpc({
			onRendererSuspensionBlocked: (blocked) => setRendererSuspensionBlocked(blocked),
			onRendererBootPainted: () => markMainWindowBootPainted(),
			onRendererIpcReady: () => markMainWindowRendererReady(),
		});

		// 走 Chromium 网络栈替代 Node undici，绕过 macOS 15 LNP 对裸 socket 的拦截。
		// 必须在 ready 之后调用（net.fetch 依赖 session）。不再在启动时主动发起本地网络
		// 探测：那会触发系统授权弹窗，挡住冷启动进入主界面；需要局域网时由首次实际请求
		// 走 Chromium 网络栈按系统流程处理。
		installChromiumFetchForMain();
		const [
			{ registerPluginProtocols },
			{ registerThemeProtocol },
			{ registerAppAssetProtocol },
			{ registerMediaProtocolHandler },
			{ registerFileProtocolHandler },
		] = await Promise.all([
			import("./plugins/plugin-protocol.js"),
			import("./themes/theme-protocol.js"),
			import("./app-asset-protocol.js"),
			import("./media-protocol.js"),
			import("./file-protocol.js"),
		]);
		registerPluginProtocols();
		registerThemeProtocol();
		registerAppAssetProtocol();

		// 媒体流协议 handler（scheme 已在 ready 前声明特权）
		registerMediaProtocolHandler();
		// 静态文件协议 handler
		registerFileProtocolHandler();

		// 开发模式每次启动先清空 HTTP 缓存。插件资源的 remoteEntry.js 文件名固定，
		// Chromium 可能跨重启复用旧 chunk；但 clearCache() 会中断已经开始的网络请求，
		// 因此必须在创建窗口、加载 Vite renderer 之前完成。打包版使用版本化资源，不清缓存。
		// 协议响应的 no-store 继续作为插件开发资源的第二层保证。
		startupTrace.mark("renderer-start");
		const rendererBootStartedAt = Date.now();
		const mainWindow = await startRendererAfterSessionPreparation({
			resetDevelopmentCache: app.isPackaged ? undefined : () => session.defaultSession.clearCache(),
			startRenderer: () => {
				// 直接加载真实 renderer，但先保持窗口隐藏。renderer 恢复持久化主题并绘制
				// theme-ui 启动骨架后通知主进程，再显示窗口，避免独立启动页与最终主题脱节。
				const win = createWindow();
				attachMainWindowLifecycle(win);
				void loadMainWindow(win);
				return win;
			},
		});
		startupTrace.mark("renderer-window-created");
		const remoteDesktopTarget = process.env.ASTRAVIA_REMOTE_DESKTOP_SIGNALING_URL;
		const remoteDesktopToken = process.env.ASTRAVIA_REMOTE_DESKTOP_PAIRING_TOKEN;
		if (remoteDesktopTarget && remoteDesktopToken) {
			void startDesktopRemoteDesktopHost({
				signalingUrl: remoteDesktopTarget,
				pairingToken: remoteDesktopToken,
				inputEnabled: process.env.ASTRAVIA_REMOTE_DESKTOP_INPUT_ENABLED === "true",
				appRoot,
				isPackaged: app.isPackaged,
				devServerUrl: process.env.ASTRAVIA_DESKTOP_DEV_URL,
			}).catch((error: unknown) => {
				mainLog.error("remote desktop host failed to start", error);
			});
		}
		const rendererBootPaintPromise = appLifecycle.waitForRendererBootPaint();
		const rendererContentPaintPromise = appLifecycle.waitForRendererContentPaint();
		void rendererBootPaintPromise.then((result) => {
			// 打点必须落在 Promise 兑现处：写在注册之后只会量到「等待开始」，不是首帧可见。
			startupTrace.mark("boot-frame-visible");
			if (mainWindow.isDestroyed()) return;
			// 被安装器重启时应用不是活动应用（ShipIt 以守护进程身份拉起），
			// 窗口 show() 出不来，用户以为没重启。仅这一种情况主动抢焦点。
			if (consumePendingUpdateRelaunch(getAstraviaHomePath()) && isMac) {
				app.focus({ steal: true });
			}
			// Windows: first ShowWindow may be swallowed by STARTUPINFO SW_HIDE
			// from an older version launcher; revealMainWindow double-shows on win32.
			revealMainWindow(mainWindow);
			mainLog.info("renderer boot frame visible", {
				durationMs: Date.now() - rendererBootStartedAt,
				result,
			});
		});

		// 提前发现系统插件：填充 id 集合供协议解析，staging 不完整时早告警。
		discoverSystemPlugins();

		// 旧 contributes.settings 值搬进插件私有存储；只在首次启动做一次。
		void migrateLegacyPluginSettings(mainLog);

		const initializeSandbox = async (): Promise<void> => {
			const { defaultExecutionMode } = await readDesktopConfig();
			if (defaultExecutionMode !== "sandbox") return;
			const sandboxProbeStartedAt = Date.now();
			const capability = await initializeSandboxCapability();
			mainLog.info("sandbox startup probe", capability, { durationMs: Date.now() - sandboxProbeStartedAt });
		};
		// sandbox 会在首次请求 sandbox mode 时按需探测；主动预热放到真实内容绘制后，
		// 避免与 renderer 首屏和会话恢复竞争。

		// 开发模式下覆盖 About 面板信息，避免显示 Electron 框架版本
		if (!app.isPackaged) {
			const appVersion = getAppVersion();
			app.setAboutPanelOptions({
				applicationName: "Astravia",
				applicationVersion: appVersion,
				version: "",
			});
		}

		// Theme IPC
		ipcMain.handle("astravia:theme:set", (_event, mode: string) => {
			nativeTheme.themeSource = mode as "system" | "light" | "dark";
			const mainWindow = getMainWindow();
			if (mainWindow) {
				const isDark = mode === "dark" || (mode === "system" && nativeTheme.shouldUseDarkColors);
				mainWindow.setVibrancy(isDark ? "sidebar" : "sidebar");
			}
		});

		ipcMain.handle("astravia:theme:get-native", () => {
			return {
				source: nativeTheme.themeSource,
				shouldUseDarkColors: nativeTheme.shouldUseDarkColors,
			};
		});

		nativeTheme.on("updated", () => {
			const mainWindow = getMainWindow();
			if (mainWindow) {
				mainWindow.webContents.send("astravia:theme:native-changed", {
					shouldUseDarkColors: nativeTheme.shouldUseDarkColors,
				});
			}
		});

		ipcMain.handle("astravia:shell:show-in-folder", async (_event, fullPath: string) => {
			await shell.openPath(fullPath);
		});

		ipcMain.handle("astravia:shell:show-item-in-folder", (_event, fullPath: string) => {
			shell.showItemInFolder(fullPath);
		});

		ipcMain.handle("astravia:shell:open-external", async (_event, url: string) => {
			await openExternalUrl(url);
		});

		ipcMain.handle("astravia:shell:list-external-applications", async (_event, targetPath: string | null) => {
			return listExternalApplications(targetPath);
		});

		ipcMain.handle(
			"astravia:shell:open-path-with-app",
			async (_event, targetPath: string | null, appId: string, kind: ExternalApplicationKind) => {
				await openPathWithApplication(targetPath, appId, kind);
			},
		);

		ipcMain.handle("astravia:shell:open-path-with-default-app", async (_event, targetPath: string) => {
			await openPathWithDefaultApplication(targetPath);
		});

		ipcMain.handle("astravia:window:minimize", () => {
			getMainWindow()?.minimize();
		});

		ipcMain.handle("astravia:window:maximize", () => {
			const mainWindow = getMainWindow();
			if (mainWindow?.isMaximized()) {
				mainWindow.unmaximize();
			} else {
				mainWindow?.maximize();
			}
		});

		ipcMain.handle("astravia:window:close", () => {
			getMainWindow()?.close();
		});

		ipcMain.handle("astravia:window:is-maximized", () => {
			return getMainWindow()?.isMaximized() ?? false;
		});

		ipcMain.handle("astravia:window:toggle-full-screen", () => {
			const mainWindow = getMainWindow();
			if (!mainWindow) return false;
			const next = !mainWindow.isFullScreen();
			mainWindow.setFullScreen(next);
			return next;
		});

		ipcMain.handle("astravia:window:is-full-screen", () => {
			return getMainWindow()?.isFullScreen() ?? false;
		});

		ipcMain.handle("astravia:window:toggle-always-on-top", () => {
			const mainWindow = getMainWindow();
			if (!mainWindow) return false;
			const next = !mainWindow.isAlwaysOnTop();
			mainWindow.setAlwaysOnTop(next);
			return next;
		});

		ipcMain.handle("astravia:window:is-always-on-top", () => {
			return getMainWindow()?.isAlwaysOnTop() ?? false;
		});

		ipcMain.handle("astravia:window:set-background-color", (_event, color: unknown) => {
			applyWindowBackgroundColor(getMainWindow(), color);
		});

		// 界面缩放：非 mac 平台没有菜单栏，缩放只能由渲染端的可配置快捷键发起。
		// 这里统一转给 ui-zoom-service，与设置页滑块共用同一个事实源（会落盘、会广播、
		// 窗口还原/重新显示时重新套用）；不要在 Chromium 的 zoom level 上另存一份，
		// 那份不会被持久化，最小化再恢复后就回到旧档位。
		ipcMain.handle("astravia:window:zoom", async (_event, direction: unknown) => {
			if (direction === "reset") return resetUiZoom();
			return stepUiZoom(direction === "out" ? -1 : 1);
		});

		// 截取窗口内指定区域（DIP 坐标）为 PNG 并经保存对话框落盘。
		// 供「移动UI预览」插件导出渲染图：iframe 内容跨源，渲染端画不出来，
		// 只能由 Chromium 合成器整体截屏。返回保存路径，取消返回 null。
		ipcMain.handle(
			"astravia:window:capture-region",
			async (
				event,
				rect: { x: number; y: number; width: number; height: number },
				defaultFileName: string,
			): Promise<string | null> => {
				const win = getMainWindow();
				if (!win) return null;
				const image = await event.sender.capturePage({
					x: Math.max(0, Math.round(rect.x)),
					y: Math.max(0, Math.round(rect.y)),
					width: Math.max(1, Math.round(rect.width)),
					height: Math.max(1, Math.round(rect.height)),
				});
				const { canceled, filePath } = await dialog.showSaveDialog(win, {
					defaultPath: join(app.getPath("downloads"), defaultFileName),
					filters: [{ name: "PNG", extensions: ["png"] }],
				});
				if (canceled || !filePath) return null;
				await writeFile(filePath, image.toPNG());
				return filePath;
			},
		);

		ipcMain.handle("astravia:tray:set-quit-behavior", (_event, hideToTray: boolean) => {
			setHideToTrayOnClose(hideToTray);
		});

		ipcMain.handle("astravia:tray:get-quit-behavior", () => {
			return getHideToTrayOnClose();
		});

		ipcMain.handle("astravia:tray:set-tooltip", (_event, tooltip: string) => {
			getTray()?.setToolTip(tooltip);
		});

		// 注意：channel 名叫 auth 只是历史沿革，实际是通用的「用系统浏览器打开 URL」，
		// 浏览器面板等非云功能也在用，因此留在宿主、不随 cloud 模块裁剪。
		ipcMain.handle("astravia:auth:open-external", async (_event, url: string) => {
			await openExternalUrl(url);
		});

		// Astravia 云服务（登录 / 订阅 / 远程模型）：构建期开关。lite 构建下该分支
		// 被常量折叠，整个 cloud chunk 不进产物。
		if (isCloudBuildEnabled()) {
			const { startCloudMain } = await import("./cloud/index.js");
			cloudMain = startCloudMain({ receiveProtocolUrl });
		}

		// 启动时套用一次用户选过的应用图标；出厂图标即 icon-dock.png（自带 824 本体与边距）。
		// Windows 任务栏按钮绑的是 userData 下的稳定 .ico，先把选中图标写进去再绑定，
		// 否则重启后会沿用上一次的图标（开发壳甚至退回 Electron 默认图标）。
		await prepareWindowsAppIcon();
		applyAppIcon();

		// 默认「对话」项目目录：保证一直存在。
		// 顺带把 in-tree session 目录（<cwd>/.astravia/sessions）也建好，
		// 让默认项目走与批量项目一致的会话布局，避免设备相关的编码路径。
		try {
			await mkdir(join(getAstraviaHomePath(), "conversation", ".astravia", "sessions"), { recursive: true });
		} catch (err) {
			mainLog.error("failed to ensure default conversation dir", err);
		}
		// im-gateway 独立 cwd：跟桌面「对话」物理分家。先把空目录建好，
		// 这样 sidecar 启动前 desktop 的 Claw tab 也能正常 listSessions（拿到空列表）。
		try {
			await mkdir(join(getAstraviaHomePath(), "im-gateway", "conversation", ".astravia", "sessions"), {
				recursive: true,
			});
		} catch (err) {
			mainLog.error("failed to ensure im-gateway conversation dir", err);
		}

		// 托管运行时:首启从内置 vendor 拷贝 node/python 到 ~/.astravia/runtimes,
		// 再把它们 + 国内镜像源注入全局 process.env。必须早于 getImHost().bootstrap()——
		// 快速应用已经存在的托管运行时路径；vendor seed、系统探测和 shim 修复放到
		// 首帧之后执行，避免这些维护工作阻塞窗口出现。
		const runtimeManager = getRuntimeManager();
		runtimeManager.applyEnv();
		// 应用代理紧跟托管运行时的 env 注入：它既装 Provider 传输解析器，也写代理
		// 环境变量，必须早于 im sidecar bootstrap 和任何模型请求。
		try {
			await refreshDesktopProxy();
		} catch (err) {
			mainLog.error("failed to apply application proxy", err);
		}
		const initializeManagedRuntimeAndCli = async (): Promise<void> => {
			try {
				const runtimeStartedAt = Date.now();
				await runtimeManager.initialize();
				runtimeManager.applyEnv();
				mainLog.info("runtime startup initialization complete", { durationMs: Date.now() - runtimeStartedAt });
			} catch (err) {
				mainLog.error("runtime manager init failed", err);
			}

			try {
				let astraviaAppPath: string;
				let astraviaCliPath: string;
				if (app.isPackaged) {
					astraviaAppPath = process.execPath;
					astraviaCliPath = packagedCliAppPath;
				} else {
					astraviaAppPath = await ensureDevCliShim({
						appRoot,
						electronPath: process.execPath,
						mainEntryPath: devMainEntryPath,
					});
					astraviaCliPath = await ensureDevAstraviaCliShim({
						appRoot,
						cliAppRoot: join(appRoot, "..", "cli-host"),
					});
				}
				process.env.ASTRAVIA_DESKTOP_EXE = astraviaAppPath;
				process.env.ASTRAVIA_CLI_APP_PATH = astraviaCliPath;
				await ensureAstraviaCommandShim(astraviaCliPath);
				await persistAstraviaCliPaths({ astraviaAppPath, astraviaCliAppPath: astraviaCliPath });
			} catch (err) {
				mainLog.error("failed to install astravia CLI paths", err);
			}
		};

		if (mainWindow.isDestroyed()) return;
		const actionApprovalBroker = new ActionApprovalBroker(mainWindow.webContents);
		setRendererSuspensionBlocker(() => {
			const runtime = peekSharedRuntime();
			return (
				(runtime ? getDesktopBusySessionPaths(runtime).length > 0 : desktopSwarmActivity.hasWorking()) ||
				hasActiveTerminals() ||
				actionApprovalBroker.hasPendingRequests()
			);
		});
		setRendererSuspendedListener(() => {
			ipcTeardown?.reclaimIdleSpeechInput();
			void Promise.allSettled([
				import("./ipc/markdown.js").then(({ reclaimMarkdownIdleMemory }) => reclaimMarkdownIdleMemory()),
				ipcTeardown?.reclaimIdleSessions(),
				import("./agent-runtime/composition.js").then(({ reclaimDesktopRuntimeIdleMemory }) =>
					reclaimDesktopRuntimeIdleMemory(),
				),
			]).catch((error: unknown) => {
				mainLog.warn("main idle memory reclamation failed", error);
			});
		});
		onSharedRuntimeCreated((runtime) => {
			runtime.onRunningChanged((_sessionPath, running) => {
				if (running) wakeSuspendedMainWindowRenderer();
			});
		});
		desktopSwarmActivity.onChanged((coordinatorSessionIds) => {
			if (coordinatorSessionIds.length > 0) wakeSuspendedMainWindowRenderer();
		});
		const batchTaskService = initializeDesktopBatchTaskService(getSharedRuntime);
		// 批量项目元数据参与恢复会话的 scenario 判定，需要尽早加载；初始化 Promise
		// 本身不作为 appLifecycle ready 的门闩。
		const batchTaskReadyPromise = batchTaskService.initialize();
		const schedulerService = initializeDesktopSchedulerService(createDesktopSchedulerDependencies(getSharedRuntime));
		const actionSystem = createAppActionSystem(actionApprovalBroker);
		const pluginActionService = new PluginActionService(mainWindow.webContents, actionSystem.catalog);
		// 手机渲染插件的工具调用视图（ADR-0173）：槽位清单由渲染进程推来，这里只缓存；
		// 没有手机在线时不订阅任何东西。
		const remotePluginCalls = new RemotePluginCallBridge({
			send: (channel, request) => mainWindow.webContents.send(channel, request),
		});
		const remotePluginViews = new RemotePluginViewsHost({
			listPlugins,
			devReloadToken: (pluginId) => pluginDevLinkService.getReloadToken(pluginId),
			hostRoot: join(appRoot, app.isPackaged ? "" : "dist", "plugin-view-host"),
			onPluginsChanged,
			calls: remotePluginCalls,
		});
		// 手机接入：这里只构造，不开端口、不连中继。restore() 读到已配对设备才会
		// 真正启动，没有手机时桌面端零负担。
		const remoteAccessManager = getDesktopRemoteAccessManager(
			process.env.ASTRAVIA_REMOTE_RELAY_BASE_URL ?? DEFAULT_REMOTE_RELAY_BASE_URL,
			process.env.ASTRAVIA_REMOTE_DESKTOP_SIGNALING_URL && process.env.ASTRAVIA_REMOTE_DESKTOP_PAIRING_TOKEN
				? undefined
				: {
						start: ({ relayBaseUrl, pairingId, desktopSecret, screenOnDemand }) =>
							startDesktopRemoteDesktopHost({
								signalingTarget: `${relayBaseUrl}/v2/desktop/${pairingId}/host#pairing=${encodeURIComponent(desktopSecret)}`,
								// Started only for a phone allowed to control this desktop in Settings.
								inputEnabled: true,
								screenOnDemand,
								appRoot,
								isPackaged: app.isPackaged,
								devServerUrl: process.env.ASTRAVIA_DESKTOP_DEV_URL,
							}),
					},
			{
				get: (actionId) => actionSystem.catalog.get(actionId),
				run: (actionId, input, context) => actionSystem.runtime.run(actionId, input, context),
			},
			process.env.ASTRAVIA_REMOTE_RELAY_BASE_URL ? [] : LEGACY_REMOTE_RELAY_BASE_URLS,
			remotePluginViews,
		);

		// Register IPC handlers
		ipcTeardown = registerAllIpc(mainWindow.webContents, {
			actionApprovalBroker,
			pluginActionService,
			remoteAccessManager,
			remotePluginViews: { views: remotePluginViews, calls: remotePluginCalls },
		});
		teardownBatchTasksIpc = registerBatchTasksIpc(mainWindow.webContents, batchTaskService, batchTaskReadyPromise);
		// 知识库手动操作 IPC 只做桥接，先注册以保证 renderer 不会遇到缺失 handler；
		// 后台 poller 等真实内容绘制后再启动。
		registerKnowledgeIpc();
		appLifecycle.markReady();
		pluginPackageOpenQueue.connect(() => {
			showMainWindow().webContents.send(PLUGIN_PACKAGE_OPEN_EVENT);
		});
		void remoteAccessManager.restore().catch((error: unknown) => {
			mainLog.error("remote access restore failed", error);
		});
		// 睡眠醒来时，之前的中继连接多半已经断了却不自知；立即重连，不等静默超时。
		powerMonitor.on("resume", () => remoteAccessManager.reconnectRelays());
		app.on("activate", () => {
			showMainWindow();
		});

		// 本地 RPC 与 scheduler 可能在窗口内容完成前收到外部请求，保持尽早启动；
		// 它们位于 markReady 之后，不再构成 renderer 的全局门闩。
		void startDesktopLocalRpcServer(
			{
				actions: createActionRpcRuntime(actionSystem.runtime),
				debug: app.isPackaged
					? undefined
					: createDebugRpcRuntime(createAppDebugRuntime({ rendererCdp, requestQuit: () => app.quit() })),
			},
			{
				endpointFilePath: getLocalRpcServerEndpointFilePath(),
			},
		)
			.then((server) => {
				localRpcServer = server;
				mainLog.info("local RPC server ready", {
					transport: server.endpoint.transport,
					url: server.endpoint.url,
					debugEnabled: !app.isPackaged,
				});
			})
			.catch((err: unknown) => {
				mainLog.error("failed to start local RPC server", err);
			});

		if (teardownSchedulerIpc) {
			teardownSchedulerIpc();
			teardownSchedulerIpc = undefined;
		}
		void initScheduler().then(() => {
			const win = getMainWindow();
			if (win) {
				teardownSchedulerIpc = registerSchedulerIpc(win.webContents, schedulerService);
			}
		});

		void rendererContentPaintPromise
			.then((contentPaintResult) => {
				if (mainWindow.isDestroyed()) return;
				mainLog.info("renderer content frame visible", {
					durationMs: Date.now() - rendererBootStartedAt,
					result: contentPaintResult,
				});
				startupTrace.mark("content-frame-visible");

				// 协议注册、系统托盘与图片缓存清理均放到首屏内容绘制后，
				// 避免在 cold start 关键路径上产生注册表/文件系统 I/O 与原生 UI 创建开销。
				registerProtocolClient();
				syncWindowsTaskbarIdentity();
				createTray();
				void Promise.all([
					import("./app-icon/app-icon-service.js"),
					import("./app-icon/plugin-app-icon-sync.js"),
				]).then(([{ refreshPluginAppIcon, prepareWindowsAppIcon }, { followPluginAppIcon }]) =>
					followPluginAppIcon(() => {
						void refreshPluginAppIcon().then(async (changed) => {
							if (!changed) return;
							await prepareWindowsAppIcon();
							syncWindowsTaskbarIdentity();
						});
					}),
				);
				void cleanupOldImageCaches();

				// 共享 runtime 懒初始化 + 应用级 MCP 预热放在首屏内容绘制后，避免阻塞 markReady()。
				ipcTeardown?.warmSessionRuntime();
				void prewarmDesktopApplicationMcp();

				// 插件开发服务器会启动多份 Vite，冷启动转换很吃 CPU。等首屏绘制后再延迟启动，
				// 避免和渲染层首次加载抢占线程导致窗口短暂无响应。
				if (!app.isPackaged) {
					const pluginDevWatchTimer = setTimeout(() => {
						void startConfiguredPluginDevWatches(appRoot)
							.then(({ ready, failures }) => {
								if (ready.length > 0) {
									mainLog.info("plugin development sessions ready", {
										plugins: ready.map((project) => project.id),
									});
								}
								if (failures.length > 0) {
									mainLog.error("some configured plugin development sessions failed", {
										failures: failures.map(({ project, error }) => ({
											pluginId: project.id,
											projectDir: project.projectDir,
											error: error.message,
										})),
									});
								}
							})
							.catch((error: unknown) => {
								mainLog.error("failed to start configured plugin development sessions", error);
							});
					}, 2_000);
					pluginDevWatchTimer.unref?.();
				}

				// 预设服务商模型列表每 12 小时自动同步一次，延后到首屏内容绘制后启动。
				if (!stopPresetAutoSync) {
					stopPresetAutoSync = startPresetModelsAutoSync();
				}

				// 赞助配置来自官方市场仓库，后台更新，不影响首屏。
				void import("./sponsors/sponsor-host.js").then(({ getSponsorService }) => {
					stopSponsorRefresh ??= getSponsorService().start();
				});

				// 语音识别宿主延迟到冷启动安静期再预热；若用户在此之前主动点击语音输入，start() 会按需立即初始化。
				// 按「设置 → 存储」里的规则自动清理 Astravia 建的 worktree（#165）；首次在启动两分钟后。
				stopWorktreeAutoCleanup ??= startDesktopWorktreeAutoCleanup();

				// 语音识别宿主（Windows 上加载 sherpa-onnx DLL + Zipformer 权重）延迟到冷启动安静期再预热；
				// 若用户在此之前主动点击语音输入，start() 会按需立即初始化。
				const speechPreloadTimer = setTimeout(() => {
					if (mainWindow.isDestroyed()) return;
					void ipcTeardown?.preloadSpeechInput();
				}, 1_500);
				speechPreloadTimer.unref?.();

				// App Monitor 是纯旁路能力：迁移和历史统计读取不得阻塞 renderer 或业务 IPC。
				void ensureAppMonitorInitialized().catch((error: unknown) => {
					mainLog.warn("app monitor background initialization failed", error);
				});

				// 会话归属回填是侧栏任何一次列表的前置条件，而它把整个团队会话目录扫一遍。
				// 拖到用户点开项目才算，这 57–71 秒（真实日志实测）就全落在第一个列表里；
				// 放到首帧之后立即开跑，与用户读首屏的时间重叠。失败时记忆化会被清掉，下次列表重试。
				void prewarmConversationOwnership().catch((error: unknown) => {
					mainLog.warn("conversation ownership prewarm failed", error);
				});

				const deferredStartupTimer = setTimeout(() => {
					void Promise.all([initializeManagedRuntimeAndCli(), initializeSandbox()]).catch((error: unknown) => {
						mainLog.error("deferred startup initialization failed", error);
					});
				}, 500);
				deferredStartupTimer.unref?.();

				initializePetWindow();
				startPetIdleGuard();
				// 快捷面板：预创建隐藏窗口（按需 show/hide，不每次重建），随后据配置启停双击功能键监听。
				// registerAllIpc 已注册快捷面板 IPC（含 RELOAD_HOTKEY），这里仅补窗口与初次触发器同步。
				createQuickPanelWindow();
				void syncQuickPanelTrigger().catch((err) => {
					mainLog.error("failed to sync quick panel trigger", err);
				});
				// Appshot：据配置启停「双键同按」手势监听（与快捷面板共享 uiohook 单例）。
				void syncAppshotGesture().catch((err) => {
					mainLog.error("failed to sync appshot gesture", err);
				});

				// 启动 Updater：绑定主窗口并在打包环境后台检查一次
				updaterService.setMainWindow(mainWindow);
				void updaterService.onAppReady();
				void runUpgradeE2e();

				void reloadKnowledgePoller().catch((err) => {
					mainLog.error("failed to start knowledge poller:", err);
				});

				// Bootstrap IM bridge subsystem (im-gateway sidecar). Errors during
				// bootstrap are non-fatal — IM is an opt-in feature and the rest of
				// the desktop-app must keep working.
				void getImHost()
					.bootstrap()
					.catch((err: unknown) => {
						mainLog.error("im-host bootstrap failed", err);
					});
			})
			.catch((error: unknown) => {
				mainLog.error("post-renderer startup failed", error);
			});
	});
}

app.on("window-all-closed", () => {
	if (isCliMode) return;
	if (process.platform !== "darwin") {
		app.quit();
	}
});

// Critical: ensure IM sidecar is killed before the main process exits.
// 先发起 Knowledge 中止，再等待本地 RPC 关闭。进行中的 `knowledge.manage`
// Action 会因 Session abort 自然结束，避免 server.close() 等待活动请求而与
// Knowledge shutdown 形成环形等待。
// 清理实现注册到 quit-cleanup 模块，更新安装路径会在把控制权交给 Squirrel.Mac
// 之前先调用它——原因见该模块的注释。
setQuitCleanup(async () => {
	mainLog.info("quit cleanup started");
	// 远程 SSH 监听、端口转发巡检与连接最先同步中止：既不让本地 ssh / helper / 转发子进程
	// 残留，也立刻解除可能卡在 SSH I/O 或口令等待上的远程访问、会话创建与 disposeSharedRuntime。
	disposeAllRemoteDirectoryWatchers();
	disposeSshPortForwardService();
	disposeSshRuntime();
	await shutdownDesktopRemoteAccess();
	await stopDesktopRemoteDesktopHost();
	beginSharedRuntimeShutdown();
	const knowledgeShutdown = shutdownKnowledgePoller();
	if (teardownSchedulerIpc) {
		teardownSchedulerIpc();
		teardownSchedulerIpc = undefined;
	}
	if (teardownBatchTasksIpc) {
		teardownBatchTasksIpc();
		teardownBatchTasksIpc = undefined;
	}
	stopWorktreeAutoCleanup?.();
	stopWorktreeAutoCleanup = undefined;
	stopSponsorRefresh?.();
	stopSponsorRefresh = undefined;
	if (stopPresetAutoSync) {
		stopPresetAutoSync();
		stopPresetAutoSync = undefined;
	}

	// 退出前注销全部全局键盘监听消费者
	// 必须等它完成：uiohook worker 要自己跑完 uIOhook.stop()，否则进程退出时
	// uiohook-napi 的 env cleanup hook 会 SIGTRAP（macOS「意外退出」弹窗）。
	const uiohookShutdown = stopAllUiohookConsumers();

	// 停掉插件开发会话和插件命令拉起的长驻进程。
	stopAllPluginDevWatches();
	stopAllPluginSpawns();

	// 终端里跑着的东西同样是我们拉起来的进程，退出时必须收掉：不收的话用户看到应用关了、
	// 面板没了，dev server 还占着端口在后台跑。同步、且排在所有 await 之前——后面任何
	// 一步卡住，都不该连累到「关掉我启动的进程」这件事。
	disposeAllTerminals();

	const consumerShutdownResults = await Promise.allSettled([
		shutdownScheduler(),
		shutdownBatchTaskExecutor(),
		shutdownBrowserAutomationService(),
		stopAllOpenMarketplaceMcpRuntimes(),
		knowledgeShutdown,
		uiohookShutdown,
	]);
	for (const result of consumerShutdownResults) {
		if (result.status === "rejected") {
			mainLog.error("agent consumer shutdown failed", result.reason);
		}
	}

	const host = getImHost();
	if (host.getStatus().sidecarPid) {
		try {
			await host.shutdownForQuit();
		} catch (err) {
			mainLog.error("im-host shutdown failed", err);
		}
	}
	// 退出前统一释放共享 RuntimeHost 持有的所有 session 文件锁，
	// 避免 .lock 残留，下次启动还要靠 stale-detection 才能回收。
	if (localRpcServer) {
		try {
			await localRpcServer.close();
		} catch (err) {
			mainLog.error("local RPC server shutdown failed", err);
		}
		localRpcServer = undefined;
	}
	try {
		await disposeSharedRuntime();
	} catch (err) {
		mainLog.error("disposeSharedRuntime failed", err);
	}
	try {
		await ensureAppMonitorInitialized();
		await shutdownAppMonitor();
	} catch (err) {
		mainLog.warn("app monitor shutdown failed", err);
	}
	await shutdownMainTelemetry();
	mainLog.info("quit cleanup finished");
});

// `before-quit` runs before window destruction, giving us a hook to wait on
// graceful child shutdown.
//
// 清理已由更新安装路径跑过时必须直通：那条路径需要标准的 Electron 退出流程，
// 硬 exit 会抢在 Squirrel.Mac 拉起 ShipIt 之前打死进程（见 quit-cleanup.ts）。
app.on("before-quit", async (event) => {
	if (isCliMode) return;
	await executeBeforeQuit({
		preventDefault: () => event.preventDefault(),
		markQuitting: () => {
			(app as typeof app & { isQuitting?: boolean }).isQuitting = true;
		},
		hideWindows: () => {
			for (const win of BrowserWindow.getAllWindows()) {
				if (!win.isDestroyed()) win.hide();
			}
		},
		onTimeout: (timeoutMs) => {
			mainLog.warn("quit cleanup timed out; forcing exit", { timeoutMs });
		},
		exit: (code) => app.exit(code),
	});
});
