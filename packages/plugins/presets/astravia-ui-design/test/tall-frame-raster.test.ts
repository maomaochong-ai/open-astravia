/**
 * 比宿主离屏窗口上限还高的 frame（长落地页）的交付截图。
 *
 * 宿主会把超限的视口静默夹到上限，截回来的图就比 frame 矮；画布上的位图是
 * object-cover 铺满 frame 的，矮图会被等比放大、左右裁掉——「冻结图像被裁剪」。
 * 这里用一个记录请求的假宿主（2 倍屏）代替离屏窗口、用沙箱跑真实的拼接 Worker，验证
 * 超高 frame 走分块拼接、拼出的图正好是 frame 的尺寸、拼接不碰页面主线程，以及截图倍率
 * 只要拼出的图用得上的那么多。
 */
import type { PluginOffscreenCaptureOptions, PluginOffscreenCaptureResult } from "@astravia-org/plugin-sdk";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
	captureFrameOffscreen,
	OFFSCREEN_MAX_VIEWPORT_PX,
	type OffscreenRasterDeps,
} from "../src/canvas/offscreen-raster";
import { installStitchWorker, type StitchProbe } from "./stitch-worker-fakes";

const DISPLAY_SCALE = 2;

let requests: PluginOffscreenCaptureOptions[];
let stitch: StitchProbe;

function translateOf(prepare: string | undefined): number | null {
	const match = /translate\(0px,(-?\d+)px\)/.exec(prepare ?? "");
	// 平移是负的（往上移）；0 写成 -0 也当 0。
	return match ? -Number(match[1]) || 0 : null;
}

/** 新宿主：exactPixelRatio 时照原样出图，否则不低于显示器缩放。 */
function hostAt(honoursExact: boolean): OffscreenRasterDeps {
	return {
		capture: async (options): Promise<PluginOffscreenCaptureResult> => {
			requests.push(options);
			const wanted = options.pixelRatio ?? DISPLAY_SCALE;
			const scaleFactor = honoursExact && options.exactPixelRatio ? wanted : Math.max(DISPLAY_SCALE, wanted);
			return { dataUrl: `shot@${translateOf(options.prepareScript) ?? 0}`, scaleFactor };
		},
	};
}

beforeEach(() => {
	requests = [];
	stitch = installStitchWorker();
	// 拼接全在 Worker 里：主线程一拿画布上下文就抛，截图跟着失败。
	vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => {
		throw new Error("pixel work on the main thread");
	});
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

it("captures a frame within the host limit in a single shot", async () => {
	const result = await captureFrameOffscreen({ port: 5173, frameId: "home", width: 1440, height: 900, quality: 0.9 }, hostAt(true));
	expect(requests).toHaveLength(1);
	expect(requests[0]?.height).toBe(900);
	expect(result.dataUrl).toBe("shot@0");
	expect(stitch.workers).toBe(0);
});

it("stitches a frame taller than the host limit into one image of exactly the frame size, off the main thread", async () => {
	// 1440×6200 的落地页：视口钉在 4096，第二块平移到 2104（与第一块重叠 1992 行）。
	const result = await captureFrameOffscreen(
		{ port: 5173, frameId: "home", width: 1440, height: 6200, quality: 0.9, pixelRatio: 2 },
		hostAt(true),
	);
	expect(requests.every((request) => request.height === OFFSCREEN_MAX_VIEWPORT_PX)).toBe(true);
	// 每一块平移根元素而不是滚动：sticky 与 fixed 元素只出现在它们在 frame 里的位置。
	expect(requests.map((request) => translateOf(request.prepareScript))).toEqual([0, 2104]);
	expect(requests.some((request) => request.prepareScript?.includes("__astraviaDesignScrollAt"))).toBe(false);
	expect(new Set(requests.map((request) => request.sessionKey)).size).toBe(1);
	// 拼出的图 2 倍也放得下：按要的倍率截，不降。
	expect(requests.every((request) => request.pixelRatio === 2 && request.exactPixelRatio !== true)).toBe(true);
	// 最后一块出图后撤掉块的摆法，交付会话的下一张截图不会接手一个平移过的根元素。
	expect(requests.at(-1)?.probeScript).toContain("astravia-design-raster-tile");
	expect(stitch.decoded.map((entry) => [entry.source, entry.crop, entry.resize])).toEqual([
		["shot@0", [0, 0, 2880, 8192], null],
		["shot@2104", [0, 1992 * 2, 2880, 2104 * 2], null],
	]);
	expect(stitch.canvases).toEqual([
		{ width: 2880, height: 12_400, drawnAt: [0, 8192], encoded: { type: "image/jpeg", quality: 0.9 } },
	]);
	expect(result.dataUrl).toMatch(/^data:image\/jpeg;base64,/);
	expect(stitch.live).toBe(0);
});

it("captures a frame whose stitched image must shrink at ratio 1 instead of the display scale", async () => {
	// 38,800px 的长卷：拼出的图长边上限 16384，出图倍率只有 0.42——按 2 倍截的像素四分之三用不上。
	await captureFrameOffscreen(
		{ port: 5173, frameId: "catalog", width: 1440, height: 38_800, quality: 0.9, format: "png", pixelRatio: 2 },
		hostAt(true),
	);
	expect(requests).toHaveLength(10);
	expect(requests.every((request) => request.pixelRatio === 1 && request.exactPixelRatio === true)).toBe(true);
	expect(stitch.canvases.map((canvas) => [canvas.width, canvas.height, canvas.encoded?.type])).toEqual([
		[Math.round(1440 * (16_384 / 38_800)), 16_384, "image/png"],
	]);
	// 每一块在解码时就缩到要画的尺寸，块与块首尾相接。
	expect(stitch.decoded[0]?.crop).toEqual([0, 0, 1440, 4096]);
	const drawn = stitch.canvases[0]?.drawnAt ?? [];
	expect(drawn[0]).toBe(0);
	expect(stitch.decoded.every((entry, index) => entry.resize?.[0] === 608 && (drawn[index + 1] ?? 16_384) - (drawn[index] ?? 0) === entry.resize?.[1])).toBe(true);
});

it("keeps the display ratio when the stitched image shrinks to a ratio between 1 and the display scale", async () => {
	// 10,000px 的长页：出图倍率 1.64。按 1.64 倍截的话 1px 边框是 1 个设备像素 = 0.61 CSS px，
	// 版面与在屏的 2 倍对不上；照常按 2 倍截，缩小交给拼接。
	await captureFrameOffscreen(
		{ port: 5173, frameId: "pricing", width: 1440, height: 10_000, quality: 0.9, pixelRatio: 2 },
		hostAt(true),
	);
	expect(requests.every((request) => request.pixelRatio === 2 && request.exactPixelRatio !== true)).toBe(true);
	expect(stitch.decoded[0]?.crop).toEqual([0, 0, 2880, 8192]);
	expect(stitch.canvases.map((canvas) => [canvas.width, canvas.height])).toEqual([
		[Math.round(1440 * (16_384 / 10_000)), 16_384],
	]);
});

it("produces the same image size from an old host that ignores the exact ratio", async () => {
	await captureFrameOffscreen(
		{ port: 5173, frameId: "catalog", width: 1440, height: 38_800, quality: 0.9, pixelRatio: 2 },
		hostAt(false),
	);
	expect(stitch.decoded[0]?.crop).toEqual([0, 0, 2880, 8192]);
	expect(stitch.canvases.map((canvas) => [canvas.width, canvas.height])).toEqual([[608, 16_384]]);
});

it("estimates the display scale when the caller leaves the ratio to the host", async () => {
	vi.stubGlobal("devicePixelRatio", 2);
	await captureFrameOffscreen({ port: 5173, frameId: "catalog", width: 1440, height: 38_800, quality: 0.9 }, hostAt(true));
	expect(requests.every((request) => request.pixelRatio === 1 && request.exactPixelRatio === true)).toBe(true);
	requests = [];
	// 不用降倍率的超高 frame 照旧不传倍率，由宿主按显示器出图。
	await captureFrameOffscreen({ port: 5173, frameId: "home", width: 1440, height: 6200, quality: 0.9 }, hostAt(true));
	expect(requests.every((request) => request.pixelRatio === undefined && request.exactPixelRatio === undefined)).toBe(true);
});

it("runs the delivery probe on the first tile only when asked", async () => {
	await captureFrameOffscreen(
		{ port: 5173, frameId: "home", width: 1440, height: 6200, quality: 0.9, probeLayout: true },
		hostAt(true),
	);
	expect(requests[0]?.probeScript).toBeTruthy();
	expect(requests[0]?.probeScript).not.toContain("astravia-design-raster-tile");
});

it("fails the screenshot when a tile fails, without leaving a stitch worker behind", async () => {
	const host = hostAt(true);
	const flaky: OffscreenRasterDeps = {
		capture: async (options) => {
			if (requests.length === 1) throw new Error("Capture timed out before readyExpression");
			return host.capture(options);
		},
	};
	await expect(
		captureFrameOffscreen({ port: 5173, frameId: "home", width: 1440, height: 6200, quality: 0.9 }, flaky),
	).rejects.toThrow("Capture timed out");
	expect(stitch.workers).toBe(1);
	expect(stitch.live).toBe(0);
});
