import { useEffect, useState } from "react";

// 低于此宽度判定为「窄屏」：侧边栏从挤压布局切换为悬浮覆盖。
// 估算依据：侧边栏默认 220 + 间距/内边距 ~28 + 主内容最小 320 ≈ 568，留余量取 640。
export const SIDEBAR_NARROW_BREAKPOINT = 640;

/**
 * 订阅视口宽度变化。
 *
 * 除了 window resize，还观察根元素尺寸：Windows 分屏 / Snap 或 DPI 变化时，
 * 某些环境只在布局尺寸变化后才更新文档宽度，单靠 resize 事件会晚一拍甚至漏掉，
 * 让侧栏与活动面板按旧宽度排版（分屏后对话区被挤成一条）。
 */
function subscribeViewportWidth(onChange: () => void): () => void {
	window.addEventListener("resize", onChange);
	window.addEventListener("orientationchange", onChange);
	const root = document.documentElement;
	const observer = typeof ResizeObserver !== "undefined" && root ? new ResizeObserver(() => onChange()) : null;
	observer?.observe(root);
	return () => {
		window.removeEventListener("resize", onChange);
		window.removeEventListener("orientationchange", onChange);
		observer?.disconnect();
	};
}

/** 监听窗口宽度，返回是否窄于指定阈值（默认 {@link SIDEBAR_NARROW_BREAKPOINT}）。 */
export function useNarrowScreen(breakpoint: number = SIDEBAR_NARROW_BREAKPOINT): boolean {
	const [narrow, setNarrow] = useState(() => window.innerWidth < breakpoint);
	useEffect(() => {
		const update = (): void => setNarrow(window.innerWidth < breakpoint);
		update();
		return subscribeViewportWidth(update);
	}, [breakpoint]);
	return narrow;
}

/** 监听窗口宽度，返回当前 `window.innerWidth`（像素）。 */
export function useWindowWidth(): number {
	const [width, setWidth] = useState(() => window.innerWidth);
	useEffect(() => {
		const update = (): void => setWidth(window.innerWidth);
		update();
		return subscribeViewportWidth(update);
	}, []);
	return width;
}
