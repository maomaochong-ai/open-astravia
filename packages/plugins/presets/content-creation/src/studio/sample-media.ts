import type { RemakeProjectMedia } from "../remake/remake-project";
import {
	bytesToBase64,
	type TemplateMediaImportFile,
	type TemplateMediaImporter,
} from "./featured-template-apply";
import { FEATURED_CANVAS_CASES } from "./featured-cases";
import { templateMediaSetFor, type TemplateMediaKind, type TemplateMediaSet } from "./template-media";
import type { StudioSample } from "./sample-workflows";

type FetchLike = (input: string) => Promise<Response>;

function extensionOf(url: string): string {
	const clean = url.split(/[?#]/)[0] ?? url;
	return /\.([a-zA-Z0-9]+)$/.exec(clean)?.[1]?.toLowerCase() ?? "";
}

function mimeTypeFor(url: string, kind: TemplateMediaKind): string {
	const ext = extensionOf(url);
	if (ext === "webp") return "image/webp";
	if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
	if (ext === "png") return "image/png";
	if (ext === "mp4") return "video/mp4";
	if (ext === "webm") return "video/webm";
	if (ext === "mov") return "video/quicktime";
	if (kind === "image") return "image/webp";
	if (kind === "video") return "video/mp4";
	return "audio/wav";
}

function fallbackFileName(url: string, kind: TemplateMediaKind, fallback: string): string {
	const clean = url.split(/[?#]/)[0] ?? url;
	const base = clean.split("/").pop() ?? "";
	if (/\.[a-z0-9]+$/i.test(base)) return base;
	const ext = kind === "image" ? "webp" : kind === "video" ? "mp4" : "wav";
	return `${fallback}.${ext}`;
}

function mediaSetForSample(sample: StudioSample): TemplateMediaSet {
	const featured = FEATURED_CANVAS_CASES.find(
		(item) => item.remakeSampleId === sample.id || item.remakeSampleId === `sample-${sample.id}`,
	);
	if (featured) return templateMediaSetFor(featured);
	const images = [sample.coverUrl, ...(sample.shotUrls ?? [])].filter((url): url is string => Boolean(url));
	return {
		images,
		videos: sample.videoUrl ? [sample.videoUrl] : [],
		voices: [],
		...(sample.videoUrl ? { final: sample.videoUrl } : {}),
	};
}

/**
 * Import the sample workflow's upstream media (node stills, shot videos, final cut) into project
 * assets and map them onto the Remake plan nodes so canvas cards show real covers.
 * Returns undefined when the media cannot be fetched; the plan still applies without covers.
 */
export async function importSampleWorkflowMedia(
	importer: TemplateMediaImporter,
	cwd: string | null,
	sample: StudioSample,
	fetchImpl: FetchLike = (input) => fetch(input),
): Promise<RemakeProjectMedia | undefined> {
	const mediaSet = mediaSetForSample(sample);
	const specs = new Map<string, { name: string; kind: TemplateMediaKind; mimeType: string }>();
	const usedNames = new Set<string>();
	const register = (url: string | undefined, kind: TemplateMediaKind, fallback: string) => {
		if (!url || specs.has(url)) return;
		let name = fallbackFileName(url, kind, fallback);
		if (usedNames.has(name)) {
			const dot = name.lastIndexOf(".");
			const stem = dot > 0 ? name.slice(0, dot) : name;
			const ext = dot > 0 ? name.slice(dot) : "";
			let index = 2;
			while (usedNames.has(`${stem}-${index}${ext}`)) index += 1;
			name = `${stem}-${index}${ext}`;
		}
		usedNames.add(name);
		specs.set(url, { name, kind, mimeType: mimeTypeFor(url, kind) });
	};
	mediaSet.images.forEach((url, index) => register(url, "image", `sample-${sample.id}-image-${index + 1}`));
	mediaSet.videos.forEach((url, index) => register(url, "video", `sample-${sample.id}-video-${index + 1}`));
	register(mediaSet.final, "video", `sample-${sample.id}-final`);

	try {
		const files: TemplateMediaImportFile[] = [];
		for (const [url, spec] of specs) {
			const response = await fetchImpl(url);
			if (!response.ok) throw new Error(`Failed to fetch sample media: ${url}`);
			const buffer = await response.arrayBuffer();
			files.push({ ...spec, dataBase64: bytesToBase64(new Uint8Array(buffer)) });
		}
		if (files.length === 0) return undefined;
		const idByName = await importer.importTemplateMediaAssets(cwd, files);
		const idFor = (url: string | undefined) => {
			const name = url ? specs.get(url)?.name : undefined;
			return name ? idByName[name] : undefined;
		};
		const images = mediaSet.images.map(idFor).filter((id): id is string => Boolean(id));
		const videos = mediaSet.videos.map(idFor).filter((id): id is string => Boolean(id));
		const finalId = idFor(mediaSet.final) ?? videos[0];
		if (images.length === 0 && videos.length === 0 && !finalId) return undefined;
		return {
			...(images.length > 0 ? { characterImages: images, sceneImages: images } : {}),
			...(videos.length > 0 ? { shotVideos: videos } : {}),
			...(finalId ? { outputVideo: finalId } : {}),
		};
	} catch {
		return undefined;
	}
}
