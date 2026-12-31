import { AppBootLoadingView } from "@astravia-org/theme-ui/app-boot";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { waitForAppReady } from "./shared/lib/app-ready";
import { preloadStartupPage } from "./root-layout/preload-startup-page";
import { resetStartupLocationOnLaunch } from "./root-layout/startup-location";
import { installInactiveWindowAnimationPause } from "./shared/lib/inactive-window-animations";
import { installLiveAnimations } from "./shared/lib/live-animations";
import { applyPlatformAttribute } from "./shared/lib/platform";
import { installFormulaCopy } from "./shared/lib/formula-selection";
import { installScopedSelectAll } from "./shared/lib/scoped-select-all";
import { installStreamingMotionAb } from "./shared/lib/streaming-motion-ab";
import { installWindowResizeGuard } from "./shared/lib/window-resize";
import { applyInitialTheme } from "./shared/theme/apply";
import { applyStoredCursorStyle } from "./shared/theme/cursor";
import { getDefaultStore } from "jotai";
import { LEGACY_WORKSPACES_KEY, migrateLegacyWorkspacesFromStorage } from "./shared/store/spaces-migration";
import { spacesAtom } from "./shared/store/spaces";
import { applyInitialUserBubbleAppearance } from "./shared/theme/user-bubble-appearance";
import { applyStoredFont } from "./shared/theme/ui-font";
import { captureReactError, initializeRendererErrorMonitoring } from "./telemetry/error-monitoring";
import { initializeLongTaskProbe } from "./telemetry/long-task-probe";
import { initializeViteHmrDiagnostics } from "./telemetry/vite-hmr-diagnostics";
import { installDesktopControlHandlers } from "./desktop-control/install.js";
import "./styles.css";

initializeViteHmrDiagnostics();
initializeRendererErrorMonitoring("main");
// 渲染层 long task 探针：开发构建默认开启，生产构建需在 localStorage 里显式打开开关；
// 观察超过阈值的 long task 并交主进程写诊断日志。
initializeLongTaskProbe((record) => {
	void window.astravia.diagnostics.logRendererEvent("long-task", record);
});

// 在首个 React 节点挂载前同步恢复持久化主题、光标与字体，保证窗口首次可见时已使用实际设计令牌。
applyPlatformAttribute();
applyInitialTheme();
applyStoredCursorStyle();
// 气泡外观同样在首帧前套上：否则会先按默认画一帧，再跳成用户选的样式。
applyInitialUserBubbleAppearance();
	// 旧版「自研分组」配置在首帧前迁到工作空间存储：晚一步执行会让侧栏先按空配置画一遍。
	const migratedSpaces = migrateLegacyWorkspacesFromStorage();
	if (migratedSpaces) {
		getDefaultStore().set(spacesAtom, migratedSpaces);
		localStorage.removeItem(LEGACY_WORKSPACES_KEY);
	}
applyStoredFont();
// 窗口不在前台时停掉无限循环的动画：毛玻璃窗口每出一帧都很贵，没人看的时候不该为它付费。
installInactiveWindowAnimationPause();
// 「进行中」指示器的呼吸/波纹由这里统一挂 steps(16) 合成器动画并锁同一相位：整页每秒最多多出 10 帧。
if (import.meta.env.DEV) installStreamingMotionAb();
installLiveAnimations();
// ⌘A 只全选用户最后点过的那块内容；界面文字默认不可选（styles.css）。
installScopedSelectAll();
installFormulaCopy();
// 拖拽窗口外框缩放期间挂上 data-window-resizing，暂停整屏蒙版、过渡动画与重排，提升跟手度。
installWindowResizeGuard();
// own-window 桌面操控：元素树收集与 DOM 动作执行经 preload 接到主进程。
installDesktopControlHandlers();

const rootElement = document.getElementById("root");
if (!rootElement) {
	throw new Error("Missing root element");
}

const root = createRoot(rootElement, {
	onCaughtError: captureReactError,
	onRecoverableError: captureReactError,
	// 没有任何错误边界接住的异常会走这里；不挂它，整棵子树崩掉时拿不到组件栈。
	onUncaughtError: captureReactError,
});
// 主进程在窗口创建后还要装配 IPC 与启动服务；任何一步异常或系统授权弹窗阻塞时，
// 渲染层也不能永远停在启动骨架。超时或等待失败后继续挂载界面，由各 IPC 自行重试/报错。
const appReadyWithFallback = waitForAppReady(window.astravia.appLifecycle.whenReady(), {
	onTimeout: () => console.warn("[startup] app lifecycle ready timed out; mounting renderer anyway"),
	onError: (error) => console.warn("[startup] app lifecycle ready failed; mounting renderer anyway", error),
});

// 同步提交启动骨架后再等两帧：createRoot 默认并发渲染，rAF 可能在提交前就触发，
// 主进程提前揭开隐藏窗口时就会先闪出一帧空白黑屏。
flushSync(() => root.render(<AppBootLoadingView />));

/**
 * 窗口被最小化或被完全遮挡时，渲染进程的 requestAnimationFrame 会被节流到不再触发。
 * 启动路径若只等两帧，Promise.all 便永远不 resolve，应用会一直停在启动骨架、界面无响应。
 * 超时后按「已绘制」继续启动，主进程仍有自己的首帧等待超时，不会让窗口提前闪烁。
 */
const BOOT_PAINT_FALLBACK_MS = 1_500;

// 两帧后再通知主进程显示窗口，确保主题变量与 theme-ui 启动骨架已经完成绘制。
const bootPaintedPromise = new Promise<void>((resolve) => {
	let settled = false;
	const settle = (): void => {
		if (settled) return;
		settled = true;
		window.astravia.appLifecycle.reportRendererBootPainted();
		resolve();
	};
	requestAnimationFrame(() => {
		requestAnimationFrame(settle);
	});
	window.setTimeout(settle, BOOT_PAINT_FALLBACK_MS);
});
// 必须早于 renderApp：其中的会话 atom 在模块加载时就读取待恢复记录。
resetStartupLocationOnLaunch(window.astravia.appLifecycle.launchId);
const renderAppPromise = import("./renderApp");

/**
 * 开发态预热目标页：生产构建已经把路由拆成静态 chunk，无需预热；开发态每个模块都是一次
 * 请求加一次转换，若与壳层渲染同时发起，会把首屏与随后进入页面一起拖慢（观感上就是进页
 * 面卡、布局被挤得拉扯）。所以等壳层真的画完、浏览器空闲下来再开始，收益仍在但不再抢带宽。
 */
function scheduleDevStartupPrefetch(): void {
	const run = (): void => void preloadStartupPage(window.location.hash);
	if (typeof requestIdleCallback === "function") requestIdleCallback(run, { timeout: 2000 });
	else setTimeout(run, 200);
}
if (import.meta.env.DEV) {
	void bootPaintedPromise.then(scheduleDevStartupPrefetch);
}

void Promise.all([appReadyWithFallback, bootPaintedPromise, renderAppPromise])
	.then(([, , { renderApp }]) => {
		renderApp(root);
	})
	.catch((error: unknown) => {
		console.error("Failed to initialize renderer", error);
	});
