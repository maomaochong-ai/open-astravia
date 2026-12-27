import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

class FakeWebContents extends EventEmitter {
	readonly session = {};
	isDestroyed = () => false;
	getURL = () => "app://main";
	setWindowOpenHandler = vi.fn();
}

class FakeWindow extends EventEmitter {
	readonly webContents = new FakeWebContents();
	visible = true;
	readonly loadFile = vi.fn(async () => {});
	readonly loadURL = vi.fn(async () => {});
	isDestroyed = () => false;
	isVisible = () => this.visible;
	isMinimized = () => false;
	focus = vi.fn();
	show = (): void => {
		this.visible = true;
		this.emit("show");
	};
	hide = (): void => {
		this.visible = false;
		this.emit("hide");
	};
	get loads(): number {
		return this.loadFile.mock.calls.length + this.loadURL.mock.calls.length;
	}
}

vi.mock("electron", () => ({
	app: { isPackaged: false, getAppPath: () => process.cwd(), focus: vi.fn() },
	BrowserWindow: vi.fn(() => new FakeWindow()),
	nativeTheme: { shouldUseDarkColors: false },
}));
vi.mock("./app-icon/app-icon-service.js", () => ({ getWindowIconOverride: () => undefined }));
vi.mock("./app-monitor/app-monitor-service.js", () => ({ setAppMonitorWindowVisible: vi.fn() }));
vi.mock("./i18n/index.js", () => ({ getLanguageState: () => ({ language: "en", preference: "system" }) }));
vi.mock("./logger.js", () => ({
	getAppLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), log: vi.fn() }),
}));
vi.mock("./open-external.js", () => ({ openExternalUrl: vi.fn() }));
vi.mock("./speech-input/media-permissions.js", () => ({ configureMainWindowMediaPermissions: vi.fn() }));
vi.mock("./ui-zoom/ui-zoom-service.js", () => ({
	attachUiZoom: vi.fn(),
	getInitialTrafficLightPosition: () => ({ x: 0, y: 0 }),
}));

async function openWindow() {
	const manager = await import("./window-manager.js");
	const win = manager.createWindow() as unknown as FakeWindow;
	return { manager, win };
}

beforeEach(() => {
	vi.resetModules();
	vi.stubEnv("ASTRAVIA_DESKTOP_DEV_URL", "");
	vi.stubEnv("ASTRAVIA_E2E", "1");
});

afterEach(() => {
	vi.unstubAllEnvs();
});

describe("renderer crash auto reload", () => {
	it("reloads a visible window whose renderer crashed", async () => {
		const { win } = await openWindow();
		win.webContents.emit("render-process-gone", {}, { reason: "crashed", exitCode: 1 });
		expect(win.loads).toBe(1);
	});

	it("ignores a clean exit", async () => {
		const { win } = await openWindow();
		win.webContents.emit("render-process-gone", {}, { reason: "clean-exit", exitCode: 0 });
		expect(win.loads).toBe(0);
	});

	it("defers a hidden window's reload until it is shown again", async () => {
		const { win } = await openWindow();
		win.hide();
		win.webContents.emit("render-process-gone", {}, { reason: "crashed", exitCode: 1 });
		expect(win.loads).toBe(0);

		win.show();
		expect(win.loads).toBe(1);
	});

	it("stops reloading after hitting the crash loop limit", async () => {
		const { manager, win } = await openWindow();
		for (let i = 0; i < manager.RENDERER_CRASH_MAX_RELOADS + 2; i += 1) {
			win.webContents.emit("render-process-gone", {}, { reason: "crashed", exitCode: 1 });
		}
		expect(win.loads).toBe(manager.RENDERER_CRASH_MAX_RELOADS);
	});
});
