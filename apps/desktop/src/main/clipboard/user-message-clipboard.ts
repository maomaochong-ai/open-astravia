import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { type Clipboard, clipboard, type NativeImage, nativeImage } from "electron";
import {
	extractAstraviaUserMessageClipboardImages,
	isAstraviaUserMessageClipboardHtml,
	USER_MESSAGE_CLIPBOARD_ATTRIBUTE,
	USER_MESSAGE_CLIPBOARD_IMAGE_ATTRIBUTE,
	USER_MESSAGE_CLIPBOARD_VERSION,
	type UserMessageClipboardImageSource,
	type UserMessageClipboardPasteResult,
	type UserMessageClipboardReadResult,
	type UserMessageClipboardWriteRequest,
} from "../../shared/clipboard.js";
import { assertPathReadableForPreview } from "../filesystem/filesystem-service.js";
import { persistImageCache } from "../image-cache/image-cache-service.js";

interface NativeImageFactory {
	createFromDataURL(dataUrl: string): NativeImage;
}

export interface UserMessageClipboardDependencies {
	clipboard: Pick<Clipboard, "write">;
	nativeImage: NativeImageFactory;
	readFile(path: string): Promise<Buffer>;
	assertPathReadable(path: string): void;
}

const DEFAULT_DEPENDENCIES: UserMessageClipboardDependencies = {
	clipboard,
	nativeImage,
	readFile,
	assertPathReadable: assertPathReadableForPreview,
};

const MIME_TYPE_BY_EXTENSION: Readonly<Record<string, string>> = {
	".bmp": "image/bmp",
	".gif": "image/gif",
	".ico": "image/x-icon",
	".jpeg": "image/jpeg",
	".jpg": "image/jpeg",
	".png": "image/png",
	".svg": "image/svg+xml",
	".webp": "image/webp",
};

const SAFE_RASTER_MIME_TYPES = new Set([
	"image/bmp",
	"image/gif",
	"image/jpeg",
	"image/png",
	"image/webp",
	"image/x-icon",
]);

function escapeHtml(value: string): string {
	return value
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");
}

export function createUserMessageClipboardHtml(text: string, imageDataUrls: readonly string[]): string {
	const images = imageDataUrls
		.map((dataUrl) => `<img ${USER_MESSAGE_CLIPBOARD_IMAGE_ATTRIBUTE}="" src="${escapeHtml(dataUrl)}" alt="">`)
		.join("");
	return `<div ${USER_MESSAGE_CLIPBOARD_ATTRIBUTE}="${USER_MESSAGE_CLIPBOARD_VERSION}"><div style="white-space: pre-wrap; font-family: inherit;">${escapeHtml(text)}</div>${images}</div>`;
}

function escapeRtfText(value: string): string {
	const normalized = value.replace(/\r\n?/g, "\n");
	let escaped = "";
	for (let index = 0; index < normalized.length; index += 1) {
		const code = normalized.charCodeAt(index);
		if (code === 0x0a) {
			escaped += "\\par\n";
		} else if (code === 0x09) {
			escaped += "\\tab ";
		} else if (code === 0x5c || code === 0x7b || code === 0x7d) {
			escaped += `\\${normalized[index]}`;
		} else if (code >= 0x20 && code < 0x7f) {
			escaped += normalized[index];
		} else {
			const signed = code > 0x7fff ? code - 0x10000 : code;
			escaped += `\\u${signed}?`;
		}
	}
	return escaped;
}

function rtfImagePayload(
	dataUrl: string,
	image: NativeImage,
): { readonly kind: "pngblip" | "jpegblip"; readonly hex: string; readonly size: string } | null {
	const raster = /^data:image\/(png|jpeg);base64,([a-z0-9+/=\r\n]+)$/i.exec(dataUrl);
	let kind: "pngblip" | "jpegblip";
	let hex: string;
	if (raster) {
		kind = raster[1].toLowerCase() === "jpeg" ? "jpegblip" : "pngblip";
		// RTF \pict 载荷要求十六进制字节串，不是 data URL 里的 base64 文本。
		hex = Buffer.from(raster[2].replace(/[\r\n]/g, ""), "base64").toString("hex");
	} else {
		const png = typeof image.toPNG === "function" ? image.toPNG() : Buffer.alloc(0);
		if (png.length === 0) return null;
		kind = "pngblip";
		hex = png.toString("hex");
	}
	let size = "";
	if (typeof image.getSize === "function") {
		const { width, height } = image.getSize();
		if (width > 0 && height > 0) {
			size = `\\picw${width}\\pich${height}\\picwgoal${Math.round(width * 15)}\\pichgoal${Math.round(height * 15)}`;
		}
	}
	return { kind, hex, size };
}

export function createUserMessageClipboardRtf(
	text: string,
	images: readonly { readonly dataUrl: string; readonly image: NativeImage }[],
): string {
	const parts = ["{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Arial;}}\\f0\\fs22 ", escapeRtfText(text)];
	for (const { dataUrl, image } of images) {
		const payload = rtfImagePayload(dataUrl, image);
		if (!payload) continue;
		parts.push(`\\par\\par{\\pict\\${payload.kind}${payload.size} ${payload.hex}}`);
	}
	parts.push("}");
	return parts.join("");
}

function decodeImageDataUrl(
	dataUrl: string,
	dependencies: UserMessageClipboardDependencies,
): { dataUrl: string; image: NativeImage } {
	const match = /^data:(image\/[a-z0-9.+-]+);base64,[a-z0-9+/=\r\n]+$/i.exec(dataUrl);
	if (!match) throw new Error("Invalid image data URL");
	const image = dependencies.nativeImage.createFromDataURL(dataUrl);
	if (image.isEmpty()) throw new Error("Image data URL decoded to an empty image");
	return {
		// Raster data is already safe inside an escaped src attribute. SVG and unknown
		// image formats still normalize through NativeImage so markup cannot cross IPC.
		dataUrl: SAFE_RASTER_MIME_TYPES.has(match[1].toLowerCase()) ? dataUrl : image.toDataURL(),
		image,
	};
}

async function resolveImageSource(
	source: UserMessageClipboardImageSource,
	dependencies: UserMessageClipboardDependencies,
): Promise<{ dataUrl: string; image: NativeImage }> {
	if (source.kind === "data-url") return decodeImageDataUrl(source.dataUrl, dependencies);
	dependencies.assertPathReadable(source.path);
	const mimeType = MIME_TYPE_BY_EXTENSION[extname(source.path).toLowerCase()];
	if (!mimeType) throw new Error("Unsupported clipboard image path");
	const bytes = await dependencies.readFile(source.path);
	return decodeImageDataUrl(`data:${mimeType};base64,${bytes.toString("base64")}`, dependencies);
}

/** Write one atomic multi-format clipboard entry for Astravia and external rich-text editors. */
export async function writeUserMessageClipboard(
	request: UserMessageClipboardWriteRequest,
	dependencies: UserMessageClipboardDependencies = DEFAULT_DEPENDENCIES,
): Promise<void> {
	const decodedImages = await Promise.all(request.images.map((source) => resolveImageSource(source, dependencies)));
	const hasText = request.text.length > 0;
	dependencies.clipboard.write({
		text: request.text,
		html: createUserMessageClipboardHtml(
			request.text,
			decodedImages.map(({ dataUrl }) => dataUrl),
		),
		// 有正文时不要把原生位图作为独立格式一起写入：多数目标程序会优先取 image，
		// 结果只粘贴出第一张图片而丢掉正文。正文 + 图片交给 HTML/RTF 富文本格式承载；
		// 纯图片消息仍保留原生 image，方便直接粘贴到图片输入框。
		...(hasText
			? { rtf: createUserMessageClipboardRtf(request.text, decodedImages) }
			: decodedImages[0]
				? { image: decodedImages[0].image }
				: {}),
	});
}

/** Read only Astravia-authored rich messages; arbitrary clipboard HTML stays in main. */
export function readUserMessageClipboard(
	dependencies: Pick<Clipboard, "readHTML" | "readText"> = clipboard,
): UserMessageClipboardReadResult | null {
	const html = dependencies.readHTML();
	if (!isAstraviaUserMessageClipboardHtml(html)) return null;
	return { text: dependencies.readText(), html };
}

export interface UserMessageClipboardPasteDependencies {
	clipboard: Pick<Clipboard, "readHTML" | "readText">;
	persistImages: typeof persistImageCache;
	createId(): string;
}

const DEFAULT_PASTE_DEPENDENCIES: UserMessageClipboardPasteDependencies = {
	clipboard,
	persistImages: persistImageCache,
	createId: randomUUID,
};

export async function pasteUserMessageClipboard(
	sessionId: string,
	dependencies: UserMessageClipboardPasteDependencies = DEFAULT_PASTE_DEPENDENCIES,
): Promise<UserMessageClipboardPasteResult | null> {
	const richMessage = readUserMessageClipboard(dependencies.clipboard);
	if (!richMessage) return null;
	const encodedImages = extractAstraviaUserMessageClipboardImages(richMessage.html);
	if (encodedImages.length === 0) return null;
	const images = await dependencies.persistImages(
		sessionId,
		encodedImages.map((image) => ({ id: dependencies.createId(), data: image.data, mimeType: image.mimeType })),
	);
	return images.length > 0 ? { text: richMessage.text, images } : null;
}
