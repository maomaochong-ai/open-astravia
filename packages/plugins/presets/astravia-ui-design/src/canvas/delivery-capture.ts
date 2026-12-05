/**
 * 交付图的单帧截图：渲染图工作台、astravia_design_notes 的标注图，以及旧宿主上
 * astravia_design_screenshot / 导出的退路，都从这里拿一张 frame 尺寸的 png。
 *
 * 宿主有离屏截图就一律走离屏窗口。画布 iframe 里的 html-to-image 有两个问题：
 * - 它克隆 DOM 重新排版，盒宽按两位小数内联，图标 + 文字的按钮会把最后一个字挤到
 *   下一行，与画布上看到的不一样；
 * - 它依赖画布 iframe 的 rAF 与定时器，应用退到后台就被节流，导出要一直把 Astravia
 *   放在前台等着。离屏窗口关了节流，切到别的应用照样出图。
 *
 * 只有宿主没有离屏能力（旧版本）时才退回画布内截图。
 */
import { captureFrameOffscreen, offscreenRasterSupported } from "./offscreen-raster";

export interface DeliveryShotRequest {
	/** 引擎 dev server 端口。 */
	port: number;
	frame: { id: string; width: number; height: number };
	/** 期望的设备像素比；宿主按显示器缩放兜底，见 SDK 的 `pixelRatio`。 */
	pixelRatio: number;
	signal?: AbortSignal;
}

export interface DeliveryShotDeps {
	/** 宿主没有离屏截图时的退路：画布 iframe 里截一张 png dataUrl。 */
	captureInCanvas(): Promise<string>;
	/** 默认走真实宿主；测试注入假的。 */
	offscreen?: typeof captureFrameOffscreen;
	supported?: () => boolean;
}

export async function captureDeliveryShot(request: DeliveryShotRequest, deps: DeliveryShotDeps): Promise<string> {
	if (request.signal?.aborted) throw request.signal.reason ?? new Error("capture aborted");
	const supported = deps.supported ?? offscreenRasterSupported;
	if (!supported()) return deps.captureInCanvas();
	const offscreen = deps.offscreen ?? captureFrameOffscreen;
	const { dataUrl } = await offscreen({
		port: request.port,
		frameId: request.frame.id,
		width: request.frame.width,
		height: request.frame.height,
		format: "png",
		quality: 1,
		pixelRatio: request.pixelRatio,
	});
	return dataUrl;
}
