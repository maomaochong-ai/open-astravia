/**
 * 画布右键「复制为图片」：与下载素材、agent 的 astravia-design_export 同一张图，放进系统剪贴板。
 *
 * 曾经直接用画布 iframe 里的 html-to-image：它把每个盒子的宽度按两位小数内联，
 * 「宽度由自身文字决定」的盒子一舍入就少零点几像素，中文能逐字断行，最后一个字
 * 就被挤到下一行（图标 + 文字的按钮躲过了 bridge 里 pinSingleLineText 的单行判定）。
 * 离屏窗口是真实渲染，位图形态与导出都走它，复制没理由单独出一张不一样的图。
 */
import { getPluginCtx } from "../plugin-context";
import { captureMaterial, type MaterialTarget } from "./capture-material";

export async function copyFrameImage(target: MaterialTarget): Promise<void> {
	const { dataUrl } = await captureMaterial(target, "png");
	await getPluginCtx().ui.copyImage(dataUrl);
}
