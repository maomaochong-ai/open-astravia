import { createReadStream, statSync } from "node:fs";
import { extname } from "node:path";
import { Readable } from "node:stream";

export function contentTypeForPluginAsset(path: string): string {
	switch (extname(path).toLowerCase()) {
		case ".js":
		case ".mjs":
			return "text/javascript; charset=utf-8";
		case ".css":
			return "text/css; charset=utf-8";
		case ".json":
			return "application/json; charset=utf-8";
		case ".wasm":
			return "application/wasm";
		case ".svg":
			return "image/svg+xml";
		case ".png":
			return "image/png";
		case ".jpg":
		case ".jpeg":
			return "image/jpeg";
		case ".webp":
			return "image/webp";
		case ".gif":
			return "image/gif";
		case ".mp4":
		case ".m4v":
			return "video/mp4";
		case ".mov":
			return "video/quicktime";
		case ".webm":
			return "video/webm";
		case ".mp3":
			return "audio/mpeg";
		case ".m4a":
			return "audio/mp4";
		case ".wav":
			return "audio/wav";
		case ".ogg":
			return "audio/ogg";
		default:
			return "application/octet-stream";
	}
}

/** Parse a single `bytes=start-end` range. Returns null for absent/multi-range headers. */
export function parsePluginAssetRange(
	header: string | null,
	size: number,
): { start: number; end: number } | "invalid" | null {
	if (!header) return null;
	const match = /^bytes=(\d*)-(\d*)$/u.exec(header.trim());
	if (!match) return null;
	const startText = match[1] ?? "";
	const endText = match[2] ?? "";
	if (!startText && !endText) return null;
	if (size <= 0) return "invalid";
	let start: number;
	let end: number;
	if (!startText) {
		const suffix = Number(endText);
		if (!Number.isFinite(suffix) || suffix <= 0) return "invalid";
		start = Math.max(0, size - suffix);
		end = size - 1;
	} else {
		start = Number(startText);
		end = endText ? Number(endText) : size - 1;
		if (!Number.isFinite(start) || !Number.isFinite(end)) return "invalid";
		if (start >= size) return "invalid";
		end = Math.min(end, size - 1);
	}
	if (start > end) return "invalid";
	return { start, end };
}

/**
 * Serve a file inside a plugin package over the `astravia-plugin` protocol.
 *
 * Bundled template videos are multi-megabyte MP4s referenced directly by `<video>`, so the
 * response must advertise the real MIME type, accept Range requests and stream the requested
 * slice instead of shipping the whole file as `application/octet-stream` in one 200 response.
 */
export function createPluginAssetResponse(filePath: string, request: Request): Response {
	const baseHeaders: Record<string, string> = {
		"content-type": contentTypeForPluginAsset(filePath),
		"access-control-allow-origin": "*",
		// Never cache plugin assets — remoteEntry.js has a fixed name, so a cached copy would pin
		// stale code across rebuilds/restarts.
		"cache-control": "no-store",
	};
	const size = statSync(filePath).size;
	baseHeaders["accept-ranges"] = "bytes";
	const range = parsePluginAssetRange(request.headers.get("range"), size);
	if (range === "invalid") {
		return new Response(null, {
			status: 416,
			headers: { ...baseHeaders, "content-range": `bytes */${size}` },
		});
	}
	if (range) {
		const length = range.end - range.start + 1;
		const stream = Readable.toWeb(createReadStream(filePath, { start: range.start, end: range.end }));
		return new Response(stream as ReadableStream, {
			status: 206,
			headers: {
				...baseHeaders,
				"content-length": String(length),
				"content-range": `bytes ${range.start}-${range.end}/${size}`,
			},
		});
	}
	const stream = Readable.toWeb(createReadStream(filePath));
	return new Response(stream as ReadableStream, {
		status: 200,
		headers: { ...baseHeaders, "content-length": String(size) },
	});
}
