import { createHash, randomUUID } from "node:crypto";
import { mkdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Message } from "@astravia/ai";
import type { HistoryEntry } from "@astravia/runtime-core";
import { createAppAssetUrl } from "../../shared/app-asset-protocol.js";
import { mediaAssetRoot } from "../app-asset-protocol.js";

/** Skip disk I/O for tiny inline images (< ~6 KB binary). */
export const DEFAULT_MIN_EXTERNALIZE_BASE64_LENGTH = 8 * 1024;

const MIME_TO_EXT: Record<string, string> = {
	"image/avif": "avif",
	"image/gif": "gif",
	"image/jpeg": "jpg",
	"image/jpg": "jpg",
	"image/png": "png",
	"image/svg+xml": "svg",
	"image/webp": "webp",
};

interface CachedExternalizedImage {
	readonly url: string;
	readonly sizeBytes: number;
}

interface ImagePartLike {
	readonly type: "image";
	readonly data: string;
	readonly mimeType: string;
	readonly url?: string;
	readonly sizeBytes?: number;
}

export interface ExternalizeImagesOptions {
	readonly cacheRoot?: string;
	readonly minBase64Length?: number;
}

const imagePartCache = new WeakMap<object, CachedExternalizedImage>();

function extensionForMimeType(mimeType: string): string {
	return MIME_TO_EXT[mimeType.trim().toLowerCase()] ?? "bin";
}

function isExternalizableImagePart(value: unknown, minBase64Length: number): value is ImagePartLike {
	if (!value || typeof value !== "object") return false;
	const candidate = value as Record<string, unknown>;
	return (
		candidate.type === "image" &&
		typeof candidate.mimeType === "string" &&
		typeof candidate.data === "string" &&
		candidate.data.length >= minBase64Length &&
		typeof candidate.url !== "string"
	);
}

async function fileExists(path: string): Promise<boolean> {
	try {
		return (await stat(path)).isFile();
	} catch {
		return false;
	}
}

async function persistImageBlob(cacheRoot: string, image: ImagePartLike): Promise<CachedExternalizedImage | undefined> {
	const cached = imagePartCache.get(image);
	if (cached) return cached;

	const buffer = Buffer.from(image.data, "base64");
	const hash = createHash("sha256").update(buffer).digest("hex");
	const prefix = hash.slice(0, 2);
	const ext = extensionForMimeType(image.mimeType);
	const relativePath = `${prefix}/${hash}.${ext}`;
	const targetPath = join(cacheRoot, prefix, `${hash}.${ext}`);

	try {
		if (!(await fileExists(targetPath))) {
			await mkdir(dirname(targetPath), { recursive: true });
			const tempPath = `${targetPath}.${randomUUID()}.tmp`;
			await writeFile(tempPath, buffer);
			try {
				await rename(tempPath, targetPath);
			} catch {
				await unlink(tempPath).catch(() => undefined);
				if (!(await fileExists(targetPath))) return undefined;
			}
		}
		const entry: CachedExternalizedImage = {
			url: createAppAssetUrl("media", relativePath),
			sizeBytes: buffer.length,
		};
		imagePartCache.set(image, entry);
		return entry;
	} catch {
		return undefined;
	}
}

async function externalizeToolResultMessage(
	message: Message,
	cacheRoot: string,
	minBase64Length: number,
): Promise<Message> {
	if (message.role !== "toolResult" || !Array.isArray(message.content)) return message;
	let changed = false;
	const nextContent = await Promise.all(
		message.content.map(async (part) => {
			if (!isExternalizableImagePart(part, minBase64Length)) return part;
			const persisted = await persistImageBlob(cacheRoot, part);
			if (!persisted) return part;
			changed = true;
			return {
				...part,
				data: "",
				url: persisted.url,
				sizeBytes: persisted.sizeBytes,
			};
		}),
	);
	return changed ? ({ ...message, content: nextContent } as Message) : message;
}

/**
 * Replaces large inline base64 images in toolResult messages with content-addressed
 * `astravia-asset://media/...` URLs before IPC structured clone, keeping the renderer
 * heap and main-to-renderer IPC free of multi-megabyte base64 payloads.
 */
export async function externalizeMessagesImagesForIpc(
	messages: readonly Message[],
	options?: ExternalizeImagesOptions,
): Promise<Message[]> {
	const cacheRoot = options?.cacheRoot ?? mediaAssetRoot();
	const minBase64Length = options?.minBase64Length ?? DEFAULT_MIN_EXTERNALIZE_BASE64_LENGTH;
	return Promise.all(messages.map((message) => externalizeToolResultMessage(message, cacheRoot, minBase64Length)));
}

/** Same externalization for `getFullHistory` entries before IPC structured clone. */
export async function externalizeHistoryImagesForIpc(
	history: readonly HistoryEntry[],
	options?: ExternalizeImagesOptions,
): Promise<HistoryEntry[]> {
	const cacheRoot = options?.cacheRoot ?? mediaAssetRoot();
	const minBase64Length = options?.minBase64Length ?? DEFAULT_MIN_EXTERNALIZE_BASE64_LENGTH;
	return Promise.all(
		history.map(async (entry) => {
			if (entry.type !== "message" || entry.message.role !== "toolResult") return entry;
			const nextMessage = await externalizeToolResultMessage(entry.message, cacheRoot, minBase64Length);
			return nextMessage === entry.message ? entry : { ...entry, message: nextMessage };
		}),
	);
}
