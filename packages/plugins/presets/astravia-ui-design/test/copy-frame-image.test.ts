/**
 * 画布右键的两种复制：「复制为图片」只要标准尺寸这一屏，「复制完整长图」连视口外的
 * 滚动内容一起要。两种都一样：宿主有离屏截图时必须走离屏窗口，不能退回画布 iframe 里的 html-to-image——后者重排时按
 * 舍入过的盒宽断行，「发送到对话」这类图标 + 文字的按钮会把最后一个字挤到下一行。
 *
 * 外部边界只有宿主（离屏截图、剪贴板）与图片解码，都用假的代替。
 */
import type { PluginContext } from "@astravia-org/plugin-sdk";
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/mockup/load-image", () => ({
	loadImage: async () => ({ naturalWidth: 2160, naturalHeight: 2880 }),
}));

import { copyFrameImage } from "../src/materials/copy-frame-image";
import { setPluginCtx } from "../src/plugin-context";

const OFFSCREEN_PNG = "data:image/png;base64,b2Zmc2NyZWVu";
const frame = { id: "index", width: 1080, height: 1440 };

/**
 * 假宿主：剪贴板记着当前内容，离屏窗口记着渲染过哪些页面。`contentHeight` 是页面内容
 * 的真实高度，窗口装不下时探针报告还藏着多少；图里写着窗口高度，好认出复制的是哪一张。
 */
function fakeHost(contentHeight?: number) {
	const clipboard = { image: null as string | null, writes: 0 };
	const offscreenRenders: Record<string, unknown>[] = [];
	return {
		clipboard,
		offscreenRenders,
		ui: {
			copyImage: async (dataUrl: string) => {
				clipboard.image = dataUrl;
				clipboard.writes += 1;
			},
		},
		capture: {
			offscreen: async (options: Record<string, unknown>) => {
				offscreenRenders.push(options);
				if (contentHeight !== undefined) {
					const height = options.height as number;
					return {
						dataUrl: `data:image/png;height=${height}`,
						scaleFactor: 2,
						probe: options.probeScript
							? {
									viewportWidth: options.width,
									viewportHeight: height,
									kind: "document",
									hidden: Math.max(0, contentHeight - height),
									top: 0,
									bottom: height,
								}
							: undefined,
					};
				}
				return { dataUrl: OFFSCREEN_PNG, scaleFactor: 2 };
			},
		},
	};
}

/** 假画布 iframe：记着用 html-to-image 截过哪些帧。 */
function fakeCanvas() {
	const shots: string[] = [];
	return {
		shots,
		captureInCanvas: async (frameId: string) => {
			shots.push(frameId);
			return "data:image/png;base64,aW4tY2FudmFz";
		},
	};
}

describe("copyFrameImage", () => {
	it("copies the offscreen render, not the in-canvas html-to-image shot", async () => {
		const host = fakeHost();
		const canvas = fakeCanvas();
		setPluginCtx({ capture: host.capture, ui: host.ui } as unknown as PluginContext);

		await copyFrameImage({ port: 4321, frame, captureInCanvas: canvas.captureInCanvas, pixelRatio: 2 }, "viewport");

		expect(canvas.shots).toEqual([]);
		// 带上倍率：1 倍屏上复制出来的图也不糊。
		expect(host.offscreenRenders).toHaveLength(1);
		expect(host.offscreenRenders[0]).toMatchObject({
			url: "http://127.0.0.1:4321/?astravia-design-offscreen=1",
			width: 1080,
			height: 1440,
			format: "png",
			pixelRatio: 2,
		});
		expect(host.clipboard).toEqual({ image: OFFSCREEN_PNG, writes: 1 });
	});

	it("falls back to the in-canvas shot only when the host has no offscreen capture", async () => {
		const host = fakeHost();
		const canvas = fakeCanvas();
		setPluginCtx({ ui: host.ui } as unknown as PluginContext);

		await copyFrameImage({ port: 4321, frame, captureInCanvas: canvas.captureInCanvas }, "viewport");

		expect(canvas.shots).toEqual(["index"]);
		expect(host.clipboard.image).toBe("data:image/png;base64,aW4tY2FudmFz");
	});

	it("copies only the first screen of a scrolling frame, or the whole page when asked", async () => {
		const host = fakeHost(3000);
		const target = { port: 4321, frame, captureInCanvas: fakeCanvas().captureInCanvas, pixelRatio: 2 };
		setPluginCtx({ capture: host.capture, ui: host.ui } as unknown as PluginContext);

		await copyFrameImage(target, "viewport");
		expect(host.clipboard.image).toBe("data:image/png;height=1440");

		await copyFrameImage(target, "full");
		expect(host.clipboard.image).toBe("data:image/png;height=3000");
	});

	it.each(["viewport", "full"] as const)("reports a build error instead of waiting for a %s shot", async (range) => {
		const host = fakeHost();
		setPluginCtx({ capture: host.capture, ui: host.ui } as unknown as PluginContext);

		const copying = copyFrameImage(
			{ port: 4321, frame, captureInCanvas: fakeCanvas().captureInCanvas, frameError: () => "Unexpected token" },
			range,
		);

		await expect(copying).rejects.toThrow("Unexpected token");
		expect(host.offscreenRenders).toEqual([]);
		expect(host.clipboard.writes).toBe(0);
	});
});
