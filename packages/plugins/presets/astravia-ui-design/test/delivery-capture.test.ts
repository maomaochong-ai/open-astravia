/**
 * 交付图（渲染图工作台、标注图、旧宿主的截图工具退路）的单帧截图要走离屏窗口：
 * 画布 iframe 里的 html-to-image 会把「发送到对话」这类图标 + 文字按钮的最后一个字
 * 挤到下一行，而且应用退到后台时 iframe 被节流，导出得一直把 Astravia 放在前台。
 *
 * 真实外部边界只有宿主的离屏截图，用假的代替；captureFrameOffscreen 本身是真的，
 * 断言落在它交给宿主的参数上。
 */
import type { PluginOffscreenCaptureOptions } from "@astravia-org/plugin-sdk";
import { describe, expect, it } from "vitest";
import { captureDeliveryShot } from "../src/canvas/delivery-capture";
import { captureFrameOffscreen } from "../src/canvas/offscreen-raster";

const frame = { id: "index", width: 1080, height: 1440 };

function fakeHost() {
	const calls: PluginOffscreenCaptureOptions[] = [];
	const offscreen: typeof captureFrameOffscreen = (request) =>
		captureFrameOffscreen(request, {
			capture: async (options) => {
				calls.push(options);
				return { dataUrl: "data:image/png;base64,b2Zm", scaleFactor: 4 };
			},
			loadImage: async () => {
				throw new Error("single shot must not decode");
			},
		});
	return { calls, offscreen };
}

/** 假画布 iframe：记着用 html-to-image 截过几次。 */
function fakeCanvas() {
	const canvas = {
		shots: 0,
		captureInCanvas: async () => {
			canvas.shots += 1;
			return "data:image/png;base64,aW4=";
		},
	};
	return canvas;
}

describe("captureDeliveryShot", () => {
	it("宿主有离屏能力时按请求的倍率出 png，不碰画布 iframe", async () => {
		const host = fakeHost();
		const canvas = fakeCanvas();

		const dataUrl = await captureDeliveryShot(
			{ port: 4321, frame, pixelRatio: 4 },
			{ captureInCanvas: canvas.captureInCanvas, offscreen: host.offscreen, supported: () => true },
		);

		expect(dataUrl).toBe("data:image/png;base64,b2Zm");
		expect(canvas.shots).toBe(0);
		expect(host.calls).toHaveLength(1);
		expect(host.calls[0]).toMatchObject({
			url: "http://127.0.0.1:4321/?astravia-design-offscreen=1",
			width: 1080,
			height: 1440,
			format: "png",
			pixelRatio: 4,
			// 交付物独占的会话，不和位图队列的槽位抢窗口。
			sessionKey: "design-raster:4321:delivery",
		});
	});

	it("旧宿主没有离屏能力时退回画布内截图", async () => {
		const host = fakeHost();
		const canvas = fakeCanvas();

		const dataUrl = await captureDeliveryShot(
			{ port: 4321, frame, pixelRatio: 2 },
			{ captureInCanvas: canvas.captureInCanvas, offscreen: host.offscreen, supported: () => false },
		);

		expect(dataUrl).toBe("data:image/png;base64,aW4=");
		expect(canvas.shots).toBe(1);
		expect(host.calls).toHaveLength(0);
	});

	it("调用方已放弃（工作台关了）就不再截", async () => {
		const host = fakeHost();
		const canvas = fakeCanvas();
		const controller = new AbortController();
		controller.abort(new Error("closed"));

		await expect(
			captureDeliveryShot(
				{ port: 4321, frame, pixelRatio: 2, signal: controller.signal },
				{ captureInCanvas: canvas.captureInCanvas, offscreen: host.offscreen, supported: () => true },
			),
		).rejects.toThrow("closed");
		expect(host.calls).toHaveLength(0);
		expect(canvas.shots).toBe(0);
	});
});
