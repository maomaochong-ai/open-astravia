import type { ContentNodeData, ContentNodeKind } from "../project/types";

export type ContentNodeCategory = "input" | "generation" | "resource" | "output";
export type ContentPortDataType = "text" | "prompt" | "image" | "video" | "audio" | "media" | "content";
export type ContentNodePropertyEditor = "text" | "textarea" | "select" | "number" | "model";

export interface ContentPortDefinition {
	id: string;
	labelKey: string;
	dataType: ContentPortDataType;
	multiple?: boolean;
}

export interface ContentNodePropertyOption {
	value: string;
	labelKey: string;
}

export interface ContentNodePropertyDefinition {
	key: keyof ContentNodeData | "name";
	labelKey: string;
	editor: ContentNodePropertyEditor;
	placeholderKey?: string;
	options?: readonly ContentNodePropertyOption[];
	min?: number;
	max?: number;
	step?: number;
}

export interface ContentNodeDefinition {
	kind: ContentNodeKind;
	category: ContentNodeCategory;
	labelKey: string;
	descriptionKey: string;
	defaultData: ContentNodeData;
	inputs: readonly ContentPortDefinition[];
	outputs: readonly ContentPortDefinition[];
	properties: readonly ContentNodePropertyDefinition[];
}

const LABEL_PROPERTY: ContentNodePropertyDefinition = {
	key: "name",
	labelKey: "nodeEditor.label",
	editor: "text",
};

const PROMPT_PROPERTY: ContentNodePropertyDefinition = {
	key: "prompt",
	labelKey: "nodeEditor.prompt",
	editor: "textarea",
	placeholderKey: "nodeEditor.prompt.placeholder",
};

const ASPECT_RATIO_PROPERTY: ContentNodePropertyDefinition = {
	key: "aspectRatio",
	labelKey: "nodeEditor.aspectRatio",
	editor: "select",
	options: ["1:1", "16:9", "9:16", "4:3", "3:4"].map((value) => ({
		value,
		labelKey: `option.aspectRatio.${value}`,
	})),
};

export const CONTENT_NODE_DEFINITIONS: readonly ContentNodeDefinition[] = [
	{
		kind: "prompt",
		category: "input",
		labelKey: "node.kind.prompt",
		descriptionKey: "node.description.prompt",
		defaultData: {},
		inputs: [
			{ id: "prompt", labelKey: "port.prompt", dataType: "prompt", multiple: true },
			{ id: "media", labelKey: "port.mediaReference", dataType: "media", multiple: true },
		],
		outputs: [{ id: "text", labelKey: "port.textOutput", dataType: "prompt", multiple: true }],
		properties: [PROMPT_PROPERTY],
	},
	{
		kind: "script",
		category: "input",
		labelKey: "node.kind.script",
		descriptionKey: "node.description.script",
		defaultData: {},
		inputs: [
			{ id: "prompt", labelKey: "port.brief", dataType: "prompt", multiple: true },
			{ id: "ref_image", labelKey: "port.referenceImage", dataType: "image", multiple: true },
			{ id: "video", labelKey: "port.videoReference", dataType: "video", multiple: true },
		],
		outputs: [{ id: "text", labelKey: "port.textOutput", dataType: "prompt", multiple: true }],
		properties: [PROMPT_PROPERTY],
	},
	{
		kind: "image-generator",
		category: "generation",
		labelKey: "node.kind.image-generator",
		descriptionKey: "node.description.image-generator",
		defaultData: { aspectRatio: "1:1", quality: "standard" },
		inputs: [
			{ id: "prompt", labelKey: "port.prompt", dataType: "prompt", multiple: true },
			{ id: "reference", labelKey: "port.imageReference", dataType: "image", multiple: true },
		],
		outputs: [{ id: "image", labelKey: "port.image", dataType: "image", multiple: true }],
		properties: [
			PROMPT_PROPERTY,
			{ key: "modelId", labelKey: "nodeEditor.model", editor: "model" },
			ASPECT_RATIO_PROPERTY,
			{
				key: "quality",
				labelKey: "nodeEditor.quality",
				editor: "select",
				options: ["standard", "hd", "ultra"].map((value) => ({ value, labelKey: `option.quality.${value}` })),
			},
		],
	},
	{
		kind: "video-generator",
		category: "generation",
		labelKey: "node.kind.video-generator",
		descriptionKey: "node.description.video-generator",
		defaultData: { duration: 5, resolution: "720p" },
		inputs: [
			{ id: "prompt", labelKey: "port.prompt", dataType: "prompt", multiple: true },
			{ id: "image", labelKey: "port.imageReference", dataType: "image", multiple: true },
			{ id: "video", labelKey: "port.videoReference", dataType: "video", multiple: true },
			{ id: "audio", labelKey: "port.audioReference", dataType: "audio", multiple: true },
		],
		outputs: [{ id: "video", labelKey: "port.video", dataType: "video", multiple: true }],
		properties: [
			PROMPT_PROPERTY,
			{ key: "modelId", labelKey: "nodeEditor.model", editor: "model" },
			ASPECT_RATIO_PROPERTY,
			{ key: "duration", labelKey: "nodeEditor.duration", editor: "number", min: 1, max: 60, step: 1 },
			{
				key: "resolution",
				labelKey: "nodeEditor.resolution",
				editor: "select",
				options: ["480p", "720p", "1080p", "4k"].map((value) => ({
					value,
					labelKey: `option.resolution.${value}`,
				})),
			},
		],
	},
	{
		kind: "audio-generator",
		category: "generation",
		labelKey: "node.kind.audio-generator",
		descriptionKey: "node.description.audio-generator",
		defaultData: { voice: "alloy", modeId: "text-to-speech" },
		inputs: [
			{ id: "prompt", labelKey: "port.prompt", dataType: "prompt", multiple: true },
			{ id: "audio", labelKey: "port.audioReference", dataType: "audio", multiple: true },
		],
		outputs: [{ id: "audio", labelKey: "port.audio", dataType: "audio", multiple: true }],
		properties: [
			PROMPT_PROPERTY,
			{ key: "modelId", labelKey: "nodeEditor.model", editor: "model" },
			{
				key: "voice",
				labelKey: "nodeEditor.voice",
				editor: "select",
				options: ["alloy", "echo", "fable", "onyx", "nova", "shimmer"].map((value) => ({
					value,
					labelKey: `option.voice.${value}`,
				})),
			},
		],
	},
	{
		kind: "stage3d",
		category: "generation",
		labelKey: "node.kind.stage3d",
		descriptionKey: "node.description.stage3d",
		defaultData: {},
		inputs: [
			{ id: "prompt", labelKey: "port.prompt", dataType: "prompt", multiple: true },
			{ id: "media", labelKey: "port.mediaReference", dataType: "media", multiple: true },
		],
		outputs: [{ id: "image", labelKey: "port.image", dataType: "image", multiple: true }],
		properties: [],
	},
	{
		kind: "editor",
		category: "generation",
		labelKey: "node.kind.editor",
		descriptionKey: "node.description.editor",
		defaultData: {},
		inputs: [
			{ id: "prompt", labelKey: "port.prompt", dataType: "prompt", multiple: true },
			{ id: "media", labelKey: "port.mediaReference", dataType: "media", multiple: true },
		],
		outputs: [{ id: "video", labelKey: "port.video", dataType: "video", multiple: true }],
		properties: [],
	},
	{
		kind: "director",
		category: "generation",
		labelKey: "node.kind.director",
		descriptionKey: "node.description.director",
		defaultData: { autoCreateWorkflow: true },
		inputs: [
			{ id: "prompt", labelKey: "port.directorBrief", dataType: "prompt", multiple: true },
			{ id: "media", labelKey: "port.referenceImage", dataType: "media", multiple: true },
		],
		outputs: [{ id: "text", labelKey: "port.textOutput", dataType: "prompt", multiple: true }],
		properties: [PROMPT_PROPERTY],
	},
	{
		kind: "asset",
		category: "resource",
		labelKey: "node.kind.asset",
		descriptionKey: "node.description.asset",
		defaultData: {},
		inputs: [],
		outputs: [{ id: "media", labelKey: "port.media", dataType: "media", multiple: true }],
		properties: [LABEL_PROPERTY],
	},
	{
		kind: "output",
		category: "output",
		labelKey: "node.kind.output",
		descriptionKey: "node.description.output",
		defaultData: {},
		inputs: [{ id: "content", labelKey: "port.content", dataType: "content", multiple: true }],
		outputs: [],
		properties: [LABEL_PROPERTY],
	},
];

const definitionByKind = new Map(CONTENT_NODE_DEFINITIONS.map((definition) => [definition.kind, definition]));

export function getContentNodeDefinition(kind: ContentNodeKind): ContentNodeDefinition {
	const definition = definitionByKind.get(kind);
	if (!definition) throw new Error(`content node definition not found: ${kind}`);
	return definition;
}

export function createDefaultContentNodeData(kind: ContentNodeKind, data?: ContentNodeData): ContentNodeData {
	return { ...getContentNodeDefinition(kind).defaultData, ...data };
}
