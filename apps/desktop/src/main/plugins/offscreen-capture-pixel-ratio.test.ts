/**
 * 离屏截图的 `pixelRatio`（交付图按倍率出图）。
 *
 * 渲染图工作台按 2 倍重截画框，文字才锐。离屏窗口原本只认显示器缩放，于是宿主把窗口
 * 放大、页面缩放同样倍数：CSS 视口不变，位图更密。缩放在 Chromium 里按「分区 + 主机」
 * 共享，所以每个会话键必须落在自己的分区，否则一张高倍导出会把同源的位图窗口一起放大。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

interface FakeWindow {
	partition: string | undefined;
	contentSize: [number, number];
	zoomCalls: number[];
	loads: number;
	/** 按先后加载过的地址。 */
	urls: string[];
	/** 此刻显示的地址。 */
	url: string;
	destroyed: boolean;
	/** 按发生的先后：页面提交、定缩放、加载完成。 */
	events: string[];
	onNavigate: (() => void) | null;
}

const hooks = vi.hoisted(() => ({
	created: [] as FakeWindow[],
	nativeScale: 2,
	/** 页面里的求值永不返回：渲染进程卡死的窗口。 */
	hang: false,
	/** 页面加载失败，没有提交（引擎的 dev server 正在重启）。 */
	loadFails: false,
	/** 清空页面（about:blank）失败：渲染进程不响应的窗口。 */
	blankFails: false,
	/** 清空页面「成功」了，页面却还停在原地址（它自己正在整页重载）。 */
	blankStays: false,
	/** 清空页面要等到它放行才提交。 */
	blankGate: null as Promise<void> | null,
}));

/** 与 Chromium 一致：页面缩放按「分区 + 域名」记，同分区同域名的窗口一起变。 */
function hostOf(url: string): string {
	return url.startsWith("http") ? new URL(url).host : "";
}

vi.mock("electron", () => ({
	screen: { getPrimaryDisplay: () => ({ scaleFactor: hooks.nativeScale }) },
	BrowserWindow: class {
		private readonly state: FakeWindow;
		webContents: Record<string, unknown>;
		constructor(options: { width: number; height: number; webPreferences?: { partition?: string } }) {
			this.state = {
				partition: options.webPreferences?.partition,
				contentSize: [options.width, options.height],
				zoomCalls: [],
				loads: 0,
				urls: [],
				url: "",
				destroyed: false,
				events: [],
				onNavigate: null,
			};
			hooks.created.push(this.state);
			const state = this.state;
			this.webContents = {
				loadURL: vi.fn(async () => undefined),
				executeJavaScript: vi.fn(async () => (hooks.hang ? new Promise(() => {}) : true)),
				capturePage: vi.fn(async () => ({
					// 位图物理像素 = 窗口尺寸 × 显示器缩放，与真实离屏窗口一致。
					getSize: () => ({
						width: state.contentSize[0] * hooks.nativeScale,
						height: state.contentSize[1] * hooks.nativeScale,
					}),
					toJPEG: () => Buffer.from("jpeg"),
					toPNG: () => Buffer.from("png"),
				})),
				setZoomFactor: vi.fn((factor: number) => {
					state.zoomCalls.push(factor);
					state.events.push(`zoom ${factor}`);
					for (const other of hooks.created) {
						const shared = other !== state && !other.destroyed && other.partition === state.partition;
						if (shared && hostOf(other.url) !== "" && hostOf(other.url) === hostOf(state.url)) {
							other.zoomCalls.push(factor);
						}
					}
				}),
				getURL: () => state.url,
				stopPainting: vi.fn(),
				on: vi.fn(),
				once: vi.fn((event: string, listener: () => void) => {
					if (event === "did-navigate") state.onNavigate = listener;
				}),
				removeListener: vi.fn(),
			};
		}
		loadURL(url: string): Promise<void> {
			this.state.urls.push(url);
			if (url === "about:blank") {
				if (hooks.blankFails) return Promise.reject(new Error("unresponsive"));
				// 导航是异步提交的：不等它，页面就还在原来的域名上。
				return (hooks.blankGate ?? Promise.resolve()).then(() => {
					if (!hooks.blankStays) this.state.url = url;
				});
			}
			if (hooks.loadFails) return Promise.reject(new Error("ERR_CONNECTION_REFUSED"));
			this.state.loads += 1;
			this.state.url = url;
			this.state.events.push("commit");
			this.state.onNavigate?.();
			this.state.onNavigate = null;
			this.state.events.push("loaded");
			return Promise.resolve();
		}
		getContentSize(): [number, number] {
			return this.state.contentSize;
		}
		setContentSize(width: number, height: number): void {
			this.state.contentSize = [width, height];
		}
		isDestroyed(): boolean {
			return this.state.destroyed;
		}
		destroy(): void {
			this.state.destroyed = true;
		}
	},
}));

vi.mock("../logger.js", () => ({
	getAppLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

vi.mock("./plugin-catalog.js", () => ({
	listPlugins: () => [
		{
			id: "astravia-ui-design",
			enabled: true,
			permissions: ["capture.offscreen"],
			grantedPermissions: ["capture.offscreen"],
		},
	],
}));

import {
	capturePluginOffscreen,
	destroyAllOffscreenSessions,
	releasePluginOffscreenSession,
} from "./offscreen-capture-service.js";

afterEach(() => {
	destroyAllOffscreenSessions();
	hooks.created.length = 0;
	hooks.nativeScale = 2;
	hooks.hang = false;
	hooks.loadFails = false;
	hooks.blankFails = false;
	hooks.blankStays = false;
	hooks.blankGate = null;
});

const base = { url: "http://127.0.0.1:7788/", width: 1080, height: 1440, format: "png" as const };

describe("离屏截图的 pixelRatio", () => {
	it("按 pixelRatio 放大窗口与页面缩放，返回实际倍率", async () => {
		const result = await capturePluginOffscreen("astravia-ui-design", {
			...base,
			sessionKey: "design-raster:7788:delivery",
			pixelRatio: 4,
		});
		const win = hooks.created[0];
		expect(win?.contentSize).toEqual([2160, 2880]);
		expect(win?.zoomCalls).toEqual([2]);
		expect(result.scaleFactor).toBe(4);
	});

	it("不传或不高于显示器缩放时按 1 倍出图", async () => {
		const result = await capturePluginOffscreen("astravia-ui-design", { ...base, sessionKey: "k", pixelRatio: 1 });
		expect(hooks.created[0]?.contentSize).toEqual([1080, 1440]);
		expect(hooks.created[0]?.zoomCalls).toEqual([1]);
		expect(result.scaleFactor).toBe(2);
	});

	it("1× 显示器上要 2 倍：窗口与页面各放大一倍，位图翻倍", async () => {
		hooks.nativeScale = 1;
		const result = await capturePluginOffscreen("astravia-ui-design", {
			...base,
			sessionKey: "delivery",
			pixelRatio: 2,
		});
		expect(hooks.created[0]?.contentSize).toEqual([2160, 2880]);
		expect(hooks.created[0]?.zoomCalls).toEqual([2]);
		expect(result.scaleFactor).toBe(2);
	});

	it("放大后超出视口上限时降到放得下的倍率", async () => {
		await capturePluginOffscreen("astravia-ui-design", { ...base, height: 3000, sessionKey: "k", pixelRatio: 4 });
		const win = hooks.created[0];
		expect(win?.zoomCalls[0]).toBeCloseTo(4096 / 3000);
		expect(win?.contentSize[1]).toBeLessThanOrEqual(4096);
	});

	// 换过缩放的窗口出的字会带着上一个缩放的字形（实测字宽差约 3%），所以不复用。
	// 新窗口起步用的是分区里上次记的缩放：等加载完再改，页面就先按旧缩放排过一遍。
	it("页面一提交就定好缩放，不等加载完成", async () => {
		await capturePluginOffscreen("astravia-ui-design", { ...base, sessionKey: "k", pixelRatio: 4 });
		expect(hooks.created[0]?.events).toEqual(["commit", "zoom 2", "loaded"]);
	});

	it("同一会话换倍率时换一个新窗口：落在同一分区、重新加载；旧窗口清空页面后留着，不销毁", async () => {
		const sessionKey = "design-raster:7788:delivery";
		await capturePluginOffscreen("astravia-ui-design", { ...base, sessionKey, pixelRatio: 4 });
		const result = await capturePluginOffscreen("astravia-ui-design", { ...base, sessionKey });
		expect(hooks.created).toHaveLength(2);
		const [first, second] = hooks.created;
		expect(first?.destroyed).toBe(false);
		expect(first?.urls).toEqual([base.url, "about:blank"]);
		expect(first?.zoomCalls).toEqual([2]);
		expect(second?.partition).toBe(first?.partition);
		expect(second?.loads).toBe(1);
		expect(second?.zoomCalls).toEqual([1]);
		expect(second?.contentSize).toEqual([1080, 1440]);
		expect(result.scaleFactor).toBe(2);
	});

	it("换回原来的倍率时用回留着的那个窗口：不新建、不销毁，重新加载并按它原来的缩放出图", async () => {
		const sessionKey = "design-raster:7788:delivery";
		await capturePluginOffscreen("astravia-ui-design", { ...base, sessionKey, pixelRatio: 4 });
		await capturePluginOffscreen("astravia-ui-design", { ...base, sessionKey });
		const result = await capturePluginOffscreen("astravia-ui-design", { ...base, sessionKey, pixelRatio: 4 });
		expect(hooks.created).toHaveLength(2);
		const [first, second] = hooks.created;
		expect(first?.destroyed).toBe(false);
		expect(second?.destroyed).toBe(false);
		expect(first?.urls).toEqual([base.url, "about:blank", base.url]);
		expect(first?.zoomCalls).toEqual([2, 2]);
		expect(second?.urls).toEqual([base.url, "about:blank"]);
		expect(result.scaleFactor).toBe(4);
	});

	it("留着的窗口先离开页面所在的域名，接手的窗口定缩放时不会连带改到它", async () => {
		const sessionKey = "design-raster:7788:delivery";
		await capturePluginOffscreen("astravia-ui-design", { ...base, sessionKey, pixelRatio: 4 });
		let open = (): void => {};
		hooks.blankGate = new Promise<void>((resolve) => {
			open = resolve;
		});
		const pending = capturePluginOffscreen("astravia-ui-design", { ...base, sessionKey });
		await vi.waitFor(() => expect(hooks.created[0]?.urls).toContain("about:blank"));
		await new Promise((resolve) => setTimeout(resolve, 0));
		// 旧窗口还没离开：接手的窗口这时不能已经在加载、定缩放了。
		expect(hooks.created).toHaveLength(1);
		open();
		hooks.blankGate = null;
		await pending;
		expect(hooks.created[0]?.zoomCalls).toEqual([2]);
		await capturePluginOffscreen("astravia-ui-design", { ...base, sessionKey, pixelRatio: 4 });
		expect(hooks.created[1]?.zoomCalls).toEqual([1]);
	});

	it("清空页面后它还停在原地址：不留，销毁", async () => {
		const sessionKey = "design-raster:7788:delivery";
		await capturePluginOffscreen("astravia-ui-design", { ...base, sessionKey, pixelRatio: 4 });
		hooks.blankStays = true;
		await capturePluginOffscreen("astravia-ui-design", { ...base, sessionKey });
		expect(hooks.created.map((win) => win.destroyed)).toEqual([true, false]);
	});

	it("换窗口途中会话被释放：窗口销毁，不再新建，这次截图失败", async () => {
		const sessionKey = "design-raster:7788:delivery";
		await capturePluginOffscreen("astravia-ui-design", { ...base, sessionKey, pixelRatio: 4 });
		let open = (): void => {};
		hooks.blankGate = new Promise<void>((resolve) => {
			open = resolve;
		});
		const pending = capturePluginOffscreen("astravia-ui-design", { ...base, sessionKey });
		await vi.waitFor(() => expect(hooks.created[0]?.urls).toContain("about:blank"));
		releasePluginOffscreenSession("astravia-ui-design", sessionKey);
		open();
		await expect(pending).rejects.toThrow("Capture session destroyed");
		expect(hooks.created.map((win) => win.destroyed)).toEqual([true]);
	});

	it("用回的窗口这次没加载成功：下一次换倍率照样换窗口，不拿它按别的缩放出图", async () => {
		const sessionKey = "design-raster:7788:delivery";
		await capturePluginOffscreen("astravia-ui-design", { ...base, sessionKey, pixelRatio: 4 });
		await capturePluginOffscreen("astravia-ui-design", { ...base, sessionKey });
		hooks.loadFails = true;
		await expect(
			capturePluginOffscreen("astravia-ui-design", { ...base, sessionKey, pixelRatio: 4 }),
		).rejects.toThrow("ERR_CONNECTION_REFUSED");
		hooks.loadFails = false;
		await capturePluginOffscreen("astravia-ui-design", { ...base, sessionKey });
		const [first, second] = hooks.created;
		expect(hooks.created).toHaveLength(2);
		expect(first?.zoomCalls).toEqual([2]);
		expect(second?.zoomCalls).toEqual([1, 1]);
	});

	it("请求的期限耗在清空旧窗口上：按超时失败，不再新建窗口", async () => {
		const sessionKey = "design-raster:7788:delivery";
		await capturePluginOffscreen("astravia-ui-design", { ...base, sessionKey, pixelRatio: 4 });
		hooks.blankGate = new Promise<void>(() => {});
		await expect(
			capturePluginOffscreen("astravia-ui-design", { ...base, sessionKey, timeoutMs: 100 }),
		).rejects.toThrow("timed out");
		expect(hooks.created.map((win) => win.destroyed)).toEqual([true]);
	});

	it("换到第三种倍率：留着的窗口对不上，销毁它再新建", async () => {
		const sessionKey = "design-raster:7788:delivery";
		await capturePluginOffscreen("astravia-ui-design", { ...base, sessionKey, pixelRatio: 4 });
		await capturePluginOffscreen("astravia-ui-design", { ...base, sessionKey });
		await capturePluginOffscreen("astravia-ui-design", { ...base, sessionKey, pixelRatio: 1, exactPixelRatio: true });
		expect(hooks.created).toHaveLength(3);
		expect(hooks.created.map((win) => win.destroyed)).toEqual([true, false, false]);
		expect(hooks.created[2]?.zoomCalls).toEqual([0.5]);
	});

	it("退下来的窗口清不掉页面就销毁，不留一个没响应的窗口", async () => {
		const sessionKey = "design-raster:7788:delivery";
		await capturePluginOffscreen("astravia-ui-design", { ...base, sessionKey, pixelRatio: 4 });
		hooks.blankFails = true;
		await capturePluginOffscreen("astravia-ui-design", { ...base, sessionKey });
		expect(hooks.created.map((win) => win.destroyed)).toEqual([true, false]);
	});

	it("回收会话时留着的窗口一并销毁", async () => {
		const sessionKey = "design-raster:7788:delivery";
		await capturePluginOffscreen("astravia-ui-design", { ...base, sessionKey, pixelRatio: 4 });
		await capturePluginOffscreen("astravia-ui-design", { ...base, sessionKey });
		releasePluginOffscreenSession("astravia-ui-design", sessionKey);
		expect(hooks.created.map((win) => win.destroyed)).toEqual([true, true]);
	});

	it("倍率没变就复用窗口、不重新加载；exact 取整带来的缩放零头不算变", async () => {
		const exact = { sessionKey: "design-raster:7788:0", pixelRatio: 1, exactPixelRatio: true } as const;
		await capturePluginOffscreen("astravia-ui-design", { ...base, ...exact });
		await capturePluginOffscreen("astravia-ui-design", { ...base, ...exact, width: 391, height: 844 });
		expect(hooks.created).toHaveLength(1);
		expect(hooks.created[0]?.loads).toBe(1);
		// 391 × 0.5 = 195.5 → 窗口 196px，缩放 196/391，与 0.5 只差取整的零头。
		expect(hooks.created[0]?.zoomCalls).toEqual([0.5, 196 / 391]);
	});

	it("exactPixelRatio 时低于显示器缩放也照办：窗口与页面同比缩小，CSS 视口不变", async () => {
		const result = await capturePluginOffscreen("astravia-ui-design", {
			...base,
			sessionKey: "k",
			pixelRatio: 1,
			exactPixelRatio: true,
		});
		const win = hooks.created[0];
		expect(win?.contentSize).toEqual([540, 720]);
		expect(win?.zoomCalls).toEqual([0.5]);
		expect(result.scaleFactor).toBe(1);
	});

	it("exactPixelRatio 的页面缩放最低 0.25，再低按 0.25 出图并如实报告倍率", async () => {
		const result = await capturePluginOffscreen("astravia-ui-design", {
			...base,
			sessionKey: "k",
			pixelRatio: 0.2,
			exactPixelRatio: true,
		});
		const win = hooks.created[0];
		expect(win?.contentSize).toEqual([270, 360]);
		expect(win?.zoomCalls).toEqual([0.25]);
		expect(result.scaleFactor).toBe(0.5);
	});

	it("exactPixelRatio 的窗口取整后反推缩放：CSS 宽度恰好是请求值", async () => {
		const result = await capturePluginOffscreen("astravia-ui-design", {
			...base,
			width: 390,
			height: 844,
			sessionKey: "k",
			pixelRatio: 0.52,
			exactPixelRatio: true,
		});
		const win = hooks.created[0];
		// 390 × 0.26 = 101.4 → 窗口 101px，缩放取 101/390，页面仍按 390 宽排版。
		expect(win?.contentSize).toEqual([101, 219]);
		expect(win?.zoomCalls).toEqual([101 / 390]);
		expect(result.scaleFactor).toBeCloseTo(202 / 390, 10);
	});

	it("exactPixelRatio 在下限处取整不会让缩放跌破 0.25", async () => {
		await capturePluginOffscreen("astravia-ui-design", {
			...base,
			width: 390,
			height: 844,
			sessionKey: "k",
			pixelRatio: 0.5,
			exactPixelRatio: true,
		});
		const win = hooks.created[0];
		// 390 × 0.25 = 97.5 → 98px（98/390 ≥ 0.25）；若是 97 就跌破下限、被 Chromium 抬回去。
		expect(win?.contentSize).toEqual([98, 212]);
		expect(win?.zoomCalls).toEqual([98 / 390]);
	});

	// 小数缩放下 1px 边框按设备像素取整，只有显示器自己的倍率排出的版面与在屏内容一致。
	it("显示器缩放不是整数时，exactPixelRatio 按显示器自己的倍率出图，换倍率也不换窗口", async () => {
		hooks.nativeScale = 1.5;
		for (const pixelRatio of [1, 2]) {
			const result = await capturePluginOffscreen("astravia-ui-design", {
				...base,
				sessionKey: "k",
				pixelRatio,
				exactPixelRatio: true,
			});
			expect(result.scaleFactor).toBe(1.5);
		}
		expect(hooks.created).toHaveLength(1);
		expect(hooks.created[0]?.contentSize).toEqual([1080, 1440]);
		expect(hooks.created[0]?.zoomCalls).toEqual([1]);
	});

	it("不带 exactPixelRatio（或为 false）时低倍率仍按显示器缩放出图", async () => {
		for (const exactPixelRatio of [undefined, false]) {
			const sessionKey = `k-${String(exactPixelRatio)}`;
			const result = await capturePluginOffscreen("astravia-ui-design", {
				...base,
				sessionKey,
				pixelRatio: 0.5,
				exactPixelRatio,
			});
			expect(result.scaleFactor).toBe(2);
		}
		expect(hooks.created).toHaveLength(2);
		for (const win of hooks.created) {
			expect(win.contentSize).toEqual([1080, 1440]);
			expect(win.zoomCalls).toEqual([1]);
		}
	});

	it("窗口崩溃后同一个键换了新会话：旧会话迟到的超时不会把新会话的登记带走", async () => {
		const sessionKey = "design-raster:7788:0";
		hooks.hang = true;
		// 崩溃的渲染进程不会让在飞的求值失败，这次请求只能等到超时。
		const stuck = capturePluginOffscreen("astravia-ui-design", {
			...base,
			sessionKey,
			prepareScript: "void 0",
			timeoutMs: 150,
		});
		void stuck.catch(() => undefined);
		await vi.waitFor(() => expect(hooks.created[0]?.events).toContain("loaded"));
		// 让它走到页面求值并卡在那里，再让窗口没掉。
		await new Promise((resolve) => setTimeout(resolve, 0));
		const [crashed] = hooks.created;
		if (crashed) crashed.destroyed = true;
		hooks.hang = false;
		await capturePluginOffscreen("astravia-ui-design", { ...base, sessionKey });
		expect(hooks.created).toHaveLength(2);
		await expect(stuck).rejects.toThrow("timed out");
		// 新会话还登记着：释放它，窗口才收得回来。
		releasePluginOffscreenSession("astravia-ui-design", sessionKey);
		expect(hooks.created[1]?.destroyed).toBe(true);
	});

	it("不同会话键落在不同的内存分区，缩放互不串扰", async () => {
		await capturePluginOffscreen("astravia-ui-design", { ...base, sessionKey: "design-raster:7788:0" });
		await capturePluginOffscreen("astravia-ui-design", {
			...base,
			sessionKey: "design-raster:7788:delivery",
			pixelRatio: 4,
		});
		const [raster, delivery] = hooks.created;
		expect(raster?.partition).toBeTruthy();
		expect(delivery?.partition).toBeTruthy();
		expect(raster?.partition).not.toBe(delivery?.partition);
		// 不落盘：缩放与缓存都只在本次运行内有效。
		expect(raster?.partition?.startsWith("persist:")).toBe(false);
		expect(delivery?.partition?.startsWith("persist:")).toBe(false);
	});
});
