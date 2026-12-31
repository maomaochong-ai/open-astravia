import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

class FakeWebContents extends EventEmitter {
	readonly session = {};
	readonly forcefullyCrashRenderer = vi.fn(() => {
		this.emit("render-process-gone", {}, { reason: "killed", exitCode: 2 });
	});
	isDestroyed = () => false;
	getURL = () => "app://main";
	setWindowOpenHandler = vi.fn();
}

class FakeWindow extends EventEmitter {
	readonly webContents = new FakeWebContents();
	visible = true;
	minimized = false;
	opacity = 1;
	readonly loadFile = vi.fn(async () => {});
	readonly loadURL = vi.fn(async () => {});
	isDestroyed = () => false;
	isVisible = () => this.visible;
	isMinimized = () => this.minimized;
	focus = vi.fn();
	setOpacity = (value: number): void => {
		this.opacity = value;
	};
	show = (): void => {
		this.visible = true;
		this.emit("show");
	};
	hide = (): void => {
		this.visible = false;
		this.emit("hide");
	};
	minimize = (): void => {
		this.minimized = true;
		this.emit("minimize");
	};
	restore = (): void => {
		this.minimized = false;
		this.emit("restore");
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
const rendererConsoleErrors: string[] = [];
const windowErrors: string[] = [];
vi.mock("./logger.js", () => ({
	getAppLogger: (_scope: string, type?: string) => ({
		info: vi.fn(),
		warn: vi.fn(),
		error: (message: string) => {
			if (type === "render") rendererConsoleErrors.push(message);
			else windowErrors.push(message);
		},
		log: vi.fn(),
	}),
}));
vi.mock("./open-external.js", () => ({ openExternalUrl: vi.fn() }));
vi.mock("./speech-input/media-permissions.js", () => ({ configureMainWindowMediaPermissions: vi.fn() }));
vi.mock("./ui-zoom/ui-zoom-service.js", () => ({
	attachUiZoom: vi.fn(),
	getInitialTrafficLightPosition: () => ({ x: 0, y: 0 }),
}));

const platform = process.platform;

async function openWindow() {
	const manager = await import("./window-manager.js");
	const win = manager.createWindow() as unknown as FakeWindow;
	return { manager, win };
}

beforeEach(() => {
	rendererConsoleErrors.length = 0;
	windowErrors.length = 0;
	vi.useFakeTimers();
	vi.resetModules();
	vi.stubEnv("ASTRAVIA_DESKTOP_DEV_URL", "");
	vi.stubEnv("ASTRAVIA_E2E", "1");
	Object.defineProperty(process, "platform", { value: "darwin" });
});

afterEach(() => {
	Object.defineProperty(process, "platform", { value: platform });
	vi.unstubAllEnvs();
	vi.useRealTimers();
});

describe("hidden main window renderer", () => {
	it("keeps the page when the window was only covered by another window", async () => {
		const { manager, win } = await openWindow();
		win.emit("hide"); // macOS 遮挡：发 hide，但 isVisible() 仍为 true
		vi.advanceTimersByTime(manager.RENDERER_SUSPEND_DELAY_MS * 2);

		manager.showMainWindow();

		expect(win.webContents.forcefullyCrashRenderer).not.toHaveBeenCalled();
		expect(win.loads).toBe(0);
		expect(win.opacity).toBe(1);
	});

	it("stays transparent after a real suspension until the boot frame is painted", async () => {
		const { manager, win } = await openWindow();
		win.hide();
		vi.advanceTimersByTime(manager.RENDERER_SUSPEND_DELAY_MS);
		expect(win.webContents.forcefullyCrashRenderer).toHaveBeenCalledOnce();

		manager.showMainWindow();
		expect(win.loads).toBe(1);
		expect(win.visible).toBe(true);
		expect(win.opacity).toBe(0);

		manager.markMainWindowBootPainted();
		await vi.advanceTimersByTimeAsync(0);
		expect(win.opacity).toBe(1);
	});

	it("keeps the page when restored before the idle delay expires", async () => {
		const { manager, win } = await openWindow();
		win.hide();
		vi.advanceTimersByTime(manager.RENDERER_SUSPEND_DELAY_MS - 1_000);

		win.show();

		expect(win.webContents.forcefullyCrashRenderer).not.toHaveBeenCalled();
		expect(win.loads).toBe(0);
		expect(win.opacity).toBe(1);
	});

	it("conceals the window until the boot frame is painted on non-mac platforms too", async () => {
		Object.defineProperty(process, "platform", { value: "win32" });
		const { manager, win } = await openWindow();
		win.hide();
		vi.advanceTimersByTime(manager.RENDERER_SUSPEND_DELAY_MS);

		manager.showMainWindow();
		expect(win.loads).toBe(1);
		expect(win.opacity).toBe(0);

		manager.markMainWindowBootPainted();
		await vi.advanceTimersByTimeAsync(0);
		expect(win.opacity).toBe(1);
	});

	it("retries a failed reload after suspension and succeeds on the next attempt", async () => {
		const { manager, win } = await openWindow();
		win.hide();
		vi.advanceTimersByTime(manager.RENDERER_SUSPEND_DELAY_MS);
		win.loadFile.mockRejectedValueOnce(new Error("load failed"));

		manager.showMainWindow();
		await vi.advanceTimersByTimeAsync(0);
		expect(win.loads).toBe(1);
		expect(windowErrors.some((message) => message.includes("loadFile failed"))).toBe(true);

		await vi.advanceTimersByTimeAsync(manager.SUSPENDED_RELOAD_RETRY_DELAY_MS);
		expect(win.loads).toBe(2);
		expect(windowErrors.some((message) => message.includes("suspended renderer reload failed"))).toBe(false);
	});

	it("reports a terminal error when reloading a suspended renderer keeps failing", async () => {
		const { manager, win } = await openWindow();
		win.hide();
		vi.advanceTimersByTime(manager.RENDERER_SUSPEND_DELAY_MS);
		win.loadFile.mockRejectedValue(new Error("load failed"));

		manager.showMainWindow();
		await vi.advanceTimersByTimeAsync(0);
		await vi.advanceTimersByTimeAsync(manager.SUSPENDED_RELOAD_RETRY_DELAY_MS);

		expect(win.loads).toBe(2);
		expect(windowErrors.some((message) => message.includes("suspended renderer reload failed"))).toBe(true);
	});

	it("reloads when the system shows the window and reveals it even if painting never finishes", async () => {
		const { manager, win } = await openWindow();
		win.hide();
		vi.advanceTimersByTime(manager.RENDERER_SUSPEND_DELAY_MS);

		win.show(); // ⌘Tab：不经过 showMainWindow
		expect(win.loads).toBe(1);
		expect(win.opacity).toBe(0);

		await vi.advanceTimersByTimeAsync(2_000);
		expect(win.opacity).toBe(1);
	});

	it("wakes for background work without revealing the window", async () => {
		const { manager, win } = await openWindow();
		win.hide();
		vi.advanceTimersByTime(manager.RENDERER_SUSPEND_DELAY_MS);

		expect(manager.wakeSuspendedMainWindowRenderer()).toBe(true);

		expect(win.loads).toBe(1);
		expect(win.visible).toBe(false);
		expect(win.opacity).toBe(1);
	});

	it("suspends a minimized window after the delay, notifies listener, and reloads on restore", async () => {
		const { manager, win } = await openWindow();
		let suspendedNotifications = 0;
		manager.setRendererSuspendedListener(() => {
			suspendedNotifications += 1;
		});

		win.minimize();
		vi.advanceTimersByTime(manager.RENDERER_SUSPEND_DELAY_MS);
		expect(win.webContents.forcefullyCrashRenderer).toHaveBeenCalledOnce();
		expect(suspendedNotifications).toBe(1);

		win.restore();
		expect(win.loads).toBe(1);
		expect(win.opacity).toBe(0);

		manager.markMainWindowBootPainted();
		await vi.advanceTimersByTimeAsync(0);
		expect(win.opacity).toBe(1);
	});

	it("defers crash reload while minimized until the window is restored", async () => {
		const { win } = await openWindow();
		win.minimize();

		win.webContents.emit("render-process-gone", {}, { reason: "crashed", exitCode: 11 });
		expect(win.loads).toBe(0);

		win.restore();
		expect(win.loads).toBe(1);
	});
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

describe("renderer console diagnostic filtering", () => {
	it("suppresses Chromium ResizeObserver delivery warnings even when sourceId carries the page URL", async () => {
		const { win } = await openWindow();

		win.webContents.emit("console-message", {
			level: "error",
			message: "ResizeObserver loop completed with undelivered notifications.",
			lineNumber: 0,
			sourceId: "http://127.0.0.1:3020/#/",
		});

		expect(rendererConsoleErrors).toEqual([]);
	});
});
