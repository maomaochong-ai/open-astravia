import { beforeEach, describe, expect, it, vi } from "vitest";

const setIcon = vi.fn();
const setAppDetails = vi.fn();
const isDestroyed = vi.fn(() => false);
const windows: Array<Record<string, unknown>> = [];

vi.mock("electron", () => ({
	app: {
		isPackaged: false,
		getPath: () => "/user-data",
		dock: { setIcon: vi.fn() },
	},
	BrowserWindow: {
		getAllWindows: () => windows,
	},
	nativeImage: {
		createFromPath: () => ({ isEmpty: () => false }),
	},
}));

vi.mock("../config/desktop-config-store.js", () => ({
	readAppIconIdSync: () => "coding",
	updateDesktopConfig: vi.fn(async () => undefined),
}));

vi.mock("../logger.js", () => ({ getAppLogger: () => ({ warn: vi.fn(), info: vi.fn() }) }));

vi.mock("./windows-shortcuts.js", () => ({
	shortcutDirectories: () => [],
	stableAppIconPath: (dir: string) => `${dir}/app-icon.ico`,
	syncWindowsShortcutIcons: vi.fn(async () => ({ changed: 0 })),
}));

async function load() {
	vi.resetModules();
	return import("./app-icon-service.js");
}

beforeEach(() => {
	windows.length = 0;
	setIcon.mockClear();
	setAppDetails.mockClear();
	isDestroyed.mockClear();
});

describe("Windows 任务栏图标绑定", () => {
	it("套用图标时把任务栏按钮绑到同步好的稳定 .ico，而不是只改 setIcon", async () => {
		const win = { isDestroyed, setIcon, setAppDetails };
		windows.push(win);
		const original = process.platform;
		Object.defineProperty(process, "platform", { value: "win32", configurable: true });
		try {
			const { applyAppIcon } = await load();
			applyAppIcon();

			// setIcon 只影响窗口自身；任务栏按钮读的是 AppUserModelID 指向的图标路径。
			expect(setIcon).toHaveBeenCalled();
			expect(setAppDetails).toHaveBeenCalledWith(
				expect.objectContaining({
					appId: "com.astravia.desktop",
					appIconPath: "/user-data/app-icon.ico",
					appIconIndex: 0,
				}),
			);
		} finally {
			Object.defineProperty(process, "platform", { value: original, configurable: true });
		}
	});

	it("非 Windows 平台不碰任务栏 API", async () => {
		const win = { isDestroyed, setIcon, setAppDetails };
		windows.push(win);
		const original = process.platform;
		Object.defineProperty(process, "platform", { value: "linux", configurable: true });
		try {
			const { applyAppIcon } = await load();
			applyAppIcon();

			expect(setIcon).toHaveBeenCalled();
			expect(setAppDetails).not.toHaveBeenCalled();
		} finally {
			Object.defineProperty(process, "platform", { value: original, configurable: true });
		}
	});

	it("启动阶段先把选中图标写进稳定 .ico，再交给绑定", async () => {
		const original = process.platform;
		Object.defineProperty(process, "platform", { value: "win32", configurable: true });
		try {
			const { syncWindowsShortcutIcons } = await import("./windows-shortcuts.js");
			const sync = vi.mocked(syncWindowsShortcutIcons);
			sync.mockClear();
			const { prepareWindowsAppIcon } = await load();

			await prepareWindowsAppIcon();

			// 重启后任务栏看到的就是用户选过的那个图标，而不是 userData 里残留的上一版。
			expect(sync).toHaveBeenCalledWith(
				expect.objectContaining({
					iconSourcePath: expect.stringContaining("coding.ico"),
					userDataDir: "/user-data",
				}),
			);
		} finally {
			Object.defineProperty(process, "platform", { value: original, configurable: true });
		}
	});

	it("非 Windows 平台不做启动期图标落盘", async () => {
		const original = process.platform;
		Object.defineProperty(process, "platform", { value: "darwin", configurable: true });
		try {
			const { syncWindowsShortcutIcons } = await import("./windows-shortcuts.js");
			const sync = vi.mocked(syncWindowsShortcutIcons);
			sync.mockClear();
			const { prepareWindowsAppIcon } = await load();

			await prepareWindowsAppIcon();

			expect(sync).not.toHaveBeenCalled();
		} finally {
			Object.defineProperty(process, "platform", { value: original, configurable: true });
		}
	});
});
