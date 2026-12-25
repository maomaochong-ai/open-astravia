import type { ContentNodeData, ContentNodeKind } from "../project/types";
import { contentPromptTextFromData } from "./prompt-document";

export interface ContentNodeSize {
	width: number;
	height: number;
}

export interface ContentMediaSize {
	readonly width: number;
	readonly height: number;
}

/** Upstream `shared/media-node-layout.ts` anchor widths (height derived from the ratio). */
const MEDIA_NODE_WIDTHS: Record<string, number> = {
	"21:9": 368,
	"2.39:1": 368,
	"16:9": 344,
	"3:2": 328,
	"4:3": 312,
	"1:1": 280,
	"3:4": 256,
	"2:3": 248,
	"9:16": 236,
};
const DEFAULT_MEDIA_RATIO = 16 / 10;
const DEFAULT_MEDIA_WIDTH = 288;
const MIN_PORTRAIT_WIDTH = 216;
const MAX_LANDSCAPE_WIDTH = 368;
const MIN_EXTREME_PORTRAIT_WIDTH = 160;
const MAX_PORTRAIT_STAGE_HEIGHT = 560;
const WIDTH_ANCHORS: ReadonlyArray<readonly [number, number]> = [
	[9 / 16, 236],
	[3 / 4, 256],
	[1, 280],
	[4 / 3, 312],
	[16 / 9, 344],
];

const DEFAULT_NODE_SIZES: Record<ContentNodeKind, ContentNodeSize> = {
	prompt: { width: 380, height: 248 },
	script: { width: 440, height: 320 },
	"image-generator": { width: DEFAULT_MEDIA_WIDTH, height: 180 },
	"video-generator": { width: DEFAULT_MEDIA_WIDTH, height: 180 },
	"audio-generator": { width: 400, height: 248 },
	stage3d: { width: 380, height: 248 },
	editor: { width: 460, height: 300 },
	director: { width: 440, height: 300 },
	asset: { width: 360, height: 240 },
	output: { width: 280, height: 150 },
};

const EMPTY_NODE_SIZES: Partial<Record<ContentNodeKind, ContentNodeSize>> = {
	prompt: { width: 292, height: 248 },
	script: { width: 292, height: 248 },
	"audio-generator": { width: 292, height: 248 },
	"video-generator": { width: 320, height: 320 },
	"image-generator": { width: 420, height: 263 },
	editor: { width: 400, height: 260 },
	stage3d: { width: 380, height: 248 },
	director: { width: 440, height: 300 },
	asset: { width: 360, height: 240 },
	output: { width: 280, height: 150 },
};

/** Upstream `getNodeWidthForAspect`: anchor width for a produced asset's width/height ratio. */
export function getMediaNodeWidthForAspect(width: number, height: number): number {
	if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
		return DEFAULT_MEDIA_WIDTH;
	}
	const ratio = width / height;
	const first = WIDTH_ANCHORS[0]!;
	const last = WIDTH_ANCHORS[WIDTH_ANCHORS.length - 1]!;
	let resolved: number;
	if (ratio <= first[0]) {
		resolved = Math.max(MIN_PORTRAIT_WIDTH, Math.round(first[1] - (first[0] - ratio) * 110));
	} else if (ratio >= last[0]) {
		resolved = Math.min(MAX_LANDSCAPE_WIDTH, Math.round(last[1] + (ratio - last[0]) * 36));
	} else {
		resolved = first[1];
		for (let index = 0; index < WIDTH_ANCHORS.length - 1; index += 1) {
			const [r0, w0] = WIDTH_ANCHORS[index]!;
			const [r1, w1] = WIDTH_ANCHORS[index + 1]!;
			if (ratio >= r0 && ratio <= r1) {
				resolved = Math.round(w0 + ((ratio - r0) / (r1 - r0)) * (w1 - w0));
				break;
			}
		}
	}
	if (resolved / ratio > MAX_PORTRAIT_STAGE_HEIGHT) {
		resolved = Math.max(MIN_EXTREME_PORTRAIT_WIDTH, Math.round(MAX_PORTRAIT_STAGE_HEIGHT * ratio));
	}
	return resolved;
}

export function parseContentAspectRatio(value: string | undefined): number | null {
	if (!value) return null;
	const match = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(value.trim());
	if (!match) return null;
	const width = Number(match[1]);
	const height = Number(match[2]);
	if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
	return width / height;
}

export function getContentNodeSize(
	kind: ContentNodeKind,
	aspectRatio?: string,
	media?: ContentMediaSize | null,
): ContentNodeSize {
	const mediaSized = kind === "image-generator" || kind === "video-generator" || kind === "editor";
	const hasMediaDimensions = Boolean(
		media && Number.isFinite(media.width) && Number.isFinite(media.height) && media.width > 0 && media.height > 0,
	);
	// Editor keeps its fixed default card only when neither media nor an aspect ratio is known.
	if (mediaSized && (kind !== "editor" || hasMediaDimensions || Boolean(aspectRatio?.trim()))) {
		if (hasMediaDimensions && media) {
			// Match the produced asset ratio (upstream resolveMediaStageLayout) so the stage fills the card.
			const width = getMediaNodeWidthForAspect(media.width, media.height);
			const ratio = media.width / media.height;
			const boundedRatio =
				width / ratio > MAX_PORTRAIT_STAGE_HEIGHT
					? MIN_EXTREME_PORTRAIT_WIDTH / MAX_PORTRAIT_STAGE_HEIGHT
					: ratio;
			return { width, height: Math.round(width / boundedRatio) };
		}
		const normalized = aspectRatio?.trim();
		const anchorWidth = normalized ? MEDIA_NODE_WIDTHS[normalized] : undefined;
		const width = anchorWidth ?? DEFAULT_MEDIA_WIDTH;
		const ratio = parseContentAspectRatio(normalized) ?? DEFAULT_MEDIA_RATIO;
		return { width, height: Math.round(width / ratio) };
	}
	return { ...DEFAULT_NODE_SIZES[kind] };
}

/** Default card sizes for nodes that render an empty state instead of media. */
export function getContentNodeEmptySize(kind: ContentNodeKind, aspectRatio?: string): ContentNodeSize {
	const empty = EMPTY_NODE_SIZES[kind];
	return empty ? { ...empty } : getContentNodeSize(kind, aspectRatio);
}

export function isContentNodeEmpty(kind: ContentNodeKind, data: Partial<ContentNodeData>): boolean {
	if (kind === "prompt") return !contentPromptTextFromData(data as ContentNodeData);
	if (kind === "script") {
		return (
			!contentPromptTextFromData(data as ContentNodeData) &&
			!(data.outputText?.trim()) &&
			(data.scriptShots?.length ?? 0) === 0
		);
	}
	if (
		kind === "image-generator" ||
		kind === "video-generator" ||
		kind === "audio-generator" ||
		kind === "editor"
	) {
		return !data.assetId && (data.assetIds?.length ?? 0) === 0;
	}
	return false;
}
