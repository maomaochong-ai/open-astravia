import type { DesktopOverlayAnnotation } from "@astravia-org/capability-sdk";
import { BrowserWindow, screen } from "electron";
import type { DesktopWindowBounds } from "./contracts.js";
import { applyOverlayZOrder, disposeOverlayZOrder } from "./overlay-z-order.js";

export interface GuideOverlayContent {
	/** 目标窗口边界（平台原生坐标）；null 表示清除浮层。 */
	bounds: DesktopWindowBounds | null;
	annotations: readonly DesktopOverlayAnnotation[];
	answer?: string;
	/** 目标窗口原生句柄（Windows），让标注跟随目标窗口层级而不是盖住用户当前应用。 */
	ownerHwnd?: string | null;
}

interface OverlayPayload {
	annotations: readonly DesktopOverlayAnnotation[];
	answer?: string;
}

const OVERLAY_SHELL_HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:transparent;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;}
#root{position:fixed;inset:0;pointer-events:none;}
.mark{position:absolute;box-sizing:border-box;}
.mark.point{border-radius:9999px;border:2px solid var(--c);background:color-mix(in srgb,var(--c) 18%,transparent);transform:translate(-50%,-50%);width:22px;height:22px;}
.mark.box,.mark.target{border:2px solid var(--c);border-radius:8px;background:color-mix(in srgb,var(--c) 14%,transparent);}
.label{position:absolute;top:100%;left:0;margin-top:4px;max-width:260px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:2px 6px;border-radius:6px;background:rgba(17,24,39,.92);color:#fff;font-size:11px;line-height:16px;border:1px solid var(--c);}
.badge{position:absolute;top:-10px;left:-10px;width:20px;height:20px;border-radius:9999px;background:var(--c);color:#fff;font-size:11px;font-weight:600;display:flex;align-items:center;justify-content:center;box-shadow:0 1px 4px rgba(0,0,0,.35);}
.answer{position:absolute;top:20px;left:50%;transform:translateX(-50%);max-width:520px;padding:10px 14px;border-radius:12px;background:rgba(255,255,255,.96);color:#111827;font-size:13px;line-height:20px;box-shadow:0 8px 28px rgba(0,0,0,.25);}
</style></head><body><div id="root"></div><script>
window.__astraviaGuideOverlay = function(state){
  var root = document.getElementById('root');
  root.innerHTML = '';
  var annotations = (state && state.annotations) || [];
  annotations.forEach(function(a){
    var color = a.kind === 'target' ? '#fbbf24' : '#60a5fa';
    var el;
    if (a.box) {
      el = document.createElement('div');
      el.className = 'mark ' + (a.kind === 'box' || a.kind === 'target' ? a.kind : 'box');
      el.style.left = (Math.max(0, Math.min(1000, a.box.x)) / 10) + '%';
      el.style.top = (Math.max(0, Math.min(1000, a.box.y)) / 10) + '%';
      el.style.width = (Math.max(2, Math.min(1000, a.box.w)) / 10) + '%';
      el.style.height = (Math.max(2, Math.min(1000, a.box.h)) / 10) + '%';
    } else if (a.point) {
      el = document.createElement('div');
      el.className = 'mark point';
      el.style.left = (Math.max(0, Math.min(1000, a.point.x)) / 10) + '%';
      el.style.top = (Math.max(0, Math.min(1000, a.point.y)) / 10) + '%';
    } else { return; }
    el.style.setProperty('--c', color);
    if (typeof a.step === 'number') {
      var badge = document.createElement('div');
      badge.className = 'badge';
      badge.textContent = String(a.step);
      badge.style.setProperty('--c', color);
      el.appendChild(badge);
    }
    if (a.label) {
      var label = document.createElement('div');
      label.className = 'label';
      label.textContent = a.label;
      label.style.setProperty('--c', color);
      el.appendChild(label);
    }
    root.appendChild(el);
  });
  if (state && state.answer) {
    var card = document.createElement('div');
    card.className = 'answer';
    card.textContent = state.answer;
    root.appendChild(card);
  }
};
</script></body></html>`;

let overlayWindow: BrowserWindow | null = null;
let windowReady = false;
let lastPayload: OverlayPayload | null = null;
let lastBounds: DesktopWindowBounds | null = null;
let lastOwnerHwnd: string | null | undefined;

function toDipBounds(bounds: DesktopWindowBounds): DesktopWindowBounds {
	if (process.platform !== "win32") return bounds;
	try {
		const rect = screen.screenToDipRect(null, {
			x: bounds.x,
			y: bounds.y,
			width: bounds.w,
			height: bounds.h,
		});
		return { x: rect.x, y: rect.y, w: rect.width, h: rect.height };
	} catch {
		return bounds;
	}
}

function ensureOverlayWindow(): BrowserWindow | null {
	if (overlayWindow && !overlayWindow.isDestroyed()) return overlayWindow;
	if (BrowserWindow.getAllWindows().length === 0) return null;
	const win = new BrowserWindow({
		width: 1,
		height: 1,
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
	win.setIgnoreMouseEvents(true);
	if (process.platform !== "win32") win.setAlwaysOnTop(true, "screen-saver");
	win.webContents.on("did-finish-load", () => {
		windowReady = true;
		flushOverlay();
	});
	overlayWindow = win;
	windowReady = false;
	void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(OVERLAY_SHELL_HTML)}`);
	return win;
}

function flushOverlay(): void {
	const win = overlayWindow;
	if (!win || win.isDestroyed()) return;
	if (!lastPayload || !lastBounds) {
		if (win.isVisible()) win.hide();
		return;
	}
	if (!windowReady) return;
	// Windows 上服务明确报告没有目标窗口句柄时不显示，避免标注浮层覆盖用户当前前台程序。
	if (process.platform === "win32" && lastOwnerHwnd === null) {
		if (win.isVisible()) win.hide();
		return;
	}
	win.setBounds({
		x: Math.round(lastBounds.x),
		y: Math.round(lastBounds.y),
		width: Math.max(1, Math.round(lastBounds.w)),
		height: Math.max(1, Math.round(lastBounds.h)),
	});
	if (!win.isVisible()) win.showInactive();
	if (process.platform === "win32" && lastOwnerHwnd) applyOverlayZOrder(win, lastOwnerHwnd);
	const payload = JSON.stringify(lastPayload);
	void win.webContents
		.executeJavaScript(`window.__astraviaGuideOverlay && window.__astraviaGuideOverlay(${payload});`, true)
		.catch(() => undefined);
}

/** 显示或清除跨应用引导/预演浮层；bounds 为 null 或内容为空时隐藏。 */
export function presentGuideOverlay(content: GuideOverlayContent): void {
	const cleared = content.annotations.length === 0 && !content.answer;
	if (!content.bounds || cleared) {
		lastPayload = null;
		lastBounds = null;
		lastOwnerHwnd = undefined;
		flushOverlay();
		return;
	}
	lastBounds = toDipBounds(content.bounds);
	lastOwnerHwnd = content.ownerHwnd;
	lastPayload = {
		annotations: content.annotations,
		...(content.answer ? { answer: content.answer } : {}),
	};
	ensureOverlayWindow();
	flushOverlay();
}

/** 释放浮层窗口（主窗口销毁/服务释放时调用）。 */
export function disposeGuideOverlay(): void {
	lastPayload = null;
	lastBounds = null;
	lastOwnerHwnd = undefined;
	windowReady = false;
	if (overlayWindow && !overlayWindow.isDestroyed()) overlayWindow.destroy();
	overlayWindow = null;
	disposeOverlayZOrder();
}
