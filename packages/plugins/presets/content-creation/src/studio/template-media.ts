import { TEMPLATE_MEDIA_ASSETS } from "../assets/template-media";
import { UPSTREAM_COVERS, UPSTREAM_STILLS } from "../assets/preview-assets";
import cyberChanganSample from "../assets/samples/cyber-changan.mp4";
import midnightTrainSample from "../assets/samples/midnight-train.mp4";
import neonRainSample from "../assets/samples/neon-rain.mp4";
import type { CanvasEdge, CanvasNode, FeaturedCanvasCase } from "./featured-cases";

export interface TemplateMediaSet {
	readonly images: readonly string[];
	readonly videos: readonly string[];
	readonly voices: readonly string[];
	readonly final?: string;
}

export type TemplateMediaKind = "image" | "video" | "audio";

export interface AssignedTemplateMedia {
	readonly url: string;
	readonly kind: TemplateMediaKind;
	readonly mimeType: string;
	readonly name: string;
	readonly posterUrl?: string;
	/** Keep the URL as a streamed remote asset instead of downloading and storing a blob. */
	readonly remote?: boolean;
}

const MIME_BY_EXTENSION: Record<string, string> = {
	webp: "image/webp",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	png: "image/png",
	gif: "image/gif",
	svg: "image/svg+xml",
	mp4: "video/mp4",
	webm: "video/webm",
	mov: "video/quicktime",
	wav: "audio/wav",
	mp3: "audio/mpeg",
	ogg: "audio/ogg",
	m4a: "audio/mp4",
};

const KNOWN_MEDIA_NAMES: Record<string, string> = (() => {
	const map: Record<string, string> = {};
	for (const asset of Object.values(TEMPLATE_MEDIA_ASSETS)) {
		map[asset.url] = asset.name;
	}
	map[neonRainSample] = "neon-rain.mp4";
	map[cyberChanganSample] = "cyber-changan.mp4";
	map[midnightTrainSample] = "midnight-train.mp4";
	return map;
})();

function extensionOf(url: string): string {
	const clean = url.split(/[?#]/)[0] ?? url;
	const match = /\.([a-zA-Z0-9]+)$/.exec(clean);
	return match?.[1]?.toLowerCase() ?? "";
}

function mimeTypeFor(url: string, kind: TemplateMediaKind): string {
	const ext = extensionOf(url);
	if (ext && MIME_BY_EXTENSION[ext]) return MIME_BY_EXTENSION[ext];
	if (kind === "image") return "image/webp";
	if (kind === "video") return "video/mp4";
	return "audio/wav";
}

function fileNameFor(url: string, kind: TemplateMediaKind, fallback: string): string {
	const known = KNOWN_MEDIA_NAMES[url];
	if (known) return known;
	const clean = url.split(/[?#]/)[0] ?? url;
	const base = clean.split("/").pop();
	if (base && /\.[a-z0-9]+$/i.test(base)) return base;
	const ext = kind === "image" ? "webp" : kind === "video" ? "mp4" : "wav";
	return `${fallback}.${ext}`;
}

function makeMedia(
	url: string,
	kind: TemplateMediaKind,
	fallbackName: string,
	posterUrl?: string,
): AssignedTemplateMedia {
	return {
		url,
		kind,
		mimeType: mimeTypeFor(url, kind),
		name: fileNameFor(url, kind, fallbackName),
		...(posterUrl ? { posterUrl } : {}),
	};
}

/**
 * image → images cycle, video → videos cycle (poster = first image), audio → voices cycle,
 * editor → final cut. Prompt-like nodes receive no media.
 */
export function assignTemplateMedia(
	graph: { nodes: readonly CanvasNode[]; edges?: readonly CanvasEdge[] },
	mediaSet: TemplateMediaSet,
): Map<string, AssignedTemplateMedia> {
	const assigned = new Map<string, AssignedTemplateMedia>();
	let imageIndex = 0;
	let videoIndex = 0;
	let voiceIndex = 0;
	const firstImage = mediaSet.images[0];
	let remoteIndex = 0;
	for (const node of graph.nodes) {
		const data = node.data ?? {};
		const remoteUrl = typeof data.mediaUrl === "string" ? data.mediaUrl.trim() : "";
		if (remoteUrl) {
			const declaredKind = data.mediaKind;
			const kind: TemplateMediaKind =
				declaredKind === "image" || declaredKind === "video" || declaredKind === "audio"
					? declaredKind
					: node.type.toLowerCase() === "video"
						? "video"
						: node.type.toLowerCase() === "audio"
							? "audio"
							: "image";
			remoteIndex += 1;
			const urlPath = remoteUrl.split(/[?#]/)[0] ?? remoteUrl;
			const base = urlPath.split("/").pop() || `template-node-${remoteIndex}`;
			const cleanBase = /\.[a-z0-9]+$/i.test(base) ? base : `${base}.${kind === "image" ? "webp" : kind === "video" ? "mp4" : "mp3"}`;
			const mimeType =
				typeof data.mediaMimeType === "string" && data.mediaMimeType.trim()
					? data.mediaMimeType.trim()
					: mimeTypeFor(remoteUrl, kind);
			assigned.set(node.id, {
				url: remoteUrl,
				kind,
				mimeType,
				name: typeof data.mediaName === "string" && data.mediaName.trim() ? data.mediaName.trim() : cleanBase,
				remote: true,
			});
			continue;
		}
		const type = node.type.toLowerCase();
		if (type === "image") {
			if (mediaSet.images.length === 0) continue;
			const url = mediaSet.images[imageIndex % mediaSet.images.length]!;
			assigned.set(node.id, makeMedia(url, "image", `node-${imageIndex + 1}-image`));
			imageIndex += 1;
		} else if (type === "video") {
			if (mediaSet.videos.length === 0) continue;
			const url = mediaSet.videos[videoIndex % mediaSet.videos.length]!;
			assigned.set(node.id, makeMedia(url, "video", `node-${videoIndex + 1}-video`, firstImage));
			videoIndex += 1;
		} else if (type === "audio") {
			if (mediaSet.voices.length === 0) continue;
			const url = mediaSet.voices[voiceIndex % mediaSet.voices.length]!;
			assigned.set(node.id, makeMedia(url, "audio", `node-${voiceIndex + 1}-voice`));
			voiceIndex += 1;
		} else if (type === "editor") {
			if (!mediaSet.final) continue;
			assigned.set(node.id, makeMedia(mediaSet.final, "video", "final-cut"));
		}
	}
	return assigned;
}

const NEON_RAIN_MEDIA: TemplateMediaSet = {
	images: [TEMPLATE_MEDIA_ASSETS.neonRainImage1.url, TEMPLATE_MEDIA_ASSETS.neonRainImage2.url],
	videos: [TEMPLATE_MEDIA_ASSETS.neonRainVideo1.url, TEMPLATE_MEDIA_ASSETS.neonRainVideo2.url],
	voices: [TEMPLATE_MEDIA_ASSETS.neonRainVoice.url],
	final: neonRainSample,
};

const CYBER_CHANGAN_MEDIA: TemplateMediaSet = {
	images: [TEMPLATE_MEDIA_ASSETS.cyberChanganImage1.url, TEMPLATE_MEDIA_ASSETS.cyberChanganImage2.url],
	videos: [TEMPLATE_MEDIA_ASSETS.cyberChanganVideo1.url, TEMPLATE_MEDIA_ASSETS.cyberChanganVideo2.url],
	voices: [TEMPLATE_MEDIA_ASSETS.cyberChanganVoice.url],
	final: cyberChanganSample,
};

const ALL_SAMPLES = [neonRainSample, cyberChanganSample, midnightTrainSample] as const;
const ALL_VOICES = [TEMPLATE_MEDIA_ASSETS.neonRainVoice.url, TEMPLATE_MEDIA_ASSETS.cyberChanganVoice.url] as const;

function rotated<T>(items: readonly T[], start: number): T[] {
	if (items.length === 0) return [];
	return items.map((_, index) => items[(index + start) % items.length]!);
}

function placeholderMediaSet(
	item: FeaturedCanvasCase,
	rotation: number,
): TemplateMediaSet {
	const key = item.id.replace(/^case-/, "");
	const images = [
		UPSTREAM_STILLS[key as keyof typeof UPSTREAM_STILLS],
		UPSTREAM_COVERS[key as keyof typeof UPSTREAM_COVERS],
	].filter((value): value is string => Boolean(value));
	const videos = rotated(ALL_SAMPLES, rotation % ALL_SAMPLES.length);
	const voices = rotated(ALL_VOICES, rotation % ALL_VOICES.length);
	return {
		images: images.length > 0 ? images : item.coverImage ? [item.coverImage] : [],
		videos,
		voices,
		...(videos[0] ? { final: videos[0] } : {}),
	};
}

const EMPTY_MEDIA_SET: TemplateMediaSet = { images: [], videos: [], voices: [] };

export function templateMediaSetFor(item: FeaturedCanvasCase): TemplateMediaSet {
	if (item.graphMedia) return EMPTY_MEDIA_SET;
	switch (item.id) {
		case "case-neon-rain":
			return NEON_RAIN_MEDIA;
		case "case-cyber-changan":
			return CYBER_CHANGAN_MEDIA;
		case "case-midnight-call": {
			const images = [
				UPSTREAM_COVERS["midnight-call"],
				UPSTREAM_STILLS["midnight-call"],
			].filter((value): value is string => Boolean(value));
			return {
				images,
				videos: [midnightTrainSample],
				voices: [TEMPLATE_MEDIA_ASSETS.neonRainVoice.url],
				final: midnightTrainSample,
			};
		}
		case "case-xianxia-sword": {
			const images = [
				UPSTREAM_STILLS["xianxia-sword"],
				UPSTREAM_COVERS["xianxia-sword"],
			].filter((value): value is string => Boolean(value));
			return {
				images,
				videos: [
					TEMPLATE_MEDIA_ASSETS.cyberChanganVideo1.url,
					TEMPLATE_MEDIA_ASSETS.cyberChanganVideo2.url,
				],
				voices: [TEMPLATE_MEDIA_ASSETS.cyberChanganVoice.url],
				final: cyberChanganSample,
			};
		}
		case "case-twist-revenge":
			return placeholderMediaSet(item, 0);
		case "case-mecha-wasteland":
			return placeholderMediaSet(item, 1);
		case "case-ab-compare":
			return placeholderMediaSet(item, 2);
		case "case-digital-lipsync":
			return placeholderMediaSet(item, 3);
		default:
			return placeholderMediaSet(item, 0);
	}
}
