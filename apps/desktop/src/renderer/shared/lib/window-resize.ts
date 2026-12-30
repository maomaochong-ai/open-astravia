/**
 * OS 窗口外框缩放期间（拖拽窗口边角）的轻量降载协调。
 *
 * macOS 上窗口外框由 AppKit 同步跟随鼠标缩放，网页内容则跨进程异步合成。
 * 缩放期间每帧同时执行 CSS transition、整屏 mask-image 光栅化、叠加 backdrop-filter、
 * 终端重排与消息列表同步回流，容易让渲染进程单帧超过 16ms，导致画面滞后并露出底层毛玻璃。
 *
 * 这里用独立的 `data-window-resizing` 属性标记窗口缩放态（与内部 ResizeHandle 的
 * `data-resizing` 互不干扰），拖动停稳后自动摘除并通知订阅方补齐最终布局。
 */

export const WINDOW_RESIZING_ATTRIBUTE = "data-window-resizing";
export const WINDOW_RESIZE_SETTLE_MS = 140;

const resizeEndListeners = new Set<() => void>();

export function isWindowResizing(): boolean {
	return typeof document !== "undefined" && document.documentElement.hasAttribute(WINDOW_RESIZING_ATTRIBUTE);
}

/** 订阅窗口缩放结束事件（用于拖动停稳后补做贴底、涂鸦尺寸同步或终端 fit）。 */
export function onWindowResizeEnd(listener: () => void): () => void {
	resizeEndListeners.add(listener);
	return () => {
		resizeEndListeners.delete(listener);
	};
}

export function installWindowResizeGuard(settleMs = WINDOW_RESIZE_SETTLE_MS): () => void {
	let settleTimer: number | null = null;
	let active = false;

	const finish = (): void => {
		settleTimer = null;
		if (!active) return;
		active = false;
		document.documentElement.removeAttribute(WINDOW_RESIZING_ATTRIBUTE);
		for (const listener of resizeEndListeners) {
			listener();
		}
	};

	const onResize = (): void => {
		if (!active) {
			active = true;
			document.documentElement.setAttribute(WINDOW_RESIZING_ATTRIBUTE, "");
		}
		if (settleTimer !== null) window.clearTimeout(settleTimer);
		settleTimer = window.setTimeout(finish, settleMs);
	};

	window.addEventListener("resize", onResize, { passive: true });
	return () => {
		window.removeEventListener("resize", onResize);
		if (settleTimer !== null) {
			window.clearTimeout(settleTimer);
			settleTimer = null;
		}
		if (active) {
			active = false;
			document.documentElement.removeAttribute(WINDOW_RESIZING_ATTRIBUTE);
		}
	};
}
