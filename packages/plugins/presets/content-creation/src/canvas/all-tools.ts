import type { ContentProjectCommand } from "../project/commands";
import type { ContentNodeData, ContentNodeKind, ContentProjectDocument } from "../project/types";

export type AllToolId =
	| "editor-workbench"
	| "upscale"
	| "first-last-frame"
	| "video-extend"
	| "stitch"
	| "director-3d"
	| "modeling-3d"
	| "stage3d-v2v"
	| "batch-storyboard"
	| "short-drama"
	| "comic-drama"
	| "template-library";

export interface AllToolItem {
	readonly id: AllToolId;
	readonly titleKey: string;
	readonly descriptionKey: string;
	readonly icon: string;
}

export interface AllToolSection {
	readonly id: string;
	readonly titleKey: string;
	readonly items: readonly AllToolItem[];
}

export const ALL_TOOL_SECTIONS: readonly AllToolSection[] = [
	{
		id: "editing",
		titleKey: "canvas.tools.section.editing",
		items: [
			{ id: "editor-workbench", titleKey: "canvas.tools.editorWorkbench.title", descriptionKey: "canvas.tools.editorWorkbench.description", icon: "icon-[lucide--clapperboard]" },
			{ id: "upscale", titleKey: "canvas.tools.upscale.title", descriptionKey: "canvas.tools.upscale.description", icon: "icon-[lucide--image-up]" },
			{ id: "first-last-frame", titleKey: "canvas.tools.firstLastFrame.title", descriptionKey: "canvas.tools.firstLastFrame.description", icon: "icon-[lucide--film]" },
			{ id: "video-extend", titleKey: "canvas.tools.videoExtend.title", descriptionKey: "canvas.tools.videoExtend.description", icon: "icon-[lucide--move-horizontal]" },
			{ id: "stitch", titleKey: "canvas.tools.stitch.title", descriptionKey: "canvas.tools.stitch.description", icon: "icon-[lucide--scissors]" },
		],
	},
	{
		id: "stage3d",
		titleKey: "canvas.tools.section.stage3d",
		items: [
			{ id: "director-3d", titleKey: "canvas.tools.director3d.title", descriptionKey: "canvas.tools.director3d.description", icon: "icon-[lucide--armchair]" },
			{ id: "modeling-3d", titleKey: "canvas.tools.modeling3d.title", descriptionKey: "canvas.tools.modeling3d.description", icon: "icon-[lucide--code]" },
			{ id: "stage3d-v2v", titleKey: "canvas.tools.stage3dV2v.title", descriptionKey: "canvas.tools.stage3dV2v.description", icon: "icon-[lucide--box]" },
		],
	},
	{
		id: "ai-director",
		titleKey: "canvas.tools.section.aiDirector",
		items: [
			{ id: "batch-storyboard", titleKey: "canvas.tools.batchStoryboard.title", descriptionKey: "canvas.tools.batchStoryboard.description", icon: "icon-[lucide--film]" },
			{ id: "short-drama", titleKey: "canvas.tools.shortDrama.title", descriptionKey: "canvas.tools.shortDrama.description", icon: "icon-[lucide--clapperboard]" },
			{ id: "comic-drama", titleKey: "canvas.tools.comicDrama.title", descriptionKey: "canvas.tools.comicDrama.description", icon: "icon-[lucide--palette]" },
		],
	},
	{
		id: "templates",
		titleKey: "canvas.tools.section.templates",
		items: [
			{ id: "template-library", titleKey: "canvas.tools.templateLibrary.title", descriptionKey: "canvas.tools.templateLibrary.description", icon: "icon-[lucide--layout-template]" },
		],
	},
];

export interface AllToolsPlan {
	commands: ContentProjectCommand[];
	open?: {
		target: "editor" | "director3d";
		nodeId?: string;
		sourceNodeId?: string;
		initialStageData?: ContentNodeData["stage3d"];
		initialModelCodeOpen?: boolean;
	};
}

type Translate = (key: string) => string;

function nextOrigin(project: ContentProjectDocument): { x: number; y: number } {
	if (project.graph.nodes.length === 0) return { x: 120, y: 160 };
	const maxRight = Math.max(
		...project.graph.nodes.map((node) => node.position.x + (node.width ?? 380)),
	);
	const minTop = Math.min(...project.graph.nodes.map((node) => node.position.y));
	return { x: Math.round(maxRight + 200), y: Math.round(Number.isFinite(minTop) ? minTop : 120) };
}

function nodeCommand(
	id: string,
	kind: ContentNodeKind,
	name: string,
	position: { x: number; y: number },
	data: ContentNodeData = {},
): ContentProjectCommand {
	return { type: "node.add", node: { id, kind, name, position, data } };
}

function connect(
	source: string,
	target: string,
	role?: string,
): ContentProjectCommand {
	return { type: "edge.connect", source, target, ...(role ? { role } : {}) };
}

export function buildAllToolsPlan(
	project: ContentProjectDocument,
	toolId: AllToolId,
	t: Translate,
): AllToolsPlan | null {
	if (toolId === "template-library") return null;
	const origin = nextOrigin(project);
	const id = () => crypto.randomUUID();
	const commands: ContentProjectCommand[] = [];

	if (toolId === "editor-workbench" || toolId === "stitch") {
		const editorId = id();
		commands.push(
			nodeCommand(
				editorId,
				"editor",
				t(toolId === "editor-workbench" ? "canvas.tools.editorWorkbench.nodeName" : "canvas.tools.stitch.nodeName"),
				origin,
				{ aspectRatio: "9:16" },
			),
		);
		for (const node of project.graph.nodes) {
			if (node.kind === "video-generator" || node.kind === "audio-generator") {
				commands.push(connect(node.id, editorId));
			}
		}
		return {
			commands,
			...(toolId === "editor-workbench" ? { open: { target: "editor", nodeId: editorId } } : {}),
		};
	}

	if (toolId === "upscale") {
		commands.push(
			nodeCommand(id(), "image-generator", t("canvas.tools.upscale.nodeName"), origin, {
				prompt: t("canvas.tools.upscale.prompt"),
				aspectRatio: "1:1",
			}),
		);
		return { commands };
	}

	if (toolId === "first-last-frame") {
		const firstId = id();
		const lastId = id();
		const videoId = id();
		commands.push(
			nodeCommand(firstId, "image-generator", t("canvas.tools.firstLastFrame.firstName"), origin, {
				aspectRatio: "9:16",
			}),
			nodeCommand(lastId, "image-generator", t("canvas.tools.firstLastFrame.lastName"), { x: origin.x, y: origin.y + 260 }, {
				aspectRatio: "9:16",
			}),
			nodeCommand(videoId, "video-generator", t("canvas.tools.firstLastFrame.videoName"), { x: origin.x + 380, y: origin.y + 100 }, {
				modeId: "image-to-video",
				aspectRatio: "9:16",
				duration: 5,
			}),
			connect(firstId, videoId, "firstFrame"),
			connect(lastId, videoId, "lastFrame"),
		);
		return { commands };
	}

	if (toolId === "video-extend") {
		commands.push(
			nodeCommand(id(), "video-generator", t("canvas.tools.videoExtend.nodeName"), origin, {
				modeId: "video-to-video",
				duration: 5,
				prompt: t("canvas.tools.videoExtend.prompt"),
			}),
		);
		return { commands };
	}

	if (toolId === "director-3d" || toolId === "modeling-3d") {
		const stageId = id();
		const data: ContentNodeData = {};
		const nameKey = toolId === "director-3d" ? "canvas.tools.director3d.nodeName" : "canvas.tools.modeling3d.nodeName";
		commands.push(nodeCommand(stageId, "stage3d", t(nameKey), origin, data));
		return {
			commands,
			open: {
				target: "director3d",
				nodeId: stageId,
				sourceNodeId: stageId,
				initialStageData: undefined,
				...(toolId === "modeling-3d" ? { initialModelCodeOpen: true } : {}),
			},
		};
	}

	if (toolId === "stage3d-v2v") {
		const stageId = id();
		const videoId = id();
		commands.push(
			nodeCommand(stageId, "stage3d", t("canvas.tools.stage3dV2v.stageName"), { x: origin.x, y: origin.y + 100 }, {}),
			nodeCommand(videoId, "video-generator", t("canvas.tools.stage3dV2v.videoName"), { x: origin.x + 400, y: origin.y + 100 }, {
				modeId: "image-to-video",
				aspectRatio: "9:16",
				duration: 5,
				prompt: t("canvas.tools.stage3dV2v.prompt"),
			}),
			connect(stageId, videoId, "firstFrame"),
		);
		return { commands };
	}

	if (toolId === "batch-storyboard") {
		const textId = id();
		const directorId = id();
		commands.push(
			nodeCommand(textId, "prompt", t("canvas.tools.batchStoryboard.briefName"), { x: origin.x, y: origin.y + 60 }, {
				prompt: t("canvas.tools.batchStoryboard.briefPrompt"),
			}),
			nodeCommand(directorId, "director", t("canvas.tools.batchStoryboard.directorName"), { x: origin.x + 420, y: origin.y + 60 }, {
				autoCreateWorkflow: true,
			}),
			connect(textId, directorId),
		);
		return { commands };
	}

	if (toolId === "short-drama" || toolId === "comic-drama") {
		const key = toolId === "short-drama" ? "shortDrama" : "comicDrama";
		const textId = id();
		const imageId = id();
		const videoId = id();
		const audioId = id();
		const editorId = id();
		commands.push(
			nodeCommand(textId, "prompt", t(`canvas.tools.${key}.briefName`), { x: origin.x, y: origin.y + 100 }, {
				prompt: t(`canvas.tools.${key}.briefPrompt`),
				aspectRatio: "9:16",
			}),
			nodeCommand(imageId, "image-generator", t(`canvas.tools.${key}.imageName`), { x: origin.x + 380, y: origin.y }, {
				modeId: "text-to-image",
				aspectRatio: "9:16",
				prompt: t(`canvas.tools.${key}.imagePrompt`),
			}),
			nodeCommand(videoId, "video-generator", t(`canvas.tools.${key}.videoName`), { x: origin.x + 760, y: origin.y }, {
				modeId: "image-to-video",
				aspectRatio: "9:16",
				duration: 5,
				prompt: t(`canvas.tools.${key}.videoPrompt`),
			}),
			nodeCommand(audioId, "audio-generator", t(`canvas.tools.${key}.audioName`), { x: origin.x + 760, y: origin.y + 280 }, {
				modeId: "text-to-speech",
				prompt: t(`canvas.tools.${key}.audioPrompt`),
			}),
			nodeCommand(editorId, "editor", t(`canvas.tools.${key}.editorName`), { x: origin.x + 1140, y: origin.y + 100 }, {
				aspectRatio: "9:16",
			}),
			connect(textId, imageId),
			connect(imageId, videoId, "firstFrame"),
			connect(textId, audioId),
			connect(videoId, editorId),
			connect(audioId, editorId),
		);
		return { commands };
	}

	return null;
}
