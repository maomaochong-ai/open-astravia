import { type Clipboard, clipboard, type NativeImage, nativeImage } from "electron";

/** macOS 剪贴板上 PNG 的原生类型（UTI）。 */
const MAC_PNG_TYPE = "public.png";

export interface ImageClipboardDependencies {
	clipboard: Pick<Clipboard, "writeBuffer" | "writeImage">;
	nativeImage: { createFromDataURL(dataUrl: string): NativeImage };
	platform: NodeJS.Platform;
}

const DEFAULT_DEPENDENCIES: ImageClipboardDependencies = {
	clipboard,
	nativeImage,
	platform: process.platform,
};

/**
 * 把一张 data URL 图片写进系统剪贴板。
 *
 * macOS 上不用 `clipboard.writeImage`：Chromium 先清空剪贴板（changeCount 加一），再把
 * 位图编码成 PNG 写入，中间空着几十到几百毫秒（实测手机尺寸约 40ms、2880×7880 约
 * 520ms），之后 changeCount 不再变。剪贴板历史工具靠轮询 changeCount 发现新内容，
 * 正好在空窗里读到的就记成空的、再也不回头——直接粘贴正常，历史里却时有时无。
 * 这里在碰剪贴板之前把 PNG 字节备好，一次写进原生类型，计数变化时内容已经在了。
 *
 * Windows / Linux 的剪贴板在写完才通知监听者，没有这个空窗，照旧走 writeImage。
 */
export function writeClipboardImage(
	dataUrl: string,
	dependencies: ImageClipboardDependencies = DEFAULT_DEPENDENCIES,
): void {
	const header = /^data:(image\/[a-z0-9.+-]+);base64,/i.exec(dataUrl);
	if (!header) throw new Error("Invalid image data URL");
	const image = dependencies.nativeImage.createFromDataURL(dataUrl);
	if (image.isEmpty()) throw new Error("Image data URL decoded to an empty image");
	if (dependencies.platform !== "darwin") {
		dependencies.clipboard.writeImage(image);
		return;
	}
	const png =
		header[1].toLowerCase() === "image/png" ? Buffer.from(dataUrl.slice(header[0].length), "base64") : image.toPNG();
	dependencies.clipboard.writeBuffer(MAC_PNG_TYPE, png);
}
