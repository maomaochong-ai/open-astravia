import type { ImportedContentAsset } from "../generation/types";
import { probeMediaMetrics } from "./media-probe";

const IMPORT_PROBE_CONCURRENCY = 3;

export async function createImportedMediaFile(file: File, name = file.name): Promise<ImportedContentAsset> {
	const mimeType = importedMediaMimeType(file);
	const metrics = await probeMediaMetrics(file, mimeType);
	return {
		name,
		mimeType,
		file,
		...(metrics.width === undefined ? {} : { width: metrics.width }),
		...(metrics.height === undefined ? {} : { height: metrics.height }),
	};
}

export interface ImportedMediaFileBatch {
	imported: ImportedContentAsset[];
	failed: Array<{ name: string; error: unknown }>;
}

/**
 * Convert a user selection into importable media files with bounded concurrency so large
 * photos do not all decode at once. One broken file is skipped instead of aborting the batch.
 */
export async function createImportedMediaFileBatch(
	files: readonly File[],
): Promise<ImportedMediaFileBatch> {
	const imported: ImportedContentAsset[] = [];
	const failed: Array<{ name: string; error: unknown }> = [];
	let cursor = 0;
	const worker = async () => {
		while (cursor < files.length) {
			const file = files[cursor]!;
			cursor += 1;
			try {
				if (!isImportedMediaFile(file)) {
					failed.push({ name: file.name, error: new Error(`unsupported media type: ${file.type || file.name}`) });
					continue;
				}
				imported.push(await createImportedMediaFile(file));
			} catch (error) {
				failed.push({ name: file.name, error });
			}
		}
	};
	await Promise.all(
		Array.from({ length: Math.min(IMPORT_PROBE_CONCURRENCY, files.length) }, () => worker()),
	);
	return { imported, failed };
}

export function isImportedMediaFile(file: File): boolean {
	const mimeType = importedMediaMimeType(file);
	return mimeType.startsWith("image/") || mimeType.startsWith("video/") || mimeType.startsWith("audio/");
}

function importedMediaMimeType(file: File): string {
	return file.type || inferMimeType(file.name);
}

function inferMimeType(fileName: string): string {
	const extension = fileName.split(".").at(-1)?.toLowerCase();
	if (extension === "jpg" || extension === "jpeg") return "image/jpeg";
	if (extension === "png") return "image/png";
	if (extension === "webp") return "image/webp";
	if (extension === "gif") return "image/gif";
	if (extension === "avif") return "image/avif";
	if (extension === "bmp") return "image/bmp";
	if (extension === "svg") return "image/svg+xml";
	if (extension === "mov") return "video/quicktime";
	if (extension === "webm") return "video/webm";
	if (extension === "mp4") return "video/mp4";
	if (extension === "mkv") return "video/x-matroska";
	if (extension === "mp3") return "audio/mpeg";
	if (extension === "wav") return "audio/wav";
	if (extension === "m4a") return "audio/mp4";
	if (extension === "ogg" || extension === "oga") return "audio/ogg";
	if (extension === "flac") return "audio/flac";
	return "application/octet-stream";
}
