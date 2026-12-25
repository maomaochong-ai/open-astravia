import type { ContentNodeKind } from "./types";

const DEFAULT_NODE_PURPOSES: Record<ContentNodeKind, string> = {
	prompt: "Provide reusable instructions for generation nodes.",
	script: "Turn a story beat into a storyboard script with shot cards.",
	"image-generator": "Generate an image from prompt and image references.",
	"video-generator": "Generate a video from prompt and media references.",
	"audio-generator": "Generate speech or audio from a text prompt.",
	"stage3d": "Plan and preview a 3D stage with actors, props and cameras.",
	"editor": "Collect media clips, mix audio, add subtitles and export a finished video.",
	director: "Break a story premise into structured shots and wire the workflow.",
	asset: "Collect reusable image, video, and audio assets.",
	output: "Represent a final workflow deliverable.",
};

export function getDefaultNodePurpose(kind: ContentNodeKind): string {
	return DEFAULT_NODE_PURPOSES[kind];
}

/**
 * Older domain commands stored auto names as `<kind> <n>` (e.g. "image-generator 1"),
 * and an earlier build without the catalog persisted raw keys like "node.kind.script 2".
 * Both forms return the ordinal (0 when no ordinal was stored); `null` means a custom name.
 */
export function parseDefaultKindNodeName(kind: ContentNodeKind, name: string | undefined): number | null {
	const trimmed = name?.trim() ?? "";
	const escaped = kind.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const plain = new RegExp(`^${escaped} (\\d+)$`).exec(trimmed);
	if (plain) return Number(plain[1]);
	const rawKey = new RegExp(`^node\\.kind\\.${escaped}(?: (\\d+))?$`).exec(trimmed);
	if (rawKey) return rawKey[1] ? Number(rawKey[1]) : 0;
	return null;
}
