import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const electronMock = vi.hoisted(() => {
	const instances: Array<Record<string, unknown>> = [];
	class FakeBrowserWindow {
		visible = false;
		destroyed = false;
		loadCb: (() => void) | null = null;
		bounds: unknown = null;
		webContents = {
			on: vi.fn((event: string, cb: () => void) => {
				if (event === "did-finish-load") this.loadCb = cb;
			}),
			executeJavaScript: vi.fn(async () => undefined),
		};
		setIgnoreMouseEvents = vi.fn();
		setAlwaysOnTop = vi.fn();
		loadURL = vi.fn(async () => undefined);
		setBounds = vi.fn((next: unknown) => {
			this.bounds = next;
		});
		showInactive = vi.fn(() => {
			this.visible = true;
		});
		hide = vi.fn(() => {
			this.visible = false;
		});
		isVisible = () => this.visible;
		isDestroyed = () => this.destroyed;
		destroy = vi.fn(() => {
			this.destroyed = true;
		});
		static getAllWindows = () => (instances.length > 0 ? instances : [{}]);
		constructor() {
			instances.push(this as unknown as Record<string, unknown>);
		}
	}
	return {
		FakeBrowserWindow,
		instances,
		screenToDipRect: vi.fn((_window: unknown, rect: { x: number; y: number; width: number; height: number }) => ({
			x: rect.x / 2,
			y: rect.y / 2,
			width: rect.width / 2,
			height: rect.height / 2,
		})),
	};
});

vi.mock("electron", () => ({
	BrowserWindow: electronMock.FakeBrowserWindow,
	screen: { screenToDipRect: electronMock.screenToDipRect },
}));

const { disposeGuideOverlay, presentGuideOverlay } = await import("./guide-overlay-window.js");

const originalPlatform = process.platform;

beforeEach(() => {
	disposeGuideOverlay();
	electronMock.instances.length = 0;
	vi.clearAllMocks();
	Object.defineProperty(process, "platform", { value: "darwin" });
});

afterEach(() => {
	disposeGuideOverlay();
	Object.defineProperty(process, "platform", { value: originalPlatform });
});

function lastWindow(): {
	loadCb?: (() => void) | null;
	bounds: unknown;
	webContents: { executeJavaScript: ReturnType<typeof vi.fn> };
	setBounds: ReturnType<typeof vi.fn>;
	showInactive: ReturnType<typeof vi.fn>;
	hide: ReturnType<typeof vi.fn>;
} {
	return electronMock.instances.at(-1) as never;
}

describe("native guide overlay window", () => {
	it("shows annotations on the target window bounds and hides on empty", () => {
		presentGuideOverlay({
			bounds: { x: 100, y: 80, w: 1200, h: 800 },
			annotations: [{ kind: "point", point: { x: 500, y: 250 }, label: "发送", step: 1 }],
			answer: "请点击发送",
		});
		const win = lastWindow();
		win.loadCb?.();
		expect(win.setBounds).toHaveBeenCalledWith({ x: 100, y: 80, width: 1200, height: 800 });
		expect(win.showInactive).toHaveBeenCalled();
		expect(win.webContents.executeJavaScript).toHaveBeenCalledWith(expect.stringContaining('"label":"发送"'), true);
		expect(win.webContents.executeJavaScript).toHaveBeenCalledWith(
			expect.stringContaining('"answer":"请点击发送"'),
			true,
		);

		presentGuideOverlay({ bounds: null, annotations: [] });
		expect(win.hide).toHaveBeenCalled();
	});

	it("converts Windows physical bounds to DIP before positioning", () => {
		Object.defineProperty(process, "platform", { value: "win32" });
		presentGuideOverlay({
			bounds: { x: 200, y: 160, w: 800, h: 600 },
			annotations: [{ kind: "target", box: { x: 100, y: 100, w: 200, h: 100 } }],
		});
		const win = lastWindow();
		win.loadCb?.();
		expect(electronMock.screenToDipRect).toHaveBeenCalledWith(null, {
			x: 200,
			y: 160,
			width: 800,
			height: 600,
		});
		expect(win.setBounds).toHaveBeenCalledWith({ x: 100, y: 80, width: 400, height: 300 });
	});
});
