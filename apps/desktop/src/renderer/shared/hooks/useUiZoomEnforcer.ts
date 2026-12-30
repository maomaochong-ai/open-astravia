import { useEffect } from "react";
import { uiZoomNeedsCorrection } from "../../../shared/ui-zoom";

/** 窗口重新可见后 Chromium 可能稍后才把缩放改回去，所以延后再核对一次。 */
const RECHECK_DELAY_MS = 300;

/**
 * 保证页面实际缩放等于档位。
 *
 * 主进程 webContents.setZoomFactor 的值由 Chromium 按 URL 记；file:// 页面没有域名，用的是含
 * `#/路由` 的完整地址，于是路由一变就查不到（或查到陈旧值），下次窗口尺寸变化、重新显示时画面
 * 便跳回 100%。经 webFrame 写过一次后，缩放改为跟着当前页面走，换路由不丢，主进程之后改档也沿用。
 * 所以挂载时必须无条件写：启动那一刻实际值往往恰好正确，只在不一致时写就会漏掉。
 *
 * 重新可见、重新获得焦点时再核对一次兜底，不一致才纠正。
 */
export function useUiZoomEnforcer(factor: number, enabled: boolean): void {
	useEffect(() => {
		if (!enabled) return;
		const check = () => {
			const api = window.astravia.uiZoom;
			if (uiZoomNeedsCorrection(api.getActualZoom(), factor)) api.applyZoom(factor);
		};
		let timer: ReturnType<typeof setTimeout> | undefined;
		const checkNowAndLater = () => {
			check();
			clearTimeout(timer);
			timer = setTimeout(check, RECHECK_DELAY_MS);
		};
		const onVisibility = () => {
			if (document.visibilityState === "visible") checkNowAndLater();
		};
		window.astravia.uiZoom.applyZoom(factor);
		document.addEventListener("visibilitychange", onVisibility);
		window.addEventListener("focus", checkNowAndLater);
		return () => {
			clearTimeout(timer);
			document.removeEventListener("visibilitychange", onVisibility);
			window.removeEventListener("focus", checkNowAndLater);
		};
	}, [factor, enabled]);
}
