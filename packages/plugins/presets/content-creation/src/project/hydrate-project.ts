import type {
	ContentNode,
	ContentNodeData,
	ContentNodeInputBinding,
	ContentNodeStatus,
	ContentProjectDocument,
	ContentProjectRuntimeDocument,
	ContentPromptSegment,
} from "./types";
import type {
	ContentProjectFile,
	GenerationModel,
	MediaInput,
	NodeOutputSource,
	PromptContent,
	PromptSegment,
	WorkflowNode,
} from "./document-schema";
import { normalizeVideoMediaInputRoles } from "./media-roles";

export function hydrateContentProject(
	document: ContentProjectFile,
	cwd: string | null,
	runtime: ContentProjectRuntimeDocument,
): ContentProjectDocument {
	const nodes = document.nodes.map(normalizeHydratedWorkflowNode);
	return {
		schemaVersion: document.schemaVersion,
		revision: document.revision,
		projectId: document.projectId,
		cwd,
		createdAt: document.createdAt,
		updatedAt: document.updatedAt,
		workflow: structuredClone(document.workflow),
		graph: {
			nodes: nodes.map((node) => hydrateNode(node, document, runtime.nodeStatuses[node.id])),
			edges: hydrateEdges(nodes),
		},
		assets: document.assets.map((asset) => ({
			id: asset.id,
			...(asset.source.storage === "managed"
				? { blobId: asset.source.blobId }
				: asset.source.storage === "remote"
					? { remoteUrl: asset.source.url }
					: { filePath: asset.source.path }),
			kind: asset.type,
			name: asset.name,
			mimeType: asset.metadata.mimeType,
			...(asset.metadata.durationSeconds === undefined
				? {}
				: { duration: asset.metadata.durationSeconds }),
			...(asset.metadata.width === undefined ? {} : { width: asset.metadata.width }),
			...(asset.metadata.height === undefined ? {} : { height: asset.metadata.height }),
			createdAt: asset.createdAt,
		})),
		jobs: structuredClone(runtime.jobs),
		timeline: (() => {
			const timeline = structuredClone(document.timeline);
			timeline.tracks = timeline.tracks.map((track) => {
				const normalized = { ...track };
				if (typeof normalized.muted !== "boolean") delete normalized.muted;
				if (typeof normalized.hidden !== "boolean") delete normalized.hidden;
				return normalized;
			});
			if (!timeline.tracks.some((track) => track.id === "audio-2")) {
				timeline.tracks.push({ id: "audio-2", kind: "audio", clips: [] });
			}
			if (timeline.subtitles !== undefined && !Array.isArray(timeline.subtitles)) {
				delete timeline.subtitles;
			}
			if (
				timeline.subtitlePreset !== "classic" &&
				timeline.subtitlePreset !== "cinema" &&
				timeline.subtitlePreset !== "vivid"
			) {
				delete timeline.subtitlePreset;
			}
			if (timeline.subtitleTrackHidden !== undefined) {
				timeline.subtitleTrackHidden = timeline.subtitleTrackHidden === true;
			}
			return timeline;
		})(),
	};
}

function normalizeHydratedWorkflowNode(node: WorkflowNode): WorkflowNode {
	if (node.type !== "video-generator") return node;
	const mediaSources = normalizeVideoMediaInputRoles(node.inputs.mediaSources);
	if (mediaSources === node.inputs.mediaSources) return node;
	return { ...node, inputs: { ...node.inputs, mediaSources: [...mediaSources] } };
}

function hydrateNode(
	node: WorkflowNode,
	document: ContentProjectFile,
	status: ContentNodeStatus | undefined,
): ContentNode {
	const view = document.view.nodes[node.id] ?? { x: 0, y: 0 };
	const common = {
		id: node.id,
		kind: node.type,
		name: node.name,
		purpose: node.purpose,
		position: { x: view.x, y: view.y },
		...(view.width === undefined ? {} : { width: view.width }),
		...(view.height === undefined ? {} : { height: view.height }),
		...(view.manualSize ? { manualSize: true } : {}),
		...(view.locked === undefined ? {} : { locked: view.locked }),
		layoutOwnership: view.layoutOwnership,
		status: status ?? ("idle" as const),
	};
	if (node.type === "prompt") {
		return {
			...common,
			kind: "prompt",
			data: {
				...hydratePromptData(node.content, node.inputs.mediaSources, node.inputs.promptSources),
				...((node.modelKey ?? node.model) ? { modelKey: node.modelKey ?? node.model } : {}),
			},
		};
	}
	if (node.type === "script" || node.type === "director") {
		return {
			...common,
			kind: node.type,
			data: {
				...hydratePromptData(node.content, node.inputs.mediaSources, node.inputs.promptSources),
				...(node.scriptShots?.length ? { scriptShots: structuredClone([...node.scriptShots]) } : {}),
				...(node.type === "director" && node.autoCreateWorkflow !== undefined
					? { autoCreateWorkflow: node.autoCreateWorkflow }
					: {}),
				...(node.outputText ? { outputText: node.outputText } : {}),
				...((node.modelKey ?? node.model) ? { modelKey: node.modelKey ?? node.model } : {}),
				...(node.errorMessage ? { errorMessage: node.errorMessage } : {}),
			},
		};
	}
	if (node.type === "image-generator") {
		return {
			...common,
			kind: "image-generator",
			data: {
				...hydratePromptData(node.content, node.inputs.referenceImages, node.inputs.promptSources),
				...hydrateGenerationModel(node.generation.model),
				...(node.generation.aspectRatio ? { aspectRatio: node.generation.aspectRatio } : {}),
				...(node.generation.quality ? { quality: node.generation.quality } : {}),
				...(node.result.state === "available" ? { assetId: node.result.assetId } : {}),
			},
		};
	}
	if (node.type === "video-generator") {
		return {
			...common,
			kind: "video-generator",
			data: {
				...hydratePromptData(
					node.content,
					node.inputs.mediaSources,
					node.inputs.promptSources,
				),
				...hydrateGenerationModel(node.generation.model),
				...(node.generation.aspectRatio ? { aspectRatio: node.generation.aspectRatio } : {}),
				...(node.generation.durationSeconds === undefined
					? {}
					: { duration: node.generation.durationSeconds }),
				...(node.generation.resolution ? { resolution: node.generation.resolution } : {}),
				...(node.result.state === "available" ? { assetId: node.result.assetId } : {}),
			},
		};
	}
	if (node.type === "editor") {
		return {
			...common,
			kind: "editor",
			data: {
				...hydratePromptData(node.content, node.inputs.mediaSources, node.inputs.promptSources),
				...(node.result.state === "available" ? { assetId: node.result.assetId } : {}),
				...(node.aspectRatio ? { aspectRatio: node.aspectRatio } : {}),
			},
		};
	}
	if (node.type === "stage3d") {
		return {
			...common,
			kind: "stage3d",
			data: {
				...hydratePromptData(node.content, node.inputs.mediaSources, node.inputs.promptSources),
				...(node.stage ? { stage3d: node.stage as ContentNode["data"]["stage3d"] } : {}),
				...(node.result.state === "available" ? { assetId: node.result.assetId } : {}),
			},
		};
	}
	if (node.type === "audio-generator") {
		return {
			...common,
			kind: "audio-generator",
			data: {
				...hydratePromptData(node.content, node.inputs.mediaSources, node.inputs.promptSources),
				...hydrateGenerationModel(node.generation.model),
				...(node.generation.voice ? { voice: node.generation.voice } : {}),
				...(node.result.state === "available" ? { assetId: node.result.assetId } : {}),
			},
		};
	}
	if (node.type === "asset") {
		return { ...common, kind: "asset", data: { assetIds: [...node.assets] } };
	}
	return {
		...common,
		kind: "output",
		data: node.result.state === "available" ? { assetId: node.result.assetId } : {},
	};
}

function hydratePromptData(
	content: PromptContent,
	mediaInputs: readonly MediaInput[],
	promptSources: readonly NodeOutputSource[] = [],
): ContentNodeData {
	const bindings: ContentNodeInputBinding[] = [];
	const bindingByAssetRole = new Map<string, ContentNodeInputBinding>();
	for (const input of mediaInputs) {
		for (const assetId of input.assetIds) {
			const binding = createBinding(bindings.length, assetId, input.role, input.fromNode);
			bindings.push(binding);
			bindingByAssetRole.set(`${assetId}:${input.role}`, binding);
		}
	}
	const segments = content.versions.original.segments.flatMap((segment): ContentPromptSegment[] => {
		if (segment.type === "text") return [{ type: "text", text: segment.value }];
		if (segment.type === "node-output-reference") {
			return [{ type: "prompt-reference", sourceNodeId: segment.nodeId }];
		}
		let binding = bindingByAssetRole.get(`${segment.assetId}:${segment.role}`);
		if (!binding) {
			binding = createBinding(bindings.length, segment.assetId, segment.role);
			bindings.push(binding);
			bindingByAssetRole.set(`${segment.assetId}:${segment.role}`, binding);
		}
		return [{ type: "asset-reference", bindingId: binding.id }];
	});
	if (segments.length === 0 && promptSources[0]?.output === "prompt") {
		segments.push({ type: "prompt-reference", sourceNodeId: promptSources[0].fromNode });
	}
	const originalText = content.versions.original.segments
		.flatMap((segment) => (segment.type === "text" ? [segment.value] : []))
		.join("")
		.trim();
	const promptSource = content.versions.original.segments.find(
		(segment): segment is Extract<PromptSegment, { type: "node-output-reference" }> =>
			segment.type === "node-output-reference",
	);
	const optimized = content.activeVersion === "optimized" ? content.versions.optimized : undefined;
	return {
		...(originalText ? { prompt: originalText } : {}),
		promptDocument: { version: 1, segments },
		...(optimized
			? {
					promptOptimization: {
						text: optimized.text,
						modelKey: optimized.model,
						createdAt: optimized.createdAt,
					},
				}
			: {}),
		...(promptSource
			? { promptSourceNodeId: promptSource.nodeId }
			: promptSources[0]?.output === "prompt"
				? { promptSourceNodeId: promptSources[0].fromNode }
				: {}),
		...(bindings.length > 0 ? { inputs: bindings } : {}),
	};
}

function hydrateGenerationModel(model: GenerationModel): Pick<
	ContentNodeData,
	"providerId" | "modelId" | "modeId"
> {
	if (model.selection !== "specific") return {};
	return {
		providerId: model.providerId,
		modelId: model.modelId,
		...(model.modeId ? { modeId: model.modeId } : {}),
	};
}

function createBinding(
	index: number,
	assetId: string,
	slotId: string,
	sourceNodeId?: string,
): ContentNodeInputBinding {
	return {
		id: `binding-${index + 1}`,
		assetId,
		slotId,
		...(sourceNodeId ? { sourceNodeId } : {}),
	};
}

function hydrateEdges(nodes: readonly WorkflowNode[]) {
	const edges = new Map<string, ReturnType<typeof createEdge>>();
	for (const node of nodes) {
		if (node.type === "prompt") {
			addNodeEdges(edges, node.id, "prompt", node.inputs.promptSources ?? []);
			addMediaEdges(edges, node.id, "media", node.inputs.mediaSources);
			continue;
		}
		if (node.type === "image-generator") {
			addNodeEdges(edges, node.id, "prompt", node.inputs.promptSources);
			addMediaEdges(edges, node.id, "reference", node.inputs.referenceImages);
			continue;
		}
		if (node.type === "video-generator") {
			addNodeEdges(edges, node.id, "prompt", node.inputs.promptSources);
			addMediaEdges(edges, node.id, targetHandleForMediaInput, node.inputs.mediaSources);
			continue;
		}
		if (node.type === "audio-generator") {
			addNodeEdges(edges, node.id, "prompt", node.inputs.promptSources);
			addMediaEdges(edges, node.id, "audio", node.inputs.mediaSources);
			continue;
		}
		if (node.type === "stage3d") {
			addNodeEdges(edges, node.id, "prompt", node.inputs.promptSources);
			addMediaEdges(edges, node.id, "media", node.inputs.mediaSources);
			continue;
		}
		if (node.type === "editor") {
			addNodeEdges(edges, node.id, "prompt", node.inputs.promptSources);
			addMediaEdges(edges, node.id, "media", node.inputs.mediaSources);
			continue;
		}
		if (node.type === "output") addNodeEdges(edges, node.id, "content", node.inputs.contentSources);
	}
	return [...edges.values()];
}

function addNodeEdges(
	edges: Map<string, ReturnType<typeof createEdge>>,
	target: string,
	targetHandle: string,
	sources: readonly NodeOutputSource[],
): void {
	for (const source of sources) {
		const edge = createEdge(source.fromNode, target, sourceHandle(source.output), targetHandle);
		edges.set(edge.id, edge);
	}
}

function addMediaEdges(
	edges: Map<string, ReturnType<typeof createEdge>>,
	target: string,
	targetHandle: string | ((source: MediaInput) => string),
	sources: readonly MediaInput[],
): void {
	for (const source of sources) {
		if (!source.fromNode || !source.output) continue;
		const resolvedTargetHandle = typeof targetHandle === "function" ? targetHandle(source) : targetHandle;
		const edge = createEdge(source.fromNode, target, sourceHandle(source.output), resolvedTargetHandle, source.role);
		edges.set(edge.id, edge);
	}
}

function createEdge(source: string, target: string, sourceHandle: string, targetHandle: string, role?: string) {
	return {
		id: `edge:${source}:${sourceHandle}:${target}:${targetHandle}${role ? `:${role}` : ""}`,
		source,
		target,
		sourceHandle,
		targetHandle,
		...(role ? { role } : {}),
	};
}

function targetHandleForMediaInput(input: MediaInput): string {
	if (input.role === "firstFrame" || input.role === "lastFrame" || input.role === "referenceImages") return "image";
	if (input.role === "referenceAudios" || input.role === "referenceAudio") return "audio";
	if (input.role === "referenceVideos" || input.role === "referenceVideo" || input.role === "sourceVideo") return "video";
	if (input.output === "image" || input.output === "video" || input.output === "audio") return input.output;
	return "image";
}

function sourceHandle(output: NodeOutputSource["output"] | NonNullable<MediaInput["output"]>): string {
	if (output === "prompt") return "text";
	if (output === "media-collection") return "media";
	return output;
}
