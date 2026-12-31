import { useCallback, useSyncExternalStore } from "react";

// 低于此宽度判定为「窄屏」：侧边栏从挤压布局切换为悬浮覆盖。
// 估算依据：侧边栏默认 220 + 间距/内边距 ~28 + 主内容最小 320 ≈ 568，留余量取 640。
export const SIDEBAR_NARROW_BREAKPOINT = 640;

/**
 * 视口宽的共享订阅源：整个渲染进程共用一套 window 监听和根元素 ResizeObserver。
 *
 * 消息流里的每个 Markdown 模型（通过 useOpenFilePreview）、侧栏、活动面板等都会订阅窗口是否变窄。
 * 若每个 hook 实例各自创建 ResizeObserver 与监听器，窗口拖动时所有观察器都会回调并触发一轮
 * React 更新检查；且每个实例都要占用一份观察器内存。这里改为模块级单订阅：
 * - 所有实例共享一个 listeners 集合，只有第一个订阅者挂载时才安装监听/观察器；
 * - 最后一个订阅者卸载时立即释放，不在页面生命周期外保留监听；
 * - 每个 hook 的 getSnapshot 只返回自己关心的标量（布尔或宽度），
 *   未跨阈值时 React 不会因宽度变化而重渲染组件。
 *
 * 除了 window resize，还观察根元素尺寸：Windows 分屏 / Snap 或 DPI 变化时，
 * 某些环境只在布局尺寸变化后才更新文档宽度，单靠 resize 事件会晚一拍甚至漏掉，
 * 让侧栏与活动面板按旧宽度排版（分屏后对话区被挤成一条）。
 */
const viewportListeners = new Set<() => void>();
let stopViewportWatch: (() => void) | null = null;

function notifyViewportChanged(): void {
	for (const listener of [...viewportListeners]) listener();
}

function startViewportWatch(): () => void {
	window.addEventListener("resize", notifyViewportChanged);
	window.addEventListener("orientationchange", notifyViewportChanged);
	const root = document.documentElement;
	const observer = typeof ResizeObserver !== "undefined" && root ? new ResizeObserver(notifyViewportChanged) : null;
	observer?.observe(root);
	return () => {
		window.removeEventListener("resize", notifyViewportChanged);
		window.removeEventListener("orientationchange", notifyViewportChanged);
		observer?.disconnect();
	};
}

function subscribeViewportWidth(onChange: () => void): () => void {
	viewportListeners.add(onChange);
	if (stopViewportWatch === null) stopViewportWatch = startViewportWatch();
	return () => {
		if (!viewportListeners.delete(onChange)) return;
		if (viewportListeners.size > 0 || stopViewportWatch === null) return;
		stopViewportWatch();
		stopViewportWatch = null;
	};
}

function getWindowWidth(): number {
	return window.innerWidth;
}

function getServerWidth(): number {
	return 0;
}

/** 监听窗口宽度，返回是否窄于指定阈值（默认 {@link SIDEBAR_NARROW_BREAKPOINT}）。 */
export function useNarrowScreen(breakpoint: number = SIDEBAR_NARROW_BREAKPOINT): boolean {
	const getSnapshot = useCallback(() => window.innerWidth < breakpoint, [breakpoint]);
	return useSyncExternalStore(subscribeViewportWidth, getSnapshot, () => false);
}

/** 监听窗口宽度，返回当前 `window.innerWidth`（像素）。 */
export function useWindowWidth(): number {
	return useSyncExternalStore(subscribeViewportWidth, getWindowWidth, getServerWidth);
}
