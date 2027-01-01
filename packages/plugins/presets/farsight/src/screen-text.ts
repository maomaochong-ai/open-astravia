import type { OcrBlock, OcrClient, PluginStorageApi } from "@astravia-org/plugin-sdk";

export interface FarsightScreenTextLine {
	readonly text: string;
	/** Center on the 0-1000 screen grid when the OCR provider returned a polygon. */
	readonly x?: number;
	readonly y?: number;
	readonly w?: number;
	readonly h?: number;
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

/**
 * OCR the current screenshot through the host OCR provider. The screenshot is staged as a
 * temporary plugin blob and removed after recognition, so no user media is retained.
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
	let blobId: string | undefined;
	try {
		const blob = await storage.putBlob({
			id: `farsight-screen-${Date.now()}`,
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
			.slice(0, 120);
		if (lines.length > 0) {
			return lines.sort((left, right) => (left.y ?? 0) - (right.y ?? 0) || (left.x ?? 0) - (right.x ?? 0));
		}
		return (item.text ?? "")
			.split(/\r?\n/)
			.map((text) => text.trim())
			.filter(Boolean)
			.slice(0, 120)
			.map((text) => ({ text }));
	} catch {
		return [];
	} finally {
		if (blobId) {
			await storage.deleteBlob(blobId).catch(() => undefined);
		}
	}
}
