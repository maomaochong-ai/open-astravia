import type { PluginCommandApi, PluginFsApi, PluginNetworkApi } from "@astravia-org/plugin-sdk";
import { inferImageDimensionsFromBase64 } from "../generation/image-dimensions";
import { runReferenceBreakdown, type ReferenceBreakdown } from "../remake/reference-breakdown";
import { joinContentPath, resolveContentPath } from "../shared/path";
import { runLongContentProcess } from "../shared/process";

export interface ReferenceAnalysisInput {
	readonly url?: string;
	readonly path?: string;
	readonly cwd: string;
	readonly sceneThreshold?: number;
	readonly maxShots?: number;
	readonly timeoutMs?: number;
}

export interface ReferenceAnalysisPorts {
	readonly command?: Pick<PluginCommandApi, "spawn">;
	readonly fs: PluginFsApi;
	readonly network?: Pick<PluginNetworkApi, "request">;
}

export interface ImageReferenceAnalysis {
	readonly kind: "image";
	readonly path: string;
	readonly mimeType: string;
	readonly sizeBytes?: number;
	readonly width?: number;
	readonly height?: number;
	readonly sourceUrl?: string;
}

export interface VideoReferenceAnalysis extends ReferenceBreakdown {
	readonly sourceUrl?: string;
}

export type ReferenceAnalysisResult =
	| { readonly kind: "image"; readonly reference: ImageReferenceAnalysis }
	| { readonly kind: "video"; readonly reference: VideoReferenceAnalysis };

export class ReferenceAnalysisError extends Error {
	constructor(
		message: string,
		readonly code:
			| "reference-source-required"
			| "reference-url-invalid"
			| "reference-network-unavailable"
			| "reference-download-failed"
			| "reference-type-unsupported"
			| "reference-ffmpeg-unavailable",
		readonly details?: Record<string, unknown>,
	) {
		super(message);
	}
}

const IMAGE_EXTENSION = /\.(png|jpe?g|webp|gif|avif|bmp)$/i;
const VIDEO_EXTENSION = /\.(mp4|mov|webm|m4v|mkv)$/i;
const IMAGE_MIME_EXTENSIONS: Readonly<Record<string, string>> = {
	"image/png": ".png",
	"image/jpeg": ".jpg",
	"image/jpg": ".jpg",
	"image/webp": ".webp",
	"image/gif": ".gif",
	"image/avif": ".avif",
	"image/bmp": ".bmp",
};
const VIDEO_MIME_EXTENSIONS: Readonly<Record<string, string>> = {
	"video/mp4": ".mp4",
	"video/webm": ".webm",
	"video/quicktime": ".mov",
	"video/x-matroska": ".mkv",
	"video/x-m4v": ".m4v",
};

export async function analyzeReferenceSource(
	input: ReferenceAnalysisInput,
	ports: ReferenceAnalysisPorts,
): Promise<ReferenceAnalysisResult> {
	const url = input.url?.trim();
	const rawPath = input.path?.trim();
	if (Boolean(url) === Boolean(rawPath)) {
		throw new ReferenceAnalysisError(
			"provide exactly one of url or path for reference analysis",
			"reference-source-required",
		);
	}
	let relativePath = rawPath ?? "";
	if (rawPath) {
		const normalize = (value: string) => value.replace(/\\/g, "/").replace(/\/+/g, "/");
		const normalized = normalize(rawPath);
		const root = normalize(input.cwd).replace(/\/$/, "");
		const resolved = normalize(resolveContentPath(input.cwd, rawPath));
		if (normalized.split("/").includes("..") || !(resolved === root || resolved.startsWith(`${root}/`))) {
			throw new ReferenceAnalysisError(
				"reference path must stay inside the workspace directory",
				"reference-type-unsupported",
				{ path: rawPath },
			);
		}
	}
	let sourceUrl: string | undefined;
	if (url) {
		const downloaded = await downloadReference(url, input.cwd, ports);
		relativePath = downloaded.relativePath;
		sourceUrl = url;
	}
	const extension = extensionOf(relativePath);
	if (IMAGE_EXTENSION.test(extension)) {
		return {
			kind: "image",
			reference: await analyzeImage(input.cwd, relativePath, extension, ports, sourceUrl),
		};
	}
	if (VIDEO_EXTENSION.test(extension)) {
		if (!ports.command) {
			throw new ReferenceAnalysisError(
				"the host command capability is required to analyze a video reference",
				"reference-ffmpeg-unavailable",
			);
		}
		const breakdown = await runReferenceBreakdown(
			{ command: ports.command, fs: ports.fs },
			input.cwd,
			{
				videoPath: relativePath,
				...(input.sceneThreshold === undefined ? {} : { sceneThreshold: input.sceneThreshold }),
				...(input.maxShots === undefined ? {} : { maxShots: input.maxShots }),
				...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
			},
		);
		return { kind: "video", reference: { ...breakdown, ...(sourceUrl ? { sourceUrl } : {}) } };
	}
	throw new ReferenceAnalysisError(
		`unsupported reference media type: ${relativePath}`,
		"reference-type-unsupported",
		{ path: relativePath },
	);
}

async function downloadReference(
	url: string,
	cwd: string,
	ports: ReferenceAnalysisPorts,
): Promise<{ relativePath: string }> {
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		throw new ReferenceAnalysisError("Invalid reference URL", "reference-url-invalid", { url });
	}
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		throw new ReferenceAnalysisError("Only http and https reference URLs are supported", "reference-url-invalid", {
			url,
		});
	}
	if (!ports.network) {
		throw new ReferenceAnalysisError(
			"network access is not available to download this reference URL",
			"reference-network-unavailable",
		);
	}
	const response = await ports.network.request<string>({
		url: parsed.toString(),
		method: "GET",
		responseType: "base64",
		timeoutMs: 300_000,
	});
	if (!response.ok) {
		throw new ReferenceAnalysisError(
			`reference download returned HTTP ${response.status}`,
			"reference-download-failed",
			{ status: response.status },
		);
	}
	const mimeType = readContentType(response.headers);
	const extension = resolveDownloadedExtension(parsed.pathname, mimeType);
	const directory = ".content-cache";
	const relativePath = `${directory}/reference-${crypto.randomUUID().slice(0, 8)}${extension}`;
	await ports.fs.createDirectory(joinContentPath(cwd, directory)).catch(() => undefined);
	await ports.fs.writeFile(joinContentPath(cwd, relativePath), response.body, "base64");
	return { relativePath };
}

function resolveDownloadedExtension(pathname: string, mimeType: string): string {
	const fromPath = extensionOf(pathname).toLowerCase();
	if (IMAGE_EXTENSION.test(fromPath) || VIDEO_EXTENSION.test(fromPath)) return fromPath;
	const normalizedMime = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
	return (
		IMAGE_MIME_EXTENSIONS[normalizedMime] ??
		VIDEO_MIME_EXTENSIONS[normalizedMime] ??
		".bin"
	);
}

function extensionOf(path: string): string {
	const clean = path.split(/[?#]/)[0] ?? path;
	const slash = Math.max(clean.lastIndexOf("/"), clean.lastIndexOf("\\"));
	const name = slash >= 0 ? clean.slice(slash + 1) : clean;
	const dot = name.lastIndexOf(".");
	return dot > 0 ? name.slice(dot) : "";
}

function readContentType(headers: Record<string, string>): string {
	for (const [key, value] of Object.entries(headers)) {
		if (key.toLowerCase() === "content-type") return value;
	}
	return "";
}

async function analyzeImage(
	cwd: string,
	relativePath: string,
	extension: string,
	ports: ReferenceAnalysisPorts,
	sourceUrl: string | undefined,
): Promise<ImageReferenceAnalysis> {
	const resolved = resolveContentPath(cwd, relativePath);
	const stat = await ports.fs.stat(resolved);
	if (!stat) {
		throw new ReferenceAnalysisError(`reference image not found: ${relativePath}`, "reference-type-unsupported", {
			path: relativePath,
		});
	}
	const binary = await ports.fs.readBinaryFile(resolved);
	let dimensions = await inferImageDimensionsFromBase64(binary.data, binary.mimeType).catch(() => undefined);
	if (!dimensions && ports.command) {
		dimensions = await probeImageDimensions(ports.command, resolved, cwd);
	}
	return {
		kind: "image",
		path: relativePath,
		mimeType: binary.mimeType || mimeTypeForExtension(extension),
		sizeBytes: binary.size,
		...(dimensions ? { width: dimensions.width, height: dimensions.height } : {}),
		...(sourceUrl ? { sourceUrl } : {}),
	};
}

async function probeImageDimensions(
	command: Pick<PluginCommandApi, "spawn">,
	resolvedPath: string,
	cwd: string,
): Promise<{ width: number; height: number } | undefined> {
	try {
		const process = await runLongContentProcess(
			command,
			"ffmpeg",
			["-hide_banner", "-i", resolvedPath, "-f", "null", "-"],
			{ cwd, timeoutMs: 30_000 },
		);
		const match = process.output.match(/(\d{2,5})x(\d{2,5})/);
		if (!match) return undefined;
		const width = Number(match[1]);
		const height = Number(match[2]);
		return width > 0 && height > 0 ? { width, height } : undefined;
	} catch {
		return undefined;
	}
}

function mimeTypeForExtension(extension: string): string {
	const normalized = extension.toLowerCase();
	const match = Object.entries(IMAGE_MIME_EXTENSIONS).find(([, candidate]) => candidate === normalized);
	if (match) return match[0];
	if (normalized === ".png") return "image/png";
	if (normalized === ".jpg" || normalized === ".jpeg") return "image/jpeg";
	if (normalized === ".webp") return "image/webp";
	if (normalized === ".gif") return "image/gif";
	return "application/octet-stream";
}
