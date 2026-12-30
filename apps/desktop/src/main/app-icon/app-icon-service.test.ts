import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { setIcon, setAppDetails, dockSetIcon, createFromPath, isDestroyed, windows, icons, env, userDefaults } =
	vi.hoisted(() => ({
		setIcon: vi.fn(),
		setAppDetails: vi.fn(),
		dockSetIcon: vi.fn(),
		createFromPath: vi.fn((path: string) => {
			const size = path.includes("-mac") ? 1024 : 512;
			return {
				path,
				isEmpty: () => false,
				getSize: () => ({ width: size, height: size }),
				resize: ({ width }: { width: number }) => fakeImage(path, width),
				toBitmap: () => Buffer.alloc(size * size * 4, 0xff),
				toPNG: () => Buffer.from(`${path}:${size}`),
			};
		}),
		isDestroyed: vi.fn(() => false),
		windows: [] as Array<Record<string, unknown>>,
		/** 当前"配置里保存的图标 id"，测试可以改。 */
		icons: { id: "coding" as string },
		/** 是否打包态；任务栏身份（appId）跟着它变。 */
		env: { packaged: false },
		userDefaults: new Map<string, unknown>(),
	}));
const catalog = vi.hoisted(() => ({ plugins: [] as Array<Record<string, unknown>> }));
const config = vi.hoisted(() => ({ current: {} as { appIconId?: string } }));
const cache = vi.hoisted(() => ({ root: "" }));

function fakeImage(path: string, size: number) {
	return {
		path,
		isEmpty: () => false,
		getSize: () => ({ width: size, height: size }),
		resize: ({ width }: { width: number }) => fakeImage(path, width),
		toBitmap: () => Buffer.alloc(size * size * 4, 0xff),
		toPNG: () => Buffer.from(`${path}:${size}`),
	};
}

vi.mock("electron", () => ({
	app: {
		get isPackaged() {
			return env.packaged;
		},
		getPath: () => "/user-data",
		dock: { setIcon: dockSetIcon },
	},
	BrowserWindow: {
		getAllWindows: () => windows,
	},
	nativeImage: {
		createFromPath,
		createEmpty: () => ({ isEmpty: () => true }),
		createFromBitmap: (_bitmap: Buffer, { width }: { width: number }) => fakeImage("composed", width),
	},
	systemPreferences: {
		setUserDefault: (key: string, _type: string, value: unknown) => userDefaults.set(key, value),
		removeUserDefault: (key: string) => userDefaults.delete(key),
		postNotification: vi.fn(),
	},
}));

vi.mock("../plugins/plugin-catalog.js", () => ({
	listPlugins: () => catalog.plugins,
	onPluginsChanged: () => () => {},
}));
vi.mock("../cache/application-cache-service.js", () => ({
	getApplicationCacheService: () => ({
		namespace: (name: string) => ({ path: (...parts: string[]) => join(cache.root, name, ...parts) }),
	}),
}));
vi.mock("../config/desktop-config-store.js", () => ({
	readAppIconIdSync: () => config.current.appIconId ?? icons.id,
	updateDesktopConfig: async (update: (value: typeof config.current) => typeof config.current) => {
		config.current = update(config.current);
	},
}));

vi.mock("../logger.js", () => ({ getAppLogger: () => ({ warn: vi.fn(), info: vi.fn() }) }));

vi.mock("./windows-shortcuts.js", () => ({
	shortcutDirectories: () => [],
	stableAppIconPath: (dir: string, id: string) => `${dir}/app-icon-${id}.ico`,
	ensureStableAppIcon: vi.fn(async (input: { iconId: string; userDataDir: string; iconSourcePath: string }) => ({
		iconPath: `${input.userDataDir}/app-icon-${input.iconId}.ico`,
		iconChanged: false,
	})),
	syncWindowsShortcutIcons: vi.fn(async () => ({ changed: 0 })),
}));

async function load() {
	vi.resetModules();
	return import("./app-icon-service.js");
}

/** 在指定平台上跑一段断言，跑完把 platform 还原。 */
async function withPlatform(platform: NodeJS.Platform, run: () => Promise<void>): Promise<void> {
	const original = process.platform;
	Object.defineProperty(process, "platform", { value: platform, configurable: true });
	try {
		await run();
	} finally {
		Object.defineProperty(process, "platform", { value: original, configurable: true });
	}
}

/** createFromPath 实际尝试加载过的文件路径。 */
function requestedPaths(): string[] {
	return createFromPath.mock.calls.map(([path]) => path);
}

/** 把 Windows 盘符路径拍平成一种写法，断言时不用管分隔符。 */
function normalize(path: string | undefined): string {
	return (path ?? "").replaceAll("\\", "/");
}

/**
 * 假窗口：带 once 与 show 触发，才能观察「首次显示时重绑」。
 * 断言的监听器存起来，测完手动触发。
 */
function fakeWindow(): {
	isDestroyed: typeof isDestroyed;
	setIcon: typeof setIcon;
	setAppDetails: typeof setAppDetails;
	once: (event: string, handler: () => void) => void;
	show: () => void;
} {
	const listeners: Array<() => void> = [];
	return {
		isDestroyed,
		setIcon,
		setAppDetails,
		once: (event, handler) => {
			if (event === "show") listeners.push(handler);
		},
		show: () => {
			for (const handler of listeners) handler();
		},
	};
}

beforeEach(() => {
	windows.length = 0;
	icons.id = "coding";
	env.packaged = false;
	config.current = {};
	userDefaults.clear();
	catalog.plugins = [];
	cache.root = "";
	setIcon.mockClear();
	setAppDetails.mockClear();
	dockSetIcon.mockClear();
	createFromPath.mockClear();
	isDestroyed.mockClear();
});

describe("Windows 任务栏图标绑定", () => {
	it("套用图标时把任务栏按钮绑到同步好的稳定 .ico，而不是只改 setIcon", async () => {
		const win = fakeWindow();
		windows.push(win);
		await withPlatform("win32", async () => {
			const { applyAppIcon } = await load();
			applyAppIcon();

			// setIcon 只影响窗口自身；任务栏按钮读的是 AppUserModelID 指向的图标路径。
			expect(setIcon).toHaveBeenCalled();
			expect(setAppDetails).toHaveBeenCalledWith(
				expect.objectContaining({
					// 开发壳用独立身份：与已安装的正式版同 id 时，Windows 会把两个应用并成
					// 一个任务栏按钮，图标取系统给那个 id 记住的那张，也就永远不变。
					appId: "com.astravia.desktop.dev",
					appIconPath: "/user-data/app-icon-coding.ico",
					appIconIndex: 0,
				}),
			);
		});
	});

	it("正式包沿用安装器那个身份，才能和固定项认成同一个应用", async () => {
		const win = fakeWindow();
		windows.push(win);
		env.packaged = true;
		// 打包态的资源根是 process.resourcesPath，测试环境里没有，得先给它一个。
		const originalResources = process.resourcesPath;
		Object.defineProperty(process, "resourcesPath", { value: "/app/resources", configurable: true });
		try {
			await withPlatform("win32", async () => {
				const { applyAppIcon } = await load();
				applyAppIcon();

				expect(setAppDetails).toHaveBeenCalledWith(expect.objectContaining({ appId: "com.astravia.desktop" }));
			});
		} finally {
			Object.defineProperty(process, "resourcesPath", { value: originalResources, configurable: true });
		}
	});

	// 回归：稳定路径一直叫 app-icon.ico 时，换图标后快捷方式的 IconLocation 字符串没变，
	// 改写脚本当成已同步而跳过，Windows 继续显示缓存里的旧图标。
	it("换成另一个图标后任务栏绑定的路径也跟着换", async () => {
		const win = fakeWindow();
		windows.push(win);
		await withPlatform("win32", async () => {
			const { applyAppIcon } = await load();
			icons.id = "monogram-a";
			applyAppIcon();

			expect(setAppDetails).toHaveBeenCalledWith(
				expect.objectContaining({ appIconPath: "/user-data/app-icon-monogram-a.ico" }),
			);
		});
	});

	it("非 Windows 平台不碰任务栏 API", async () => {
		const win = fakeWindow();
		windows.push(win);
		await withPlatform("linux", async () => {
			const { applyAppIcon } = await load();
			applyAppIcon();

			expect(setIcon).toHaveBeenCalled();
			expect(setAppDetails).not.toHaveBeenCalled();
		});
	});

	it("启动阶段先把选中图标写进稳定 .ico，再交给绑定", async () => {
		await withPlatform("win32", async () => {
			const { ensureStableAppIcon, syncWindowsShortcutIcons } = await import("./windows-shortcuts.js");
			const ensure = vi.mocked(ensureStableAppIcon);
			const sync = vi.mocked(syncWindowsShortcutIcons);
			ensure.mockClear();
			sync.mockClear();
			const { prepareWindowsAppIcon } = await load();

			await prepareWindowsAppIcon();

			// `applyAppIcon()` 绑的是稳定 .ico 的路径，所以它必须先落盘。
			expect(ensure).toHaveBeenCalledWith({
				iconId: "coding",
				iconSourcePath: expect.stringContaining("coding.ico"),
				userDataDir: "/user-data",
			});
			// 重启后任务栏看到的就是用户选过的那个图标，而不是 userData 里残留的上一版。
			expect(sync).toHaveBeenCalledWith(
				expect.objectContaining({
					iconId: "coding",
					iconSourcePath: expect.stringContaining("coding.ico"),
					userDataDir: "/user-data",
				}),
			);
		});
	});

	// 回归：改写快捷方式要 spawn 一次 PowerShell（本机实测 1.5–4.7 秒），曾经直接在启动
	// 路径上 `await`，把窗口与首屏一起按住；主线程一拥挤就会撞上 15 秒超时并报同步失败。
	it("启动不等快捷方式改写跑完", async () => {
		await withPlatform("win32", async () => {
			const { syncWindowsShortcutIcons } = await import("./windows-shortcuts.js");
			const sync = vi.mocked(syncWindowsShortcutIcons);
			sync.mockClear();
			sync.mockImplementationOnce(() => new Promise(() => {}));
			const { prepareWindowsAppIcon } = await load();

			await expect(prepareWindowsAppIcon()).resolves.toBeUndefined();
			expect(sync).toHaveBeenCalledTimes(1);
		});
	});

	it("非 Windows 平台不做启动期图标落盘", async () => {
		await withPlatform("darwin", async () => {
			const { ensureStableAppIcon, syncWindowsShortcutIcons } = await import("./windows-shortcuts.js");
			const ensure = vi.mocked(ensureStableAppIcon);
			const sync = vi.mocked(syncWindowsShortcutIcons);
			ensure.mockClear();
			sync.mockClear();
			const { prepareWindowsAppIcon } = await load();

			await prepareWindowsAppIcon();

			expect(ensure).not.toHaveBeenCalled();
			expect(sync).not.toHaveBeenCalled();
		});
	});
});

describe("窗口首次显示时重绑图标", () => {
	// 回归：启动期的 applyAppIcon 跑在窗口隐藏的时候，而任务栏按钮是窗口可见后才建的，
	// 它按那一刻的绑定取图。只在启动时绑一次，按钮可能一直停在旧值上。
	it("窗口 show 后再设一次图标与任务栏身份", async () => {
		const win = fakeWindow();
		windows.push(win);
		await withPlatform("win32", async () => {
			const { applyAppIcon } = await load();
			applyAppIcon();
			setIcon.mockClear();
			setAppDetails.mockClear();

			win.show();

			expect(setIcon).toHaveBeenCalled();
			expect(setAppDetails).toHaveBeenCalledWith(
				expect.objectContaining({ appIconPath: "/user-data/app-icon-coding.ico" }),
			);
		});
	});

	it("同一个窗口反复套用只挂一次 show 监听", async () => {
		const win = fakeWindow();
		windows.push(win);
		await withPlatform("win32", async () => {
			const { applyAppIcon } = await load();
			applyAppIcon();
			applyAppIcon();
			applyAppIcon();
			setIcon.mockClear();

			win.show();

			// 三次 apply 只应剩下一个监听，否则每切一次图标就多叠一层。
			expect(setIcon).toHaveBeenCalledTimes(1);
		});
	});
});

describe("通知区域（任务栏抽屉）也跟着选中的图标", () => {
	// 回归：托盘图标一直读打包的 icon.ico，所以设置里换成红色/动物/像素之后，
	// 任务栏抽屉展开的那一排里仍是出厂水滴。
	it("Windows 取该图标的多尺寸 .ico", async () => {
		await withPlatform("win32", async () => {
			icons.id = "coding";
			const { getTrayIconPath } = await load();

			expect(normalize(getTrayIconPath())).toContain("/icons/pixel/coding.ico");
		});
	});

	it("Linux 取窗口图标那份 -round png", async () => {
		await withPlatform("linux", async () => {
			icons.id = "coding";
			const { getTrayIconPath } = await load();

			expect(normalize(getTrayIconPath())).toContain("/icons/pixel/coding-round.png");
		});
	});

	it("macOS 菜单栏保持打包图标", async () => {
		// 状态栏是单色图形语汇，跟着换成彩色应用图标反而突兀。
		await withPlatform("darwin", async () => {
			const { getTrayIconPath } = await load();

			expect(getTrayIconPath()).toBeUndefined();
		});
	});

	it("套用图标后通知跟随方（托盘），且单个跟随方出错不影响换图标", async () => {
		const win = fakeWindow();
		windows.push(win);
		await withPlatform("win32", async () => {
			const { applyAppIcon, onAppIconChanged } = await load();
			const follower = vi.fn();
			const unsubscribe = onAppIconChanged(follower);
			onAppIconChanged(() => {
				throw new Error("follower blew up");
			});

			applyAppIcon();

			expect(follower).toHaveBeenCalledTimes(1);
			expect(setIcon).toHaveBeenCalled();
			unsubscribe();
		});
	});
});

describe("插件随包的应用图标", () => {
	const ID = "winter-pack/frost";
	let root: string;
	const iconFile = () => userDefaults.get("DockTileIconFile") as string | undefined;
	const plugin = (overrides: Record<string, unknown> = {}) => ({
		id: "winter-pack",
		enabled: true,
		version: "1.0.0",
		rootPath: root,
		appIcons: [{ id: "frost", label: "Frost", path: "frost.png" }],
		...overrides,
	});

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "astravia-app-icon-"));
		cache.root = join(root, "cache");
		writeFileSync(join(root, "frost.png"), "frost");
		catalog.plugins = [plugin()];
	});

	it("选中后 Dock 换上裁好的图，退出后 Dock 插件也能按路径找到它", async () => {
		icons.id = "monogram-m";
		await withPlatform("darwin", async () => {
			env.packaged = true;
			const originalResources = process.resourcesPath;
			Object.defineProperty(process, "resourcesPath", { value: "/app/resources", configurable: true });
			try {
				const service = await load();
				service.applyAppIcon();
				await service.setAppIconId(ID);

				expect(config.current.appIconId).toBe(ID);
				expect(existsSync(iconFile() ?? "")).toBe(true);
				expect(dockSetIcon.mock.lastCall?.[0]).toMatchObject({ path: iconFile() });
				expect(userDefaults.has("DockTileIcon")).toBe(false);
			} finally {
				Object.defineProperty(process, "resourcesPath", { value: originalResources, configurable: true });
			}
		});
	});

	it("重启后不等插件列表就能直接套用", async () => {
		icons.id = "monogram-m";
		await withPlatform("darwin", async () => {
			env.packaged = true;
			const originalResources = process.resourcesPath;
			Object.defineProperty(process, "resourcesPath", { value: "/app/resources", configurable: true });
			try {
				await (await load()).setAppIconId(ID);
				const file = iconFile();
				catalog.plugins = [];
				dockSetIcon.mockClear();

				icons.id = "monogram-m";
				config.current = { appIconId: ID };
				(await load()).applyAppIcon();
				expect(dockSetIcon.mock.lastCall?.[0]).toMatchObject({ path: file });
			} finally {
				Object.defineProperty(process, "resourcesPath", { value: originalResources, configurable: true });
			}
		});
	});

	it("停用插件后回到默认图标但记住选择，重新启用就恢复", async () => {
		icons.id = "monogram-m";
		await withPlatform("darwin", async () => {
			env.packaged = true;
			const originalResources = process.resourcesPath;
			Object.defineProperty(process, "resourcesPath", { value: "/app/resources", configurable: true });
			try {
				const service = await load();
				await service.setAppIconId(ID);

				catalog.plugins = [plugin({ enabled: false })];
				expect(await service.refreshPluginAppIcon()).toBe(true);
				expect(userDefaults.size).toBe(0);
				expect(service.getAppIconId()).toBe(ID);

				catalog.plugins = [plugin()];
				expect(await service.refreshPluginAppIcon()).toBe(true);
				expect(iconFile()).toBeTruthy();
			} finally {
				Object.defineProperty(process, "resourcesPath", { value: originalResources, configurable: true });
			}
		});
	});

	it("插件没变就不重做图标，更新后才换新图；Windows 用的文件名不含路径分隔符", async () => {
		icons.id = "monogram-m";
		await withPlatform("win32", async () => {
			const service = await load();
			await service.setAppIconId(ID);
			expect(service.getAppIconFileKey()).toMatch(/^winter-pack@frost@\d+$/);
			expect(await service.refreshPluginAppIcon()).toBe(false);

			catalog.plugins = [plugin({ version: "1.1.0" })];
			expect(await service.refreshPluginAppIcon()).toBe(true);
		});
	});

	it.each(["../../etc/passwd", "winter-pack/../x", "a/b/c"])("拒绝会拼出其他路径的 id：%s", async (id) => {
		icons.id = "monogram-m";
		const service = await load();
		expect(await service.setAppIconId(id)).toBe("monogram-m");
	});
});

describe("出厂图标（monogram-m）也要给出一张真图", () => {
	// 回归：之前 default 直接返回 undefined，把「画什么」交给打包默认。结果是 macOS 的
	// Dock 用了满幅图，比旁边图标大一圈；Windows 切回默认时没有图可套，只剩 fallback。
	it("macOS 用带 Apple 网格留白的 -mac.png", async () => {
		icons.id = "monogram-m";
		await withPlatform("darwin", async () => {
			const { applyAppIcon } = await load();
			applyAppIcon();

			expect(
				requestedPaths()
					.map((path) => path.replaceAll("\\", "/"))
					.some((path) => path.endsWith("classic/monogram-m-mac.png")),
			).toBe(true);
			expect(dockSetIcon).toHaveBeenCalled();
		});
	});

	it("Windows 用分组里自带圆角的 -round.png，而不是留空等 fallback", async () => {
		const win = fakeWindow();
		windows.push(win);
		icons.id = "monogram-m";
		await withPlatform("win32", async () => {
			const { applyAppIcon } = await load();
			applyAppIcon();

			expect(
				requestedPaths()
					.map((path) => path.replaceAll("\\", "/"))
					.some((path) => path.endsWith("classic/monogram-m-round.png")),
			).toBe(true);
			expect(setIcon).toHaveBeenCalledWith(expect.objectContaining({ isEmpty: expect.any(Function) }));
		});
	});
});
