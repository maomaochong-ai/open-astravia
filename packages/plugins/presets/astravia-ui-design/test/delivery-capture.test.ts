/**
 * 交付图（渲染图工作台、标注图、旧宿主的截图工具退路）的单帧截图要走离屏窗口：
 * 画布 iframe 里的 html-to-image 会把「发送到对话」这类图标 + 文字按钮的最后一个字
 * 挤到下一行，而且应用退到后台时 iframe 被节流，导出得一直把 Astravia 放在前台。
 *
 * 真实外部边界只有宿主的离屏截图，用假的代替；captureFrameOffscreen 本身是真的，
 * 断言落在它交给宿主的参数上。
 */
import type { PluginContext, PluginOffscreenCaptureOptions } from "@astravia-org/plugin-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { captureDeliveryShot } from "../src/canvas/delivery-capture";
import { setPluginCtx } from "../src/plugin-context";

const frame = { id: "index", width: 1080, height: 1440 };

/** 装一个只提供离屏截图的宿主，并把每次请求记下来。 */
function installHost(): PluginOffscreenCaptureOptions[] {
	const calls: PluginOffscreenCaptureOptions[] = [];
	setPluginCtx({
		capture: {
			offscreen: async (options: PluginOffscreenCaptureOptions) => {
				calls.push(options);
				return { dataUrl: "data:image/png;base64,b2Zm", scaleFactor: 4 };
			},
			releaseOffscreen: async () => undefined,
		},
	} as unknown as PluginContext);
	return calls;
}

describe("captureDeliveryShot", () => {
	beforeEach(() => {
		vi.spyOn(console, "warn").mockImplementation(() => undefined);
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("宿主有离屏能力时按请求的倍率出 png，不碰画布 iframe", async () => {
		const calls = installHost();
		const captureInCanvas = vi.fn(async () => "data:image/png;base64,aW4=");

		const dataUrl = await captureDeliveryShot(
			{ port: 4321, frame, pixelRatio: 4 },
			{ captureInCanvas, supported: () => true },
		);

		expect(dataUrl).toBe("data:image/png;base64,b2Zm");
		expect(captureInCanvas).not.toHaveBeenCalled();
		expect(calls).toHaveLength(1);
		expect(calls[0]).toMatchObject({
			url: "http://127.0.0.1:4321/",
			width: 1080,
			height: 1440,
			format: "png",
			pixelRatio: 4,
			// 交付物独占的会话，不和位图队列的槽位抢窗口。
			sessionKey: "design-raster:4321:delivery",
		});
	});

	it("旧宿主没有离屏能力时退回画布内截图", async () => {
		const calls = installHost();
		const captureInCanvas = vi.fn(async () => "data:image/png;base64,aW4=");

		const dataUrl = await captureDeliveryShot(
			{ port: 4321, frame, pixelRatio: 2 },
			{ captureInCanvas, supported: () => false },
		);

		expect(dataUrl).toBe("data:image/png;base64,aW4=");
		expect(calls).toHaveLength(0);
	});

	it("调用方已放弃（工作台关了）就不再截", async () => {
		const calls = installHost();
		const controller = new AbortController();
		controller.abort(new Error("closed"));

		await expect(
			captureDeliveryShot(
				{ port: 4321, frame, pixelRatio: 2, signal: controller.signal },
				{ captureInCanvas: vi.fn(), supported: () => true },
			),
		).rejects.toThrow("closed");
		expect(calls).toHaveLength(0);
	});
});
