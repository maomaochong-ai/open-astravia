import { exportStoryHtml } from "./export-html";
import type { InteractiveStoryDocument } from "./types";

export interface ZipEntry {
	path: string;
	data: Uint8Array;
}

export interface StoryPackage {
	fileName: string;
	bytes: Uint8Array;
}

const CRC_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let index = 0; index < 256; index += 1) {
		let value = index;
		for (let bit = 0; bit < 8; bit += 1) {
			value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
		}
		table[index] = value >>> 0;
	}
	return table;
})();

const MIME_EXTENSIONS: Record<string, string> = {
	"image/png": "png",
	"image/jpeg": "jpg",
	"image/jpg": "jpg",
	"image/webp": "webp",
	"image/gif": "gif",
	"image/svg+xml": "svg",
	"video/mp4": "mp4",
	"video/webm": "webm",
	"audio/mpeg": "mp3",
	"audio/wav": "wav",
	"audio/ogg": "ogg",
};

function crc32(data: Uint8Array): number {
	let crc = 0xffffffff;
	for (let index = 0; index < data.length; index += 1) {
		crc = (CRC_TABLE[(crc ^ (data[index] ?? 0)) & 0xff] ?? 0) ^ (crc >>> 8);
	}
	return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date = new Date()): { time: number; date: number } {
	const year = Math.max(1980, date.getFullYear());
	return {
		time: ((date.getHours() & 0x1f) << 11) | ((date.getMinutes() & 0x3f) << 5) | ((date.getSeconds() >> 1) & 0x1f),
		date: (((year - 1980) & 0x7f) << 9) | (((date.getMonth() + 1) & 0x0f) << 5) | (date.getDate() & 0x1f),
	};
}

/** Minimal STORE-only ZIP writer (local headers + central directory + EOCD). */
export function buildZip(entries: readonly ZipEntry[]): Uint8Array {
	const encoder = new TextEncoder();
	const now = dosDateTime();
	const prepared = entries.map((entry) => {
		const name = encoder.encode(entry.path);
		return {
			name,
			data: entry.data,
			crc: crc32(entry.data),
			offset: 0,
		};
	});

	let localSize = 0;
	for (const entry of prepared) {
		entry.offset = localSize;
		localSize += 30 + entry.name.length + entry.data.length;
	}
	let centralSize = 0;
	for (const entry of prepared) {
		centralSize += 46 + entry.name.length;
	}
	const totalSize = localSize + centralSize + 22;
	const output = new Uint8Array(totalSize);
	const view = new DataView(output.buffer);
	let cursor = 0;
	const writeU16 = (value: number) => {
		view.setUint16(cursor, value, true);
		cursor += 2;
	};
	const writeU32 = (value: number) => {
		view.setUint32(cursor, value >>> 0, true);
		cursor += 4;
	};

	for (const entry of prepared) {
		writeU32(0x04034b50);
		writeU16(20);
		writeU16(0x0800);
		writeU16(0);
		writeU16(now.time);
		writeU16(now.date);
		writeU32(entry.crc);
		writeU32(entry.data.length);
		writeU32(entry.data.length);
		writeU16(entry.name.length);
		writeU16(0);
		output.set(entry.name, cursor);
		cursor += entry.name.length;
		output.set(entry.data, cursor);
		cursor += entry.data.length;
	}

	const centralOffset = cursor;
	for (const entry of prepared) {
		writeU32(0x02014b50);
		writeU16(20);
		writeU16(20);
		writeU16(0x0800);
		writeU16(0);
		writeU16(now.time);
		writeU16(now.date);
		writeU32(entry.crc);
		writeU32(entry.data.length);
		writeU32(entry.data.length);
		writeU16(entry.name.length);
		writeU16(0);
		writeU16(0);
		writeU16(0);
		writeU16(0);
		writeU32(0);
		writeU32(entry.offset);
		output.set(entry.name, cursor);
		cursor += entry.name.length;
	}

	writeU32(0x06054b50);
	writeU16(0);
	writeU16(0);
	writeU16(prepared.length);
	writeU16(prepared.length);
	writeU32(centralSize);
	writeU32(centralOffset);
	writeU16(0);
	return output;
}

function decodeDataUrl(url: string): { mimeType: string; bytes: Uint8Array } | undefined {
	if (!url.startsWith("data:")) return undefined;
	const comma = url.indexOf(",");
	if (comma < 0) return undefined;
	const meta = url.slice(5, comma);
	const payload = url.slice(comma + 1);
	const parts = meta.split(";");
	const rawMime = (parts[0] ?? "").trim();
	const mimeType = rawMime.includes("/") ? rawMime.toLowerCase() : "application/octet-stream";
	const isBase64 = parts.some((part) => part.trim().toLowerCase() === "base64");
	try {
		if (isBase64) {
			const binary = atob(payload.replace(/\s+/g, ""));
			const bytes = new Uint8Array(binary.length);
			for (let index = 0; index < binary.length; index += 1) {
				bytes[index] = binary.charCodeAt(index);
			}
			return { mimeType, bytes };
		}
		return { mimeType, bytes: new TextEncoder().encode(decodeURIComponent(payload)) };
	} catch {
		return undefined;
	}
}

function extensionForMime(mimeType: string): string {
	return MIME_EXTENSIONS[mimeType] ?? (mimeType.split("/")[1]?.replace(/[^a-z0-9]/g, "") || "bin");
}

function safeFileStem(value: string): string {
	return (
		value
			.replace(/[^\p{L}\p{N} _-]+/gu, " ")
			.replace(/\s+/g, " ")
			.trim() || "asset"
	);
}

export function sanitizePackageName(value: string, fallback: string): string {
	return (
		value
			.replace(/[^\p{L}\p{N} _-]+/gu, " ")
			.replace(/\s+/g, " ")
			.trim() || fallback
	);
}

/** Build the offline interactive-story package: player HTML, story JSON, decoded data-URL assets and README. */
export function buildStoryPackage(story: InteractiveStoryDocument, locale = "zh-CN"): StoryPackage {
	const encoder = new TextEncoder();
	const entries: ZipEntry[] = [
		{ path: "index.html", data: encoder.encode(exportStoryHtml(story, locale)) },
		{ path: "story.json", data: encoder.encode(JSON.stringify(story, null, 2)) },
	];
	const externalReferences = new Set<string>();
	const bundledByUrl = new Map<string, string>();
	const usedPaths = new Set<string>(entries.map((entry) => entry.path));

	function addMedia(url: string | undefined, stem: string) {
		const trimmed = url?.trim();
		if (!trimmed) return;
		if (!trimmed.startsWith("data:")) {
			externalReferences.add(trimmed);
			return;
		}
		if (bundledByUrl.has(trimmed)) return;
		const decoded = decodeDataUrl(trimmed);
		if (!decoded) return;
		const extension = extensionForMime(decoded.mimeType);
		const basePath = `assets/${safeFileStem(stem)}`;
		let path = `${basePath}.${extension}`;
		let suffix = 2;
		while (usedPaths.has(path)) {
			path = `${basePath}-${suffix}.${extension}`;
			suffix += 1;
		}
		usedPaths.add(path);
		bundledByUrl.set(trimmed, path);
		entries.push({ path, data: decoded.bytes });
	}

	for (const node of story.nodes) {
		const code = safeFileStem(node.code || node.id);
		const kind = node.media.kind || "media";
		addMedia(node.media.url, `node-${code}-${kind}`);
		addMedia(node.media.posterUrl, `node-${code}-${kind}-poster`);
	}
	addMedia(story.coverUrl, "cover");
	for (const member of story.cast ?? []) {
		addMedia(member.referenceUrl, `cast-${member.id}`);
	}

	const readmeLines = [
		`Interactive story package: ${story.title}`,
		`Story ID: ${story.id}`,
		"",
		"Open index.html in a browser to play the offline story.",
		"story.json contains the interactive story document.",
		"",
		"Bundled files:",
		...entries.map((entry) => `- ${entry.path}`),
		"",
		externalReferences.size > 0 ? "External references (not bundled):" : "External references: none",
		...Array.from(externalReferences, (url) => `- ${url}`),
		"",
	];
	entries.push({ path: "README.txt", data: encoder.encode(readmeLines.join("\n")) });

	const title = sanitizePackageName(story.title, "interactive-story");
	const id = sanitizePackageName(story.id, "story");
	return {
		fileName: `${title}-${id}.zip`,
		bytes: buildZip(entries),
	};
}
