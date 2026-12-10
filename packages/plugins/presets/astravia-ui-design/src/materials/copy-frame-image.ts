/**
 * 画布右键的两种复制，放进系统剪贴板：
 * - `viewport`：标准尺寸这一屏（页面顶部），收起的 frame 在画布上就是这个样子；
 * - `full`：连视口外的滚动内容，与下载素材、agent 的 astravia_design_export 同一张图。
 *
 * 曾经直接用画布 iframe 里的 html-to-image：它把每个盒子的宽度按两位小数内联，
 * 「宽度由自身文字决定」的盒子一舍入就少零点几像素，中文能逐字断行，最后一个字
 * 就被挤到下一行（图标 + 文字的按钮躲过了 bridge 里 pinSingleLineText 的单行判定）。
 * 离屏窗口是真实渲染，位图形态与导出都走它，复制没理由单独出一张不一样的图。
 */
import { captureDeliveryShot } from "../canvas/delivery-capture";
import { getPluginCtx } from "../plugin-context";
import { assertFrameBuilds, captureMaterial, type MaterialTarget } from "./capture-material";

export type CopyRange = "viewport" | "full";

/** 复制要贴到别处看，统一按 2 倍出图，1 倍屏上也不糊。 */
const DEFAULT_PIXEL_RATIO = 2;

async function captureViewport(target: MaterialTarget): Promise<string> {
	assertFrameBuilds(target);
	const { port, frame, pixelRatio = DEFAULT_PIXEL_RATIO } = target;
	return captureDeliveryShot(
		{ port, frame, pixelRatio },
		{ captureInCanvas: () => target.captureInCanvas(frame.id) },
	);
}

export async function copyFrameImage(target: MaterialTarget, range: CopyRange): Promise<void> {
	const dataUrl = range === "full" ? (await captureMaterial(target, "png")).dataUrl : await captureViewport(target);
	await getPluginCtx().ui.copyImage(dataUrl);
}
