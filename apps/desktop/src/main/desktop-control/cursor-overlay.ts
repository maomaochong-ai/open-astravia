import type { DesktopAction } from "@astravia-org/capability-sdk";
import { BrowserWindow, screen } from "electron";
import { applyOverlayZOrder, disposeOverlayZOrder } from "./overlay-z-order.js";

const CURSOR_WINDOW_WIDTH = 260;
const CURSOR_WINDOW_HEIGHT = 96;
const CURSOR_TIP_X = 12;
const CURSOR_TIP_Y = 6;

export interface CursorOverlayMeta {
	readonly label?: string;
	readonly click?: boolean;
}

/** Human-readable badge shown next to the Dart cursor while the host performs a desktop action. */
export function cursorMetaForAction(action: DesktopAction): CursorOverlayMeta {
	switch (action.type) {
		case "click":
			return { label: "点击", click: true };
		case "double":
			return { label: "双击", click: true };
		case "type":
			return { label: "输入" };
		case "key":
			return { label: action.combo ? `按键 ${action.combo}` : "按键" };
		case "scroll":
			return { label: "滚动" };
		case "drag":
			return { label: "拖动" };
		case "wait":
			return { label: "等待" };
	}
}

// Dart-style always-on-top cursor overlay, aligned with the OpenSkydive reference:
// white-outlined black dart, agent badge, click confirmation ring and soft shadow.
// The small transparent window sits only at agent action targets and never reads the real OS pointer.
const CURSOR_HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
*{box-sizing:border-box;user-select:none;-webkit-user-select:none}
html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:transparent;pointer-events:none;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC",sans-serif}
#stage{position:fixed;inset:0;pointer-events:none;overflow:hidden}
#dart{position:absolute;left:0;top:0;width:44px;height:51px;overflow:visible;filter:drop-shadow(0 5px 5px rgba(0,0,0,.36))}
#ring{position:absolute;left:${CURSOR_TIP_X}px;top:${CURSOR_TIP_Y}px;width:16px;height:16px;margin:-8px 0 0 -8px;border-radius:9999px;border:2px solid #22c55e;opacity:0;pointer-events:none}
#ring.is-click{animation:cursorRingPop 520ms cubic-bezier(.16,1,.3,1) forwards}
@keyframes cursorRingPop{0%{transform:scale(.35);opacity:.95}100%{transform:scale(3.4);opacity:0}}
#tag{position:absolute;left:54px;top:31px;display:none;max-width:192px;align-items:center;gap:5px;padding:4px 9px 4px 7px;border-radius:7px;background:#16a34a;border:1px solid rgba(255,255,255,.28);box-shadow:0 7px 20px rgba(0,0,0,.34);color:#fff;font-size:11px;line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#tag.is-visible{display:inline-flex}
#tag .dot{width:7px;height:7px;flex:none;border-radius:9999px;background:#fff}
#tag .brand{font-weight:700}
#tag .sep{opacity:.65}
#tag .text{min-width:0;overflow:hidden;text-overflow:ellipsis}
</style></head><body><div id="stage">
<svg id="dart" viewBox="-26 -14 96 112" fill="none" aria-hidden="true">
  <g transform="scale(1.09 1)">
    <polygon points="-5,1 -14,82 -11,83 6,64 20,58 34,57 53,62 49,52 0,0" fill="#ffffff" stroke="#ffffff" stroke-width="22" stroke-linejoin="round"/>
    <polygon points="-5,1 -14,82 -11,83 6,64 20,58 34,57 53,62 49,52 0,0" fill="#0b0b0c" stroke="#0b0b0c" stroke-width="3" stroke-linejoin="round"/>
  </g>
</svg>
<span id="ring"></span>
<div id="tag"><span class="dot"></span><span class="brand">千里眼</span><span class="sep">·</span><span class="text"></span></div>
</div><script>
const ring = document.getElementById('ring');
const tag = document.getElementById('tag');
const tagText = tag.querySelector('.text');
window.__astraviaCursorShow__ = function(meta){
  meta = meta || {};
  if (meta.label) {
    tagText.textContent = String(meta.label);
    tag.classList.add('is-visible');
  } else {
    tag.classList.remove('is-visible');
  }
  if (meta.click) {
    ring.classList.remove('is-click');
    void ring.offsetWidth;
    ring.classList.add('is-click');
  }
};
</script></body></html>`;

let overlay: BrowserWindow | null = null;
let ready = false;
let pendingMeta: CursorOverlayMeta = {};
let virtualPoint: { x: number; y: number } | null = null;
let lastVirtualPoint: { x: number; y: number } | null = null;
let trackTimer: ReturnType<typeof setInterval> | null = null;
let hideTimer: ReturnType<typeof setTimeout> | null = null;

export interface CursorOverlayPoint {
	readonly x: number;
	readonly y: number;
}

function toDipPoint(point: CursorOverlayPoint): CursorOverlayPoint {
	const converter = screen as unknown as { screenToDipPoint?: (value: CursorOverlayPoint) => CursorOverlayPoint };
	try {
		return typeof converter.screenToDipPoint === "function" ? converter.screenToDipPoint(point) : point;
	} catch {
		return point;
	}
}

function applyMeta(): void {
	if (!overlay || overlay.isDestroyed() || !ready) return;
	const payload = JSON.stringify(pendingMeta);
	void overlay.webContents
		.executeJavaScript(`window.__astraviaCursorShow__ && window.__astraviaCursorShow__(${payload}); true;`)
		.catch(() => undefined);
}

function ensureOverlay(): BrowserWindow | null {
	if (overlay && !overlay.isDestroyed()) return overlay;
	if (BrowserWindow.getAllWindows().length === 0) return null;
	overlay = new BrowserWindow({
		width: CURSOR_WINDOW_WIDTH,
		height: CURSOR_WINDOW_HEIGHT,
		frame: false,
		transparent: true,
		resizable: false,
		movable: false,
		focusable: false,
		hasShadow: false,
		skipTaskbar: true,
		alwaysOnTop: process.platform !== "win32",
		show: false,
		webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false },
	});
	overlay.setIgnoreMouseEvents(true);
	if (process.platform !== "win32") overlay.setAlwaysOnTop(true, "screen-saver");
	ready = false;
	overlay.webContents.on("did-finish-load", () => {
		ready = true;
		applyMeta();
	});
	overlay.on("closed", () => {
		if (overlay) overlay = null;
		ready = false;
	});
	void overlay.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(CURSOR_HTML)}`);
	return overlay;
}

function positionOverlay(): void {
	if (!overlay || overlay.isDestroyed()) return;
	if (!virtualPoint) return;
	overlay.setBounds({
		x: Math.round(virtualPoint.x - CURSOR_TIP_X),
		y: Math.round(virtualPoint.y - CURSOR_TIP_Y),
		width: CURSOR_WINDOW_WIDTH,
		height: CURSOR_WINDOW_HEIGHT,
	});
}

export interface CursorOverlayShowOptions {
	/** 目标窗口原生句柄（Windows）：浮层插到该窗口之上、用户当前前台窗口之下。 */
	readonly ownerHwnd?: string | null;
}

/**
 * Show the virtual agent pointer at an agent action target. The overlay never reads or follows the
 * user's real mouse pointer; when no target is supplied it reuses the last virtual position.
 */
export function showCursorOverlay(
	meta: CursorOverlayMeta = {},
	point?: CursorOverlayPoint | null,
	options?: CursorOverlayShowOptions,
): void {
	if (hideTimer) {
		clearTimeout(hideTimer);
		hideTimer = null;
	}
	pendingMeta = meta;
	if (point) {
		virtualPoint = toDipPoint(point);
		lastVirtualPoint = virtualPoint;
	} else if (lastVirtualPoint) {
		virtualPoint = lastVirtualPoint;
	} else {
		virtualPoint = null;
		return;
	}
	// Windows 上没有已知目标窗口时宁可隐藏，也不能用全局置顶浮层盖住用户正在使用的程序。
	if (process.platform === "win32" && !options?.ownerHwnd) {
		if (overlay && !overlay.isDestroyed() && overlay.isVisible()) overlay.hide();
		return;
	}
	const window = ensureOverlay();
	if (!window) return;
	positionOverlay();
	if (!window.isVisible()) window.showInactive();
	if (process.platform === "win32") applyOverlayZOrder(window, options?.ownerHwnd);
	else window.moveTop?.();
	applyMeta();
	if (!trackTimer) trackTimer = setInterval(positionOverlay, 16);
}

export function scheduleCursorOverlayHide(ms = 700): void {
	if (hideTimer) clearTimeout(hideTimer);
	hideTimer = setTimeout(() => {
		hideTimer = null;
		if (trackTimer) {
			clearInterval(trackTimer);
			trackTimer = null;
		}
		if (overlay && !overlay.isDestroyed()) overlay.hide();
		virtualPoint = null;
	}, ms);
}

export function disposeCursorOverlay(): void {
	if (hideTimer) {
		clearTimeout(hideTimer);
		hideTimer = null;
	}
	if (trackTimer) {
		clearInterval(trackTimer);
		trackTimer = null;
	}
	if (overlay && !overlay.isDestroyed()) overlay.destroy();
	overlay = null;
	ready = false;
	virtualPoint = null;
	lastVirtualPoint = null;
	disposeOverlayZOrder();
}
