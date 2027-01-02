import type { OcrBlock, OcrClient, PluginStorageApi } from "@astravia-org/plugin-sdk";

export interface FarsightScreenTextLine {
	readonly text: string;
	/** Center on the 0-1000 screen grid when the OCR provider returned a polygon. */
	readonly x?: number;
	readonly y?: number;
	readonly w?: number;
	readonly h?: number;
}

const SCREEN_TEXT_CACHE_LIMIT = 8;
const MAX_SCREEN_TEXT_LINES = 120;

const screenTextCache = new Map<string, readonly FarsightScreenTextLine[]>();
const pendingScreenText = new Map<string, Promise<readonly FarsightScreenTextLine[]>>();
let cacheEpoch = 0;

/** 清空 OCR 结果缓存与进行中的请求登记，供测试或偏好切换时重置。 */
export function clearScreenTextCache(): void {
	cacheEpoch += 1;
	screenTextCache.clear();
	pendingScreenText.clear();
}

function clampGrid(value: number): number {
	if (!Number.isFinite(value)) return 0;
	return Math.max(0, Math.min(1000, Math.round(value)));
}

function blockToLine(block: OcrBlock): FarsightScreenTextLine | null {
	const text = block.text.replace(/\s+/g, " ").trim();
	if (!text) return null;
	const polygon = block.polygon;
	if (!polygon || polygon.length < 3) return { text };
	const xs = polygon.map((point) => point.x);
	const ys = polygon.map((point) => point.y);
	const minX = Math.min(...xs);
	const maxX = Math.max(...xs);
	const minY = Math.min(...ys);
	const maxY = Math.max(...ys);
	return {
		text,
		x: clampGrid(((minX + maxX) / 2) * 1000),
		y: clampGrid(((minY + maxY) / 2) * 1000),
		w: clampGrid((maxX - minX) * 1000),
		h: clampGrid((maxY - minY) * 1000),
	};
}

function fnv1a(hash: number, value: number): number {
	return Math.imul(hash ^ (value & 0xffff), 0x01000193) >>> 0;
}

/** 轻量内容指纹：长度 + 分段采样字符做 FNV-1a，避免缓存整段巨大 base64 作为键。 */
function screenImageCacheKey(mimeType: string, base64: string): string {
	let hash = 0x811c9dc5;
	for (let index = 0; index < mimeType.length; index += 1) {
		hash = fnv1a(hash, mimeType.charCodeAt(index));
	}
	const length = base64.length;
	hash = fnv1a(hash, length & 0xff);
	hash = fnv1a(hash, (length >>> 8) & 0xff);
	hash = fnv1a(hash, (length >>> 16) & 0xff);
	hash = fnv1a(hash, (length >>> 24) & 0xff);
	const stride = Math.max(1, Math.floor(length / 96));
	for (let index = 0; index < length; index += stride) {
		hash = fnv1a(hash, base64.charCodeAt(index));
	}
	// 额外纳入首尾字符，降低同长度且采样点重合的不同截图发生碰撞的概率。
	for (const index of [0, 1, length - 2, length - 1]) {
		if (index >= 0 && index < length) hash = fnv1a(hash, base64.charCodeAt(index));
	}
	return `${mimeType}:${length}:${hash.toString(16)}`;
}

function copyLines(lines: readonly FarsightScreenTextLine[]): FarsightScreenTextLine[] {
	return lines.map((line) => ({ ...line }));
}

function readScreenTextCache(key: string): readonly FarsightScreenTextLine[] | null {
	const hit = screenTextCache.get(key);
	if (!hit) return null;
	// LRU：命中后移到队尾。
	screenTextCache.delete(key);
	screenTextCache.set(key, hit);
	return hit;
}

function writeScreenTextCache(key: string, lines: readonly FarsightScreenTextLine[]): void {
	screenTextCache.delete(key);
	screenTextCache.set(key, lines);
	while (screenTextCache.size > SCREEN_TEXT_CACHE_LIMIT) {
		const oldest = screenTextCache.keys().next().value;
		if (oldest === undefined) break;
		screenTextCache.delete(oldest);
	}
}

async function recognizeScreenText(
	ocr: Pick<OcrClient, "recognize">,
	storage: Pick<PluginStorageApi, "putBlob" | "deleteBlob">,
	mimeType: string,
	base64: string,
): Promise<FarsightScreenTextLine[]> {
	let blobId: string | undefined;
	try {
		const blob = await storage.putBlob({
			id: `farsight-screen-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
			data: base64,
			mimeType,
		});
		blobId = blob.id;
		const result = await ocr.recognize({
			granularity: "line",
			inputs: [
				{
					id: "screen",
					mimeType,
					source: { type: "plugin-blob", blobId },
				},
			],
		});
		const item = result.items.find((entry) => entry.status === "ok") ?? result.items[0];
		if (!item) return [];
		const blocks = item.document?.pages.flatMap((page) => page.blocks) ?? [];
		const lines = blocks
			.map(blockToLine)
			.filter((line): line is FarsightScreenTextLine => line !== null)
			.sort((left, right) => (left.y ?? 0) - (right.y ?? 0) || (left.x ?? 0) - (right.x ?? 0))
			.slice(0, MAX_SCREEN_TEXT_LINES);
		if (lines.length > 0) return lines;
		return (item.text ?? "")
			.split(/\r?\n/)
			.map((text) => text.trim())
			.filter(Boolean)
			.slice(0, MAX_SCREEN_TEXT_LINES)
			.map((text) => ({ text }));
	} finally {
		if (blobId) {
			await storage.deleteBlob(blobId).catch(() => undefined);
		}
	}
}

/**
 * OCR the current screenshot through the host OCR provider. The screenshot is staged as a
 * temporary plugin blob and removed after recognition, so no user media is retained.
 * Results are cached per content fingerprint (LRU, 8 entries) and returned as copies.
 */
export async function readScreenTextFromImage(
	ocr: Pick<OcrClient, "recognize"> | undefined,
	storage: Pick<PluginStorageApi, "putBlob" | "deleteBlob"> | undefined,
	dataUrl: string,
): Promise<FarsightScreenTextLine[]> {
	if (!ocr || !storage) return [];
	const match = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(dataUrl);
	if (!match) return [];
	const mimeType = match[1];
	const base64 = match[2];
	if (!mimeType || !base64) return [];
	const key = screenImageCacheKey(mimeType, base64);
	const cached = readScreenTextCache(key);
	if (cached) return copyLines(cached);
	const pending = pendingScreenText.get(key);
	if (pending) {
		try {
			return copyLines(await pending);
		} catch {
			return [];
		}
	}
	const epoch = cacheEpoch;
	const task = recognizeScreenText(ocr, storage, mimeType, base64);
	pendingScreenText.set(key, task);
	try {
		const lines = await task;
		if (epoch === cacheEpoch) writeScreenTextCache(key, lines);
		return copyLines(lines);
	} catch {
		return [];
	} finally {
		if (pendingScreenText.get(key) === task) pendingScreenText.delete(key);
	}
}
