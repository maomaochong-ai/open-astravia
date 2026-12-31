import { useSyncExternalStore } from "react";

/**
 * 窗口是否处于活跃可见状态：用于隐藏/失焦时暂停蜂巢动效。
 *
 * 所有订阅者共用一套 window/document 监听，只有第一个订阅者挂载时才注册事件，
 * 最后一个订阅者卸载时移除，避免多个蜂群卡片各自挂一套 focus/blur/visibilitychange 监听。
 */
const activeListeners = new Set<() => void>();
let stopActiveWatch: (() => void) | null = null;

function notifyActiveChanged(): void {
	for (const listener of [...activeListeners]) listener();
}

function isWindowActive(): boolean {
	return document.visibilityState !== "hidden" && document.hasFocus();
}

function getServerActive(): boolean {
	return true;
}

function startActiveWatch(): () => void {
	window.addEventListener("focus", notifyActiveChanged);
	window.addEventListener("blur", notifyActiveChanged);
	document.addEventListener("visibilitychange", notifyActiveChanged);
	return () => {
		window.removeEventListener("focus", notifyActiveChanged);
		window.removeEventListener("blur", notifyActiveChanged);
		document.removeEventListener("visibilitychange", notifyActiveChanged);
	};
}

function subscribeWindowActive(onChange: () => void): () => void {
	activeListeners.add(onChange);
	if (stopActiveWatch === null) stopActiveWatch = startActiveWatch();
	return () => {
		if (!activeListeners.delete(onChange)) return;
		if (activeListeners.size > 0 || stopActiveWatch === null) return;
		stopActiveWatch();
		stopActiveWatch = null;
	};
}

export function useWindowActive(): boolean {
	return useSyncExternalStore(subscribeWindowActive, isWindowActive, getServerActive);
}
