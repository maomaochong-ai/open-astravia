import { existsSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
	dark: false,
	onThemeUpdated: [] as Array<() => void>,
	shownIcon: "",
}));

vi.mock("electron", () => ({
	app: { getAppPath: () => process.cwd(), isPackaged: false, quit: vi.fn() },
	Menu: { buildFromTemplate: vi.fn(() => ({})) },
	nativeImage: {
		createFromPath: (path: string) => ({ path, isEmpty: () => false, setTemplateImage: vi.fn() }),
	},
	nativeTheme: {
		get shouldUseDarkColors() {
			return state.dark;
		},
		on: (_event: string, listener: () => void) => state.onThemeUpdated.push(listener),
	},
	Tray: class {
		constructor(image: { path: string }) {
			state.shownIcon = image.path;
		}
		setImage(image: { path: string }) {
			state.shownIcon = image.path;
		}
		setToolTip() {}
		setContextMenu() {}
		on() {}
	},
}));
vi.mock("./i18n/index.js", () => ({ mainT: (key: string) => key }));
vi.mock("./logger.js", () => ({ getAppLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn() }) }));
vi.mock("./window-manager.js", () => ({
	getMainWindow: () => null,
	showMainWindow: vi.fn(),
	trayIconPaths: { linuxLightPanel: "light-panel", linuxDarkPanel: "dark-panel" },
}));

const originalPlatform = process.platform;

async function startOnLinux(desktop: string, dark: boolean) {
	vi.stubEnv("XDG_CURRENT_DESKTOP", desktop);
	state.dark = dark;
	const { createTray } = await import("./tray-manager.js");
	createTray();
}

function switchTheme(dark: boolean) {
	state.dark = dark;
	for (const listener of state.onThemeUpdated) listener();
}

describe("Linux tray icon", () => {
	beforeEach(() => {
		vi.resetModules();
		state.onThemeUpdated = [];
		state.shownIcon = "";
		Object.defineProperty(process, "platform", { value: "linux" });
	});
	afterEach(() => {
		Object.defineProperty(process, "platform", { value: originalPlatform });
		vi.unstubAllEnvs();
	});

	it("follows the theme on desktops whose panel follows it", async () => {
		await startOnLinux("KDE", false);
		expect(state.shownIcon).toBe("light-panel");

		switchTheme(true);
		expect(state.shownIcon).toBe("dark-panel");

		switchTheme(false);
		expect(state.shownIcon).toBe("light-panel");
	});

	it("stays readable on GNOME's always-dark top bar when the theme is light", async () => {
		await startOnLinux("ubuntu:GNOME", false);
		expect(state.shownIcon).toBe("dark-panel");

		switchTheme(true);
		switchTheme(false);
		expect(state.shownIcon).toBe("dark-panel");
	});
});

it("every tray icon path points at a file in the build resources", async () => {
	const { trayIconPaths } = await vi.importActual<typeof import("./window-manager.js")>("./window-manager.js");
	for (const path of Object.values(trayIconPaths)) {
		expect(existsSync(path), path).toBe(true);
	}
});
