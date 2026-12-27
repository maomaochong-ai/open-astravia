import { createContentPromptDocument } from "../node/prompt-document";
import type {
	AssetKind,
	ContentEdge,
	ContentNode,
	ContentNodeInputBinding,
	ContentProjectDocument,
} from "./types";
import { CONTENT_CREATION_FORMAT, CONTENT_CREATION_SCHEMA_VERSION } from "./types";
import type {
	ContentProjectFile,
	MediaInput,
	NodeOutputSource,
	PromptContent,
	PromptSegment,
	WorkflowNode,
} from "./document-schema";
import { defaultVideoImageRole } from "./media-roles";
import { getDefaultNodePurpose } from "./node-semantics";
import { toTemplateModelField } from "./template-names";

export function serializeContentProject(project: ContentProjectDocument): ContentProjectFile {
	const nodesById = new Map(project.graph.nodes.map((node) => [node.id, node]));
	const assetKinds = new Map(project.assets.map((asset) => [asset.id, asset.kind]));
	const generatedByNode = new Map(
		project.graph.nodes.flatMap((node) => (node.data.assetId ? [[node.data.assetId, node.id] as const] : [])),
	);
	return {
		format: CONTENT_CREATION_FORMAT,
		schemaVersion: CONTENT_CREATION_SCHEMA_VERSION,
		revision: project.revision,
		projectId: project.projectId,
		createdAt: project.createdAt,
		updatedAt: project.updatedAt,
		workflow: structuredClone(project.workflow),
		nodes: project.graph.nodes.map((node) =>
			serializeNode(node, project.graph.edges, nodesById, assetKinds),
		),
		assets: project.assets.map((asset) => {
			const generatedBy = generatedByNode.get(asset.id);
			return {
				id: asset.id,
				name: asset.name,
				type: asset.kind,
				source: asset.remoteUrl
					? { storage: "remote" as const, url: asset.remoteUrl }
					: asset.filePath
						? { storage: "workspace" as const, path: asset.filePath }
						: { storage: "managed" as const, blobId: asset.blobId ?? asset.id },
				origin: generatedBy
					? { type: "generated" as const, byNode: generatedBy }
					: { type: "user-imported" as const },
				metadata: {
					mimeType: asset.mimeType,
					...(asset.width === undefined ? {} : { width: asset.width }),
					...(asset.height === undefined ? {} : { height: asset.height }),
					...(asset.duration === undefined ? {} : { durationSeconds: asset.duration }),
				},
				createdAt: asset.createdAt,
			};
		}),
		view: {
			nodes: Object.fromEntries(
				project.graph.nodes.map((node) => [
					node.id,
					{
						x: node.position.x,
						y: node.position.y,
						...(node.width === undefined ? {} : { width: node.width }),
						...(node.height === undefined ? {} : { height: node.height }),
						...(node.manualSize ? { manualSize: true } : {}),
						...(node.locked === undefined ? {} : { locked: node.locked }),
						layoutOwnership: node.layoutOwnership ?? "user",
					},
				]),
			),
		},
		timeline: structuredClone(project.timeline),
	};
}

function serializeNode(
	node: ContentNode,
	edges: readonly ContentEdge[],
	nodesById: ReadonlyMap<string, ContentNode>,
	assetKinds: ReadonlyMap<string, AssetKind>,
): WorkflowNode {
	const common = {
		id: node.id,
		name: node.name?.trim() || node.kind,
		purpose: node.purpose?.trim() || getDefaultNodePurpose(node.kind),
	};
	if (node.kind === "prompt") {
		const promptSources = serializeNodeSources(node.id, "prompt", edges, nodesById);
		return {
			...common,
			type: "prompt",
			content: serializePromptContent(node, promptSources[0]),
			inputs: {
				promptSources,
				mediaSources: serializeMediaInputs(node, edges, nodesById, assetKinds, "media", "reference"),
			},
			...(node.data.modelKey
				? { modelKey: node.data.modelKey, model: toTemplateModelField(node.data.modelKey) ?? node.data.modelKey }
				: {}),
			produces: { type: "prompt" },
		};
	}
	if (node.kind === "script" || node.kind === "director") {
		const promptSources = serializeNodeSources(node.id, "prompt", edges, nodesById);
		const mediaSources = node.kind === "script"
			? [
					...serializeMediaInputs(node, edges, nodesById, assetKinds, "ref_image", "reference"),
					...serializeMediaInputs(node, edges, nodesById, assetKinds, "video", "reference"),
					...serializeMediaInputs(node, edges, nodesById, assetKinds, "media", "reference"),
				].filter(
					(input, index, list) =>
						list.findIndex(
							(candidate) =>
								candidate.fromNode === input.fromNode &&
								candidate.output === input.output &&
								candidate.role === input.role &&
								JSON.stringify(candidate.assetIds) === JSON.stringify(input.assetIds),
						) === index,
				)
			: serializeMediaInputs(node, edges, nodesById, assetKinds, "media", "reference");
		return {
			...common,
			type: node.kind,
			content: serializePromptContent(node, promptSources[0]),
			inputs: {
				promptSources,
				mediaSources,
			},
			...(node.data.scriptShots?.length ? { scriptShots: structuredClone([...node.data.scriptShots]) } : {}),
			...(node.kind === "director" && node.data.autoCreateWorkflow !== undefined
				? { autoCreateWorkflow: node.data.autoCreateWorkflow }
				: {}),
			...(node.data.outputText ? { outputText: node.data.outputText } : {}),
			...(node.data.modelKey
				? { modelKey: node.data.modelKey, model: toTemplateModelField(node.data.modelKey) ?? node.data.modelKey }
				: {}),
			...(node.data.errorMessage ? { errorMessage: node.data.errorMessage } : {}),
			produces: { type: "prompt" },
		};
	}
	if (node.kind === "image-generator") {
		const promptSources = serializeNodeSources(node.id, "prompt", edges, nodesById);
		return {
			...common,
			type: "image-generator",
			content: serializePromptContent(node, promptSources[0]),
			inputs: {
				promptSources,
				referenceImages: serializeMediaInputs(
					node,
					edges,
					nodesById,
					assetKinds,
					"reference",
					"reference-image",
					"image",
				),
			},
			generation: {
				model: serializeGenerationModel(node),
				...(node.data.aspectRatio ? { aspectRatio: node.data.aspectRatio } : {}),
				...(node.data.quality ? { quality: node.data.quality } : {}),
			},
			produces: { type: "image" },
			result: serializeResult(node.data.assetId),
		};
	}
	if (node.kind === "video-generator") {
		const promptSources = serializeNodeSources(node.id, "prompt", edges, nodesById);
		const imageEdgeCount = edges.filter(
			(edge) => edge.target === node.id && edge.targetHandle === "image",
		).length;
		return {
			...common,
			type: "video-generator",
			content: serializePromptContent(node, promptSources[0]),
			inputs: {
				promptSources,
				mediaSources: [
					...serializeMediaInputs(
						node,
						edges,
						nodesById,
						assetKinds,
						"image",
						defaultVideoImageRole(imageEdgeCount),
						"image",
					),
					...serializeMediaInputs(node, edges, nodesById, assetKinds, "video", "referenceVideos", "video"),
					...serializeMediaInputs(node, edges, nodesById, assetKinds, "audio", "referenceAudios", "audio"),
				],
			},
			generation: {
				model: serializeGenerationModel(node),
				...(node.data.aspectRatio ? { aspectRatio: node.data.aspectRatio } : {}),
				...(node.data.duration === undefined ? {} : { durationSeconds: node.data.duration }),
				...(node.data.resolution ? { resolution: node.data.resolution } : {}),
			},
			produces: { type: "video" },
			result: serializeResult(node.data.assetId),
		};
	}
	if (node.kind === "editor") {
		const promptSources = serializeNodeSources(node.id, "prompt", edges, nodesById);
		return {
			...common,
			type: "editor",
			content: serializePromptContent(node, promptSources[0]),
			inputs: {
				promptSources,
				mediaSources: serializeMediaInputs(node, edges, nodesById, assetKinds, "media", "media"),
			},
			produces: { type: "video" },
			result: serializeResult(node.data.assetId),
			...(node.data.aspectRatio ? { aspectRatio: node.data.aspectRatio } : {}),
		};
	}
	if (node.kind === "stage3d") {
		const promptSources = serializeNodeSources(node.id, "prompt", edges, nodesById);
		return {
			...common,
			type: "stage3d",
			content: serializePromptContent(node, promptSources[0]),
			inputs: {
				promptSources,
				mediaSources: serializeMediaInputs(node, edges, nodesById, assetKinds, "media", "media"),
			},
			...(node.data.stage3d ? { stage: structuredClone(node.data.stage3d) as unknown } : {}),
			produces: { type: "image" },
			result: serializeResult(node.data.assetId),
		};
	}
	if (node.kind === "audio-generator") {
		const promptSources = serializeNodeSources(node.id, "prompt", edges, nodesById);
		return {
			...common,
			type: "audio-generator",
			content: serializePromptContent(node, promptSources[0]),
			inputs: {
				promptSources,
				mediaSources: serializeMediaInputs(node, edges, nodesById, assetKinds, "audio", "referenceAudios", "audio"),
			},
			generation: {
				model: serializeGenerationModel(node),
				...(node.data.voice ? { voice: node.data.voice } : {}),
			},
			produces: { type: "audio" },
			result: serializeResult(node.data.assetId),
		};
	}
	if (node.kind === "asset") {
		return {
			...common,
			type: "asset",
			assets: [...(node.data.assetIds ?? [])],
			produces: { type: "media-collection" },
		};
	}
	return {
		...common,
		type: "output",
		inputs: { contentSources: serializeNodeSources(node.id, "content", edges, nodesById) },
		produces: { type: "deliverable" },
		result: serializeResult(node.data.assetId),
	};
}

function serializePromptContent(node: ContentNode, fallbackPromptSource?: NodeOutputSource): PromptContent {
	const bindings = new Map((node.data.inputs ?? []).map((binding) => [binding.id, binding]));
	const document = createContentPromptDocument(node.data);
	const segments = document.segments.flatMap((segment): PromptSegment[] => {
		if (segment.type === "text") return [{ type: "text", value: segment.text }];
		if (segment.type === "prompt-reference") {
			return [{ type: "node-output-reference", nodeId: segment.sourceNodeId, output: "prompt" }];
		}
		const binding = bindings.get(segment.bindingId);
		return binding
			? [{ type: "asset-reference", assetId: binding.assetId, role: binding.slotId }]
			: [];
	});
	const usesImplicitLegacyPrompt =
		!node.data.promptDocument &&
		node.data.promptSourceNodeId === undefined &&
		!node.data.prompt?.trim();
	if ((segments.length === 0 || usesImplicitLegacyPrompt) && fallbackPromptSource?.output === "prompt") {
		segments.unshift({
			type: "node-output-reference",
			nodeId: fallbackPromptSource.fromNode,
			output: "prompt",
		});
	}
	return {
		versions: {
			original: { segments },
			...(node.data.promptOptimization
				? {
					optimized: {
						text: node.data.promptOptimization.text,
						model: node.data.promptOptimization.modelKey,
						createdAt: node.data.promptOptimization.createdAt,
					},
				}
				: {}),
		},
		activeVersion: node.data.promptOptimization ? "optimized" : "original",
	};
}

function serializeGenerationModel(node: ContentNode) {
	return node.data.providerId && node.data.modelId
		? {
				selection: "specific" as const,
				providerId: node.data.providerId,
				modelId: node.data.modelId,
				...(node.data.modeId ? { modeId: node.data.modeId } : {}),
			}
		: { selection: "automatic" as const };
}

function serializeResult(assetId: string | undefined) {
	return assetId ? ({ state: "available", assetId } as const) : ({ state: "not-generated" } as const);
}

function serializeNodeSources(
	targetNodeId: string,
	targetHandle: string,
	edges: readonly ContentEdge[],
	nodesById: ReadonlyMap<string, ContentNode>,
): NodeOutputSource[] {
	return edges
		.filter((edge) => edge.target === targetNodeId && edge.targetHandle === targetHandle)
		.flatMap((edge): NodeOutputSource[] => {
			const source = nodesById.get(edge.source);
			const output = source ? semanticOutput(source, edge.sourceHandle) : null;
			return output ? [{ fromNode: edge.source, output }] : [];
		});
}

function serializeMediaInputs(
	node: ContentNode,
	edges: readonly ContentEdge[],
	nodesById: ReadonlyMap<string, ContentNode>,
	assetKinds: ReadonlyMap<string, AssetKind>,
	targetHandle: string,
	defaultRole: string,
	assetKind?: AssetKind,
): MediaInput[] {
	const applicableEdges = edges.filter(
		(edge) => edge.target === node.id && edge.targetHandle === targetHandle,
	);
	const inputs = new Map<string, MediaInput>();
	for (const edge of applicableEdges) {
		const source = nodesById.get(edge.source);
		const output = source ? semanticMediaOutput(source, edge.sourceHandle) : null;
		if (!output) continue;
		const bindings = (node.data.inputs ?? []).filter(
			(binding) =>
				binding.sourceNodeId === edge.source &&
				(!edge.role || binding.slotId === edge.role) &&
				(!assetKind || !assetKinds.has(binding.assetId) || assetKinds.get(binding.assetId) === assetKind),
		);
		if (bindings.length === 0) {
			const role = edge.role ?? defaultRole;
			inputs.set(`${edge.source}:${output}:${role}`, {
				fromNode: edge.source,
				output,
				assetIds: [],
				role,
			});
			continue;
		}
		for (const binding of bindings) addMediaBinding(inputs, binding, output);
	}
	for (const binding of node.data.inputs ?? []) {
		if (assetKind && assetKinds.has(binding.assetId) && assetKinds.get(binding.assetId) !== assetKind) continue;
		if (
			binding.sourceNodeId &&
			applicableEdges.some(
				(edge) => edge.source === binding.sourceNodeId && (!edge.role || edge.role === binding.slotId),
			)
		) continue;
		addMediaBinding(inputs, binding, binding.sourceNodeId ? "media-collection" : undefined);
	}
	return [...inputs.values()];
}

function addMediaBinding(
	inputs: Map<string, MediaInput>,
	binding: ContentNodeInputBinding,
	output: MediaInput["output"],
): void {
	const key = `${binding.sourceNodeId ?? "direct"}:${output ?? "asset"}:${binding.slotId}`;
	const existing = inputs.get(key);
	if (existing) {
		if (!existing.assetIds.includes(binding.assetId)) existing.assetIds.push(binding.assetId);
		return;
	}
	inputs.set(key, {
		...(binding.sourceNodeId ? { fromNode: binding.sourceNodeId } : {}),
		...(output ? { output } : {}),
		assetIds: [binding.assetId],
		role: binding.slotId,
	});
}

function semanticOutput(node: ContentNode, sourceHandle: string | undefined): NodeOutputSource["output"] | null {
	if (node.kind === "prompt" || node.kind === "script" || node.kind === "director") return "prompt";
	if (node.kind === "asset") return "media-collection";
	if (node.kind === "image-generator") return "image";
	if (node.kind === "video-generator") return "video";
	if (node.kind === "audio-generator") return "audio";
	if (node.kind === "stage3d") return "image";
	if (node.kind === "editor") return "video";
	if (node.kind === "output" || sourceHandle === "content") return "deliverable";
	return null;
}

function semanticMediaOutput(
	node: ContentNode,
	sourceHandle: string | undefined,
): MediaInput["output"] | null {
	const output = semanticOutput(node, sourceHandle);
	return output === "image" || output === "video" || output === "audio" || output === "media-collection"
		? output
		: null;
}
