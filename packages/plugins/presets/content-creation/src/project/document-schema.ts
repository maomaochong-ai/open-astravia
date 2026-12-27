import { Type, type Static, type TProperties } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import { CONTENT_CREATION_FORMAT, CONTENT_CREATION_SCHEMA_VERSION } from "./types";

function StrictObject<T extends TProperties>(properties: T) {
	return Type.Object(properties, { additionalProperties: false });
}

const PromptSegmentSchema = Type.Union([
	StrictObject({ type: Type.Literal("text"), value: Type.String() }),
	StrictObject({
		type: Type.Literal("asset-reference"),
		assetId: Type.String(),
		role: Type.String(),
	}),
	StrictObject({
		type: Type.Literal("node-output-reference"),
		nodeId: Type.String(),
		output: Type.Literal("prompt"),
	}),
]);

const PromptContentSchema = StrictObject({
	versions: StrictObject({
		original: StrictObject({ segments: Type.Array(PromptSegmentSchema) }),
		optimized: Type.Optional(
			StrictObject({
				text: Type.String(),
				model: Type.String(),
				createdAt: Type.String(),
			}),
		),
	}),
	activeVersion: Type.Union([Type.Literal("original"), Type.Literal("optimized")]),
});

const NodeOutputSourceSchema = StrictObject({
	fromNode: Type.String(),
	output: Type.Union([
		Type.Literal("prompt"),
		Type.Literal("image"),
		Type.Literal("video"),
		Type.Literal("audio"),
		Type.Literal("media-collection"),
		Type.Literal("deliverable"),
	]),
});

const MediaInputSchema = StrictObject({
	fromNode: Type.Optional(Type.String()),
	output: Type.Optional(
		Type.Union([
			Type.Literal("image"),
			Type.Literal("video"),
			Type.Literal("audio"),
			Type.Literal("media-collection"),
		]),
	),
	assetIds: Type.Array(Type.String()),
	role: Type.String(),
});

const ScriptShotLineSchema = StrictObject({
	speakerName: Type.String(),
	text: Type.String(),
	startSec: Type.Number(),
	endSec: Type.Number(),
});

const ScriptShotSchema = StrictObject({
	id: Type.String(),
	index: Type.Number(),
	title: Type.String(),
	scene: Type.String(),
	camera: Type.Optional(Type.String()),
	lighting: Type.Optional(Type.String()),
	characters: Type.Optional(Type.Array(Type.String())),
	visualPrompt: Type.String(),
	motionPrompt: Type.Optional(Type.String()),
	dialogue: Type.Optional(Type.String()),
	sfxPrompt: Type.Optional(Type.String()),
	durationSec: Type.Number(),
	handoff: Type.Optional(
		Type.Union([Type.Literal("continue"), Type.Literal("reverse"), Type.Literal("reset")]),
	),
	sceneId: Type.Optional(Type.String()),
	lines: Type.Optional(Type.Array(ScriptShotLineSchema)),
	imageNodeId: Type.Optional(Type.String()),
	videoNodeId: Type.Optional(Type.String()),
	audioNodeId: Type.Optional(Type.String()),
	promptNodeId: Type.Optional(Type.String()),
});

const GenerationModelSchema = Type.Union([
	StrictObject({ selection: Type.Literal("automatic") }),
	StrictObject({
		selection: Type.Literal("specific"),
		providerId: Type.String(),
		modelId: Type.String(),
		modeId: Type.Optional(Type.String()),
	}),
]);

const GenerationResultSchema = Type.Union([
	StrictObject({ state: Type.Literal("not-generated") }),
	StrictObject({ state: Type.Literal("available"), assetId: Type.String() }),
]);

const NodeCommon = {
	id: Type.String(),
	name: Type.String(),
	purpose: Type.String(),
};

export const WorkflowNodeSchema = Type.Union([
	StrictObject({
		...NodeCommon,
		type: Type.Literal("prompt"),
		content: PromptContentSchema,
		inputs: StrictObject({
			promptSources: Type.Optional(Type.Array(NodeOutputSourceSchema)),
			mediaSources: Type.Array(MediaInputSchema),
		}),
		modelKey: Type.Optional(Type.String()),
		model: Type.Optional(Type.String()),
		produces: StrictObject({ type: Type.Literal("prompt") }),
	}),
	StrictObject({
		...NodeCommon,
		type: Type.Literal("script"),
		content: PromptContentSchema,
		inputs: StrictObject({
			promptSources: Type.Array(NodeOutputSourceSchema),
			mediaSources: Type.Array(MediaInputSchema),
		}),
		scriptShots: Type.Optional(Type.Array(ScriptShotSchema)),
		outputText: Type.Optional(Type.String()),
		modelKey: Type.Optional(Type.String()),
		model: Type.Optional(Type.String()),
		errorMessage: Type.Optional(Type.String()),
		produces: StrictObject({ type: Type.Literal("prompt") }),
	}),
	StrictObject({
		...NodeCommon,
		type: Type.Literal("director"),
		content: PromptContentSchema,
		inputs: StrictObject({
			promptSources: Type.Array(NodeOutputSourceSchema),
			mediaSources: Type.Array(MediaInputSchema),
		}),
		scriptShots: Type.Optional(Type.Array(ScriptShotSchema)),
		autoCreateWorkflow: Type.Optional(Type.Boolean()),
		outputText: Type.Optional(Type.String()),
		modelKey: Type.Optional(Type.String()),
		model: Type.Optional(Type.String()),
		errorMessage: Type.Optional(Type.String()),
		produces: StrictObject({ type: Type.Literal("prompt") }),
	}),
	StrictObject({
		...NodeCommon,
		type: Type.Literal("image-generator"),
		content: PromptContentSchema,
		inputs: StrictObject({
			promptSources: Type.Array(NodeOutputSourceSchema),
			referenceImages: Type.Array(MediaInputSchema),
		}),
		generation: StrictObject({
			model: GenerationModelSchema,
			aspectRatio: Type.Optional(Type.String()),
			quality: Type.Optional(Type.String()),
		}),
		produces: StrictObject({ type: Type.Literal("image") }),
		result: GenerationResultSchema,
	}),
	StrictObject({
		...NodeCommon,
		type: Type.Literal("video-generator"),
		content: PromptContentSchema,
		inputs: StrictObject({
			promptSources: Type.Array(NodeOutputSourceSchema),
			mediaSources: Type.Array(MediaInputSchema),
		}),
		generation: StrictObject({
			model: GenerationModelSchema,
			aspectRatio: Type.Optional(Type.String()),
			durationSeconds: Type.Optional(Type.Number()),
			resolution: Type.Optional(Type.String()),
		}),
		produces: StrictObject({ type: Type.Literal("video") }),
		result: GenerationResultSchema,
	}),
	StrictObject({
		...NodeCommon,
		type: Type.Literal("audio-generator"),
		content: PromptContentSchema,
		inputs: StrictObject({
			promptSources: Type.Array(NodeOutputSourceSchema),
			mediaSources: Type.Array(MediaInputSchema),
		}),
		generation: StrictObject({
			model: GenerationModelSchema,
			voice: Type.Optional(Type.String()),
		}),
		produces: StrictObject({ type: Type.Literal("audio") }),
		result: GenerationResultSchema,
	}),
	StrictObject({
		...NodeCommon,
		type: Type.Literal("stage3d"),
		content: PromptContentSchema,
		inputs: StrictObject({
			promptSources: Type.Array(NodeOutputSourceSchema),
			mediaSources: Type.Array(MediaInputSchema),
		}),
		stage: Type.Optional(Type.Unknown()),
		produces: StrictObject({ type: Type.Literal("image") }),
		result: GenerationResultSchema,
	}),
	StrictObject({
		...NodeCommon,
		type: Type.Literal("editor"),
		content: PromptContentSchema,
		inputs: StrictObject({
			promptSources: Type.Array(NodeOutputSourceSchema),
			mediaSources: Type.Array(MediaInputSchema),
		}),
		produces: StrictObject({ type: Type.Literal("video") }),
		result: GenerationResultSchema,
		aspectRatio: Type.Optional(Type.String()),
	}),
	StrictObject({
		...NodeCommon,
		type: Type.Literal("asset"),
		assets: Type.Array(Type.String()),
		produces: StrictObject({ type: Type.Literal("media-collection") }),
	}),
	StrictObject({
		...NodeCommon,
		type: Type.Literal("output"),
		inputs: StrictObject({ contentSources: Type.Array(NodeOutputSourceSchema) }),
		produces: StrictObject({ type: Type.Literal("deliverable") }),
		result: GenerationResultSchema,
	}),
]);

export const AssetSchema = StrictObject({
	id: Type.String(),
	name: Type.String(),
	type: Type.Union([Type.Literal("image"), Type.Literal("video"), Type.Literal("audio")]),
	source: Type.Union([
		StrictObject({ storage: Type.Literal("managed"), blobId: Type.String() }),
		StrictObject({ storage: Type.Literal("workspace"), path: Type.String() }),
		StrictObject({ storage: Type.Literal("remote"), url: Type.String() }),
	]),
	origin: Type.Union([
		StrictObject({ type: Type.Literal("user-imported") }),
		StrictObject({ type: Type.Literal("generated"), byNode: Type.String() }),
	]),
	metadata: StrictObject({
		mimeType: Type.String(),
		width: Type.Optional(Type.Number()),
		height: Type.Optional(Type.Number()),
		durationSeconds: Type.Optional(Type.Number()),
	}),
	createdAt: Type.String(),
});

const TimelineClipSchema = StrictObject({
	id: Type.String(),
	trackId: Type.String(),
	sourceNodeId: Type.Optional(Type.String()),
	assetId: Type.Optional(Type.String()),
	start: Type.Number(),
	duration: Type.Number(),
	sourceIn: Type.Number(),
	speed: Type.Number(),
	volume: Type.Optional(Type.Number()),
	muted: Type.Optional(Type.Boolean()),
	brightness: Type.Optional(Type.Number()),
	contrast: Type.Optional(Type.Number()),
	saturation: Type.Optional(Type.Number()),
	transition: Type.Optional(Type.Union([Type.Literal("none"), Type.Literal("fade"), Type.Literal("dissolve"), Type.Literal("wipe")])),
	transitionDuration: Type.Optional(Type.Number()),
});

const TimelineSubtitlePresetSchema = Type.Union([
	Type.Literal("classic"),
	Type.Literal("cinema"),
	Type.Literal("vivid"),
]);

const TimelineSubtitleCueSchema = StrictObject({
	id: Type.Optional(Type.String()),
	startMs: Type.Number(),
	endMs: Type.Number(),
	text: Type.String(),
	speaker: Type.Optional(Type.String()),
	style: Type.Optional(TimelineSubtitlePresetSchema),
});

const TimelineTrackSchema = StrictObject({
	id: Type.String(),
	kind: Type.Union([Type.Literal("video"), Type.Literal("audio")]),
	clips: Type.Array(TimelineClipSchema),
	muted: Type.Optional(Type.Boolean()),
	hidden: Type.Optional(Type.Boolean()),
});

export const ContentProjectFileSchema = StrictObject({
	format: Type.Literal(CONTENT_CREATION_FORMAT),
	schemaVersion: Type.Literal(CONTENT_CREATION_SCHEMA_VERSION),
	revision: Type.Number(),
	projectId: Type.String(),
	createdAt: Type.String(),
	updatedAt: Type.String(),
	workflow: StrictObject({
		title: Type.String(),
		objective: Type.String(),
		deliverables: Type.Array(
			StrictObject({
				type: Type.Union([
					Type.Literal("image"),
					Type.Literal("video"),
					Type.Literal("audio"),
					Type.Literal("text"),
					Type.Literal("content"),
				]),
				fromNode: Type.String(),
				description: Type.String(),
			}),
		),
	}),
	nodes: Type.Array(WorkflowNodeSchema),
	assets: Type.Array(AssetSchema),
	view: StrictObject({
		nodes: Type.Record(
			Type.String(),
			StrictObject({
				x: Type.Number(),
				y: Type.Number(),
				width: Type.Optional(Type.Number()),
				height: Type.Optional(Type.Number()),
				manualSize: Type.Optional(Type.Boolean()),
				locked: Type.Optional(Type.Boolean()),
				layoutOwnership: Type.Union([Type.Literal("automatic"), Type.Literal("user")]),
			}),
		),
	}),
	timeline: StrictObject({
			tracks: Type.Array(TimelineTrackSchema),
			subtitles: Type.Optional(Type.Array(TimelineSubtitleCueSchema)),
			subtitlePreset: Type.Optional(TimelineSubtitlePresetSchema),
			subtitleTrackHidden: Type.Optional(Type.Boolean()),
		}),
});

export type ContentProjectFile = Static<typeof ContentProjectFileSchema>;
export type WorkflowNode = Static<typeof WorkflowNodeSchema>;
export type PromptContent = Static<typeof PromptContentSchema>;
export type PromptSegment = Static<typeof PromptSegmentSchema>;
export type NodeOutputSource = Static<typeof NodeOutputSourceSchema>;
export type MediaInput = Static<typeof MediaInputSchema>;
export type GenerationModel = Static<typeof GenerationModelSchema>;

export function isContentProjectFile(value: unknown): value is ContentProjectFile {
	if (!Value.Check(ContentProjectFileSchema, value)) return false;
	const document = value as ContentProjectFile;
	const nodeIds = new Set(document.nodes.map((node) => node.id));
	const assetIds = new Set(document.assets.map((asset) => asset.id));
	const producedByNode = new Map(document.nodes.map((node) => [node.id, node.produces.type]));
	const assetKindById = new Map(document.assets.map((asset) => [asset.id, asset.type]));
	if (nodeIds.size !== document.nodes.length || assetIds.size !== document.assets.length) return false;
	if (document.nodes.some((node) => !document.view.nodes[node.id])) return false;
	if (document.workflow.deliverables.some((deliverable) => !nodeIds.has(deliverable.fromNode))) return false;
	if (
		document.assets.some(
			(asset) => asset.origin.type === "generated" && !nodeIds.has(asset.origin.byNode),
		)
	) {
		return false;
	}
	return document.nodes.every((node) =>
		validateNodeReferences(node, nodeIds, assetIds, producedByNode, assetKindById),
	);
}

function validateNodeReferences(
	node: WorkflowNode,
	nodeIds: ReadonlySet<string>,
	assetIds: ReadonlySet<string>,
	producedByNode: ReadonlyMap<string, WorkflowNode["produces"]["type"]>,
	assetKindById: ReadonlyMap<string, ContentProjectFile["assets"][number]["type"]>,
): boolean {
	if ("result" in node && node.result.state === "available" && !assetIds.has(node.result.assetId)) {
		return false;
	}
	if (
		"result" in node &&
		node.result.state === "available" &&
		((node.type === "image-generator" && assetKindById.get(node.result.assetId) !== "image") ||
			(node.type === "stage3d" && node.result.state === "available" && assetKindById.get(node.result.assetId) !== "image") ||
			(node.type === "video-generator" && assetKindById.get(node.result.assetId) !== "video") ||
			(node.type === "audio-generator" && assetKindById.get(node.result.assetId) !== "audio"))
	) {
		return false;
	}
	if (node.type === "asset") return node.assets.every((assetId) => assetIds.has(assetId));
	const nodeSources =
		node.type === "image-generator" ||
		node.type === "video-generator" ||
		node.type === "audio-generator" ||
		node.type === "stage3d" ||
		node.type === "editor" ||
		node.type === "script" ||
		node.type === "director"
			? node.inputs.promptSources
			: node.type === "output"
				? node.inputs.contentSources
				: [];
	if (
		nodeSources.some(
			(source) =>
				!nodeIds.has(source.fromNode) || producedByNode.get(source.fromNode) !== source.output,
		)
	) {
		return false;
	}
	if (node.type === "output") return true;
	const mediaInputs =
		node.type === "prompt"
			? node.inputs.mediaSources
			: node.type === "image-generator"
				? node.inputs.referenceImages
				: node.inputs.mediaSources;
	if (
		mediaInputs.some(
			(input) =>
				(input.fromNode === undefined) !== (input.output === undefined) ||
				(input.fromNode !== undefined &&
					(!nodeIds.has(input.fromNode) || producedByNode.get(input.fromNode) !== input.output)) ||
				input.assetIds.some((assetId) => !assetIds.has(assetId)),
		)
	) {
		return false;
	}
	if (node.content.activeVersion === "optimized" && !node.content.versions.optimized) return false;
	return node.content.versions.original.segments.every((segment) => {
		if (segment.type === "asset-reference") return assetIds.has(segment.assetId);
		if (segment.type === "node-output-reference") {
			return nodeIds.has(segment.nodeId) && producedByNode.get(segment.nodeId) === segment.output;
		}
		return true;
	});
}
