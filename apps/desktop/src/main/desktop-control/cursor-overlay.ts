import { BrowserWindow, screen } from "electron";

const CURSOR_SIZE = 36;
const CURSOR_HTML = `<!doctype html><html><body style="margin:0;background:transparent;overflow:hidden">
<div style="position:fixed;inset:0;display:flex;align-items:center;justify-content:center">
<div style="width:26px;height:26px;border-radius:9999px;border:2px solid rgba(96,165,250,.95);background:rgba(96,165,250,.22);box-shadow:0 0 0 6px rgba(96,165,250,.15)"></div>
</div></body></html>`;

let overlay: BrowserWindow | null = null;
let trackTimer: ReturnType<typeof setInterval> | null = null;
let hideTimer: ReturnType<typeof setTimeout> | null = null;

function ensureOverlay(): BrowserWindow | null {
	if (overlay && !overlay.isDestroyed()) return overlay;
	if (BrowserWindow.getAllWindows().length === 0) return null;
	overlay = new BrowserWindow({
		width: CURSOR_SIZE,
		height: CURSOR_SIZE,
		frame: false,
		transparent: true,
		resizable: false,
		movable: false,
		focusable: false,
		hasShadow: false,
		skipTaskbar: true,
		alwaysOnTop: true,
		show: false,
		webPreferences: { sandbox: true, contextIsolation: true },
	});
	overlay.setIgnoreMouseEvents(true);
	overlay.setAlwaysOnTop(true, "screen-saver");
	void overlay.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(CURSOR_HTML)}`);
	return overlay;
}

function positionOverlay(): void {
	if (!overlay || overlay.isDestroyed()) return;
	const cursor = screen.getCursorScreenPoint();
	overlay.setBounds({
		x: Math.round(cursor.x - CURSOR_SIZE / 2),
		y: Math.round(cursor.y - CURSOR_SIZE / 2),
		width: CURSOR_SIZE,
		height: CURSOR_SIZE,
	});
}

export function showCursorOverlay(): void {
	if (hideTimer) {
		clearTimeout(hideTimer);
		hideTimer = null;
	}
	const window = ensureOverlay();
	if (!window) return;
	positionOverlay();
	if (!window.isVisible()) window.showInactive();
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
}
