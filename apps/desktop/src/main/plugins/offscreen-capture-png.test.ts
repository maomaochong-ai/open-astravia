import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as CaptureService from "./offscreen-capture-service.js";
import { encodeOpaqueBgraToPng } from "./png-encode.js";
import type { PngEncodeRequest } from "./png-encode-worker-client.js";

const WIDTH = 4;
const HEIGHT = 3;

const hooks = vi.hoisted(() => ({
	/** 编码线程的行为：正常编码、起不来、收到请求后崩溃。 */
	worker: "ok" as "ok" | "spawn-fails" | "crash",
	/** 这个平台上 toBitmap 的通道顺序。 */
	bitmapOrder: "bgra" as "bgra" | "rgba",
	spawned: 0,
	/** UI 线程上同步编码（toPNG）的次数。 */
	syncEncodes: 0,
	warnings: [] as string[],
}));

vi.mock("node:worker_threads", () => ({
	// 真实边界是线程：这里在本线程里跑同一个纯编码函数，只模拟消息往返与崩溃。
	Worker: class extends EventEmitter {
		constructor() {
			super();
			if (hooks.worker === "spawn-fails") throw new Error("worker file missing");
			hooks.spawned++;
		}
		postMessage(request: PngEncodeRequest): void {
			setImmediate(() => {
				if (hooks.worker === "crash") {
					this.emit("error", new Error("worker crashed"));
					this.emit("exit", 1);
					return;
				}
				const png = encodeOpaqueBgraToPng(new Uint8Array(request.pixels), request.width, request.height);
				this.emit("message", { id: request.id, base64: png.toString("base64") });
			});
		}
		unref(): void {}
		async terminate(): Promise<number> {
			return 0;
		}
	},
}));

vi.mock("electron", () => ({
	screen: { getPrimaryDisplay: () => ({ scaleFactor: 1 }) },
	// 把 PNG 解回位图：BGRA 平台上一颗纯红像素是 [0, 0, 255, 255]，RGBA 平台是 [255, 0, 0, 255]。
	nativeImage: {
		createFromBuffer: () => ({
			toBitmap: () => (hooks.bitmapOrder === "bgra" ? Uint8Array.of(0, 0, 255, 255) : Uint8Array.of(255, 0, 0, 255)),
		}),
	},
	BrowserWindow: class {
		webContents = {
			loadURL: vi.fn(async () => undefined),
			executeJavaScript: vi.fn(async () => true),
			capturePage: vi.fn(async () => ({
				getSize: () => ({ width: WIDTH, height: HEIGHT }),
				toBitmap: bgra,
				toPNG: () => {
					hooks.syncEncodes++;
					return Buffer.from("sync-png");
				},
				toJPEG: () => Buffer.from("jpeg"),
			})),
			setZoomFactor: vi.fn(),
			stopPainting: vi.fn(),
			on: vi.fn(),
			once: vi.fn(),
			removeListener: vi.fn(),
		};
		loadURL = vi.fn(async () => undefined);
		getContentSize(): [number, number] {
			return [WIDTH, HEIGHT];
		}
		setContentSize(): void {}
		isDestroyed(): boolean {
			return false;
		}
		destroy(): void {}
	},
}));

vi.mock("../logger.js", () => ({
	getAppLogger: () => ({
		debug: vi.fn(),
		info: vi.fn(),
		warn: (message: string) => hooks.warnings.push(message),
		error: vi.fn(),
	}),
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

/** toBitmap 的 BGRA 字节：每次返回新拷贝，与 Electron 一致（转移后原数组会被摘除）。 */
function bgra(): Buffer {
	const pixels = Buffer.alloc(WIDTH * HEIGHT * 4);
	for (let i = 0; i < pixels.length; i++) pixels[i] = i % 4 === 3 ? 255 : (i * 37) & 0xff;
	return pixels;
}

let service: typeof CaptureService;

beforeEach(async () => {
	// 每个用例一份新的模块状态：编码线程与「只记一次」的日志标记都是模块级的。
	vi.resetModules();
	hooks.worker = "ok";
	hooks.bitmapOrder = "bgra";
	hooks.spawned = 0;
	hooks.syncEncodes = 0;
	hooks.warnings.length = 0;
	service = await import("./offscreen-capture-service.js");
});

afterEach(() => service.destroyAllOffscreenSessions());

function capturePng(sessionKey?: string) {
	return service.capturePluginOffscreen("astravia-ui-design", {
		url: "http://127.0.0.1:7788/",
		width: WIDTH,
		height: HEIGHT,
		format: "png",
		...(sessionKey ? { sessionKey } : {}),
	});
}

describe("离屏截图的 PNG 在编码线程里生成", () => {
	it("连续截两张 PNG：UI 线程只取位图，像素由同一个编码线程编码", async () => {
		const expected = `data:image/png;base64,${encodeOpaqueBgraToPng(bgra(), WIDTH, HEIGHT).toString("base64")}`;

		const first = await capturePng("design-raster:7788:0");
		const second = await capturePng();

		expect(first.dataUrl).toBe(expected);
		expect(second.dataUrl).toBe(expected);
		expect(hooks.syncEncodes).toBe(0);
		expect(hooks.spawned).toBe(1);
	});

	it("编码线程起不来时退回同步编码，日志只记一次", async () => {
		hooks.worker = "spawn-fails";

		const first = await capturePng();
		const second = await capturePng();

		expect(first.dataUrl).toBe(`data:image/png;base64,${Buffer.from("sync-png").toString("base64")}`);
		expect(second.dataUrl).toBe(first.dataUrl);
		expect(hooks.warnings).toEqual(["offscreen capture png worker failed, encoding on UI thread"]);
	});

	it("平台位图不是 BGRA 时不走编码线程，退回同步编码", async () => {
		hooks.bitmapOrder = "rgba";
		await capturePng();
		expect(hooks.spawned).toBe(0);
		expect(hooks.syncEncodes).toBe(1);
		expect(hooks.warnings).toEqual(["offscreen capture png worker failed, encoding on UI thread"]);
	});

	it("编码线程中途崩溃时这一张退回同步编码，不会挂住", async () => {
		hooks.worker = "crash";

		const result = await capturePng();

		expect(result.dataUrl).toBe(`data:image/png;base64,${Buffer.from("sync-png").toString("base64")}`);
		expect(hooks.syncEncodes).toBe(1);
	});
});
