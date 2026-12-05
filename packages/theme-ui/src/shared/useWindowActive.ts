import { useSyncExternalStore } from "react";

/**
 * 窗口是否在前台且可见（`document.visibilityState === "visible" && document.hasFocus()`）。
 *
 * 为什么需要它：CSS 动画与脚本创建的 Web Animations 都能被
 * `installInactiveWindowAnimationPause` 统一暂停（它们出现在 `document.getAnimations()` 里），
 * 但 motion 的无限动画走自己的 frameloop（rAF 逐帧改写样式），拿不到句柄——失焦后仍在
 * 一帧一帧地跑。装饰性动画（脉冲、漂浮、抖动）在没人看的时候不该继续，尤其主窗口有毛玻璃
 * 时每一帧都要整窗重新合成。
 *
 * 用法：把这个值接到 `animate` 上，失焦时传 `undefined`——motion 会停在新动画的启动处，
 * 已应用的样式留在当前帧，回到前台再从头播。不要用它去关有限动画（入场/退场），
 * 那会让元素卡在中间态。
 */
function subscribe(listener: () => void): () => void {
	window.addEventListener("focus", listener);
	window.addEventListener("blur", listener);
	document.addEventListener("visibilitychange", listener);
	return () => {
		window.removeEventListener("focus", listener);
		window.removeEventListener("blur", listener);
		document.removeEventListener("visibilitychange", listener);
	};
}

function getSnapshot(): boolean {
	return document.visibilityState === "visible" && document.hasFocus();
}

/** 服务端 / 无 DOM 环境按「在前台」处理，避免把动画永久关掉。 */
function getServerSnapshot(): boolean {
	return true;
}

export function useWindowActive(): boolean {
	return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
