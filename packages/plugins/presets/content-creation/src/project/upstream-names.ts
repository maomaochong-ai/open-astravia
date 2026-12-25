import type { ContentNodeData, ContentNodeKind, ContentScriptShot, ContentScriptShotLine } from "./types";

/** Upstream OpenTV node types and their plugin `ContentNodeKind` counterparts. */
export type UpstreamNodeType =
	| "text"
	| "image"
	| "video"
	| "audio"
	| "script"
	| "director"
	| "editor"
	| "stage3d"
	| "asset"
	| "output";

const KIND_TO_UPSTREAM_TYPE: Record<ContentNodeKind, UpstreamNodeType> = {
	prompt: "text",
	"image-generator": "image",
	"video-generator": "video",
	"audio-generator": "audio",
	script: "script",
	director: "director",
	editor: "editor",
	stage3d: "stage3d",
	asset: "asset",
	output: "output",
};

const UPSTREAM_TYPE_TO_KIND: Record<UpstreamNodeType, ContentNodeKind> = {
	text: "prompt",
	image: "image-generator",
	video: "video-generator",
	audio: "audio-generator",
	script: "script",
	director: "director",
	editor: "editor",
	stage3d: "stage3d",
	asset: "asset",
	output: "output",
};

export function toUpstreamNodeType(kind: ContentNodeKind): UpstreamNodeType {
	return KIND_TO_UPSTREAM_TYPE[kind];
}

export function fromUpstreamNodeType(type: string): ContentNodeKind | undefined {
	const key = type.trim().toLowerCase();
	if (key in UPSTREAM_TYPE_TO_KIND) return UPSTREAM_TYPE_TO_KIND[key as UpstreamNodeType];
	if (key === "prompt") return "prompt";
	if (key === "image-generator") return "image-generator";
	if (key === "video-generator") return "video-generator";
	if (key === "audio-generator") return "audio-generator";
	return undefined;
}

/** Upstream output port ids (shared/canvas-port-specs.ts) ↔ plugin output port ids. */
const INTERNAL_OUTPUT_BY_UPSTREAM: Record<string, string> = {
	out_text: "text",
	out_image: "image",
	out_video: "video",
	out_audio: "audio",
};

const UPSTREAM_OUTPUT_BY_INTERNAL: Record<string, string> = {
	text: "out_text",
	image: "out_image",
	video: "out_video",
	audio: "out_audio",
};

export function fromUpstreamOutputHandle(handle: string): string {
	return INTERNAL_OUTPUT_BY_UPSTREAM[handle] ?? handle;
}

export function toUpstreamOutputHandle(kind: ContentNodeKind, handle: string): string {
	const mapped = UPSTREAM_OUTPUT_BY_INTERNAL[handle];
	if (!mapped) {
		if (kind === "asset" && handle === "media") return "out_media";
		return handle;
	}
	if (kind === "asset" && handle === "image") return "out_media";
	return mapped;
}

/**
 * Map an upstream port handle onto the plugin's internal handle id.
 * Unknown handles are returned unchanged so validation still rejects them.
 */
export function normalizePortHandle(
	kind: ContentNodeKind,
	side: "source" | "target",
	handle: string | undefined,
): string | undefined {
	if (!handle) return undefined;
	if (side === "source") return fromUpstreamOutputHandle(handle);
	if (handle === "media" && kind === "script") {
		// Legacy plugin script nodes accepted a single `media` input; resolve to any media port.
		return undefined;
	}
	if (kind === "image-generator" && handle === "ref_image") return "reference";
	if (kind === "video-generator") {
		if (handle === "ref_image" || handle === "first_frame") return "image";
	}
	if (kind === "editor" && handle === "ref_image") return "media";
	return handle;
}

export function fromUpstreamModelField(record: {
	modelKey?: unknown;
	model?: unknown;
}): string | undefined {
	const modelKey = typeof record.modelKey === "string" ? record.modelKey.trim() : "";
	if (modelKey) return modelKey;
	const model = typeof record.model === "string" ? record.model.trim() : "";
	return model || undefined;
}

export function toUpstreamModelField(modelKey: string | undefined): string | undefined {
	const trimmed = modelKey?.trim();
	return trimmed ? trimmed : undefined;
}

function asString(value: unknown): string {
	return typeof value === "string" ? value.trim() : "";
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Normalize an upstream `ScriptShot` record (template import / document migration). */
export function fromUpstreamScriptShot(raw: unknown, index: number): ContentScriptShot | undefined {
	if (!isRecord(raw)) return undefined;
	const lines: ContentScriptShotLine[] | undefined = Array.isArray(raw.lines)
		? raw.lines.flatMap((line) => {
				if (!isRecord(line)) return [];
				const text = asString(line.text);
				if (!text) return [];
				const startSec = typeof line.startSec === "number" ? line.startSec : 0;
				const endSec = typeof line.endSec === "number" ? line.endSec : startSec;
				return [
					{
						speakerName: asString(line.speakerName) || asString(line.speaker),
						text,
						startSec,
						endSec,
					},
				];
			})
		: undefined;
	const characters = Array.isArray(raw.characters)
		? raw.characters.map((item) => asString(item)).filter(Boolean)
		: undefined;
	const handoff =
		raw.handoff === "continue" || raw.handoff === "reverse" || raw.handoff === "reset"
			? raw.handoff
			: undefined;
	const shot: ContentScriptShot = {
		id: asString(raw.id) || `shot-${index + 1}`,
		index: typeof raw.index === "number" ? raw.index : index + 1,
		title: asString(raw.title) || `Shot ${index + 1}`,
		scene: asString(raw.scene),
		...(asString(raw.camera) ? { camera: asString(raw.camera) } : {}),
		...(asString(raw.lighting) ? { lighting: asString(raw.lighting) } : {}),
		...(characters && characters.length > 0 ? { characters } : {}),
		visualPrompt: asString(raw.visualPrompt),
		...(asString(raw.motionPrompt) ? { motionPrompt: asString(raw.motionPrompt) } : {}),
		...(asString(raw.dialogue) ? { dialogue: asString(raw.dialogue) } : {}),
		...(asString(raw.sfxPrompt) ? { sfxPrompt: asString(raw.sfxPrompt) } : {}),
		durationSec: typeof raw.durationSec === "number" ? raw.durationSec : 5,
		...(handoff ? { handoff } : {}),
		...(asString(raw.sceneId) ? { sceneId: asString(raw.sceneId) } : {}),
		...(lines && lines.length > 0 ? { lines } : {}),
		...(asString(raw.imageNodeId) ? { imageNodeId: asString(raw.imageNodeId) } : {}),
		...(asString(raw.videoNodeId) ? { videoNodeId: asString(raw.videoNodeId) } : {}),
		...(asString(raw.audioNodeId) ? { audioNodeId: asString(raw.audioNodeId) } : {}),
		...(asString(raw.promptNodeId) ? { promptNodeId: asString(raw.promptNodeId) } : {}),
	};
	return shot;
}

/** Serialize a plugin shot back to the upstream `ScriptShot` field set. */
export function toUpstreamScriptShot(shot: ContentScriptShot): Record<string, unknown> {
	return {
		id: shot.id,
		index: shot.index,
		title: shot.title,
		scene: shot.scene,
		...(shot.camera ? { camera: shot.camera } : {}),
		...(shot.lighting ? { lighting: shot.lighting } : {}),
		...(shot.characters?.length ? { characters: [...shot.characters] } : {}),
		visualPrompt: shot.visualPrompt,
		...(shot.motionPrompt ? { motionPrompt: shot.motionPrompt } : {}),
		...(shot.dialogue ? { dialogue: shot.dialogue } : {}),
		...(shot.sfxPrompt ? { sfxPrompt: shot.sfxPrompt } : {}),
		durationSec: shot.durationSec,
		...(shot.handoff ? { handoff: shot.handoff } : {}),
		...(shot.sceneId ? { sceneId: shot.sceneId } : {}),
		...(shot.lines?.length ? { lines: shot.lines.map((line) => ({ ...line })) } : {}),
		...(shot.imageNodeId ? { imageNodeId: shot.imageNodeId } : {}),
		...(shot.videoNodeId ? { videoNodeId: shot.videoNodeId } : {}),
		...(shot.audioNodeId ? { audioNodeId: shot.audioNodeId } : {}),
	};
}

/** Normalize upstream node data names (`model` → `modelKey`, upstream shots) on import. */
export function normalizeImportedNodeData(
	kind: ContentNodeKind,
	raw: Readonly<Record<string, unknown>>,
): Partial<ContentNodeData> {
	const patch: Partial<ContentNodeData> = {};
	const textLike = kind === "prompt" || kind === "script" || kind === "director";
	if (textLike) {
		const modelKey = fromUpstreamModelField(raw);
		if (modelKey) patch.modelKey = modelKey;
	}
	if (Array.isArray(raw.scriptShots)) {
		const shots = raw.scriptShots
			.map((shot, index) => fromUpstreamScriptShot(shot, index))
			.filter((shot): shot is ContentScriptShot => Boolean(shot));
		if (shots.length > 0) patch.scriptShots = shots;
	}
	return patch;
}
