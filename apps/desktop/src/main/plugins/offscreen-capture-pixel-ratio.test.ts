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
}

const hooks = vi.hoisted(() => ({
	created: [] as FakeWindow[],
	nativeScale: 2,
}));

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
			};
			hooks.created.push(this.state);
			const state = this.state;
			this.webContents = {
				loadURL: vi.fn(async () => undefined),
				executeJavaScript: vi.fn(async () => true),
				capturePage: vi.fn(async () => ({
					// 位图物理像素 = 窗口尺寸 × 显示器缩放，与真实离屏窗口一致。
					getSize: () => ({
						width: state.contentSize[0] * hooks.nativeScale,
						height: state.contentSize[1] * hooks.nativeScale,
					}),
					toJPEG: () => Buffer.from("jpeg"),
					toPNG: () => Buffer.from("png"),
				})),
				setZoomFactor: vi.fn((factor: number) => state.zoomCalls.push(factor)),
				stopPainting: vi.fn(),
				on: vi.fn(),
			};
		}
		loadURL(): Promise<void> {
			return Promise.resolve();
		}
		getContentSize(): [number, number] {
			return this.state.contentSize;
		}
		setContentSize(width: number, height: number): void {
			this.state.contentSize = [width, height];
		}
		isDestroyed(): boolean {
			return false;
		}
		destroy(): void {}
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

import { capturePluginOffscreen, destroyAllOffscreenSessions } from "./offscreen-capture-service.js";

afterEach(() => {
	destroyAllOffscreenSessions();
	hooks.created.length = 0;
	hooks.nativeScale = 2;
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

	it("复用窗口时倍率随请求变化，回到默认要显式还原为 1", async () => {
		const sessionKey = "design-raster:7788:delivery";
		await capturePluginOffscreen("astravia-ui-design", { ...base, sessionKey, pixelRatio: 4 });
		await capturePluginOffscreen("astravia-ui-design", { ...base, sessionKey });
		expect(hooks.created).toHaveLength(1);
		expect(hooks.created[0]?.zoomCalls).toEqual([2, 1]);
		expect(hooks.created[0]?.contentSize).toEqual([1080, 1440]);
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
