import type { Connection, Edge } from "@xyflow/react";
import { CONTENT_FLOW_SOURCE_HANDLE_ID, CONTENT_FLOW_TARGET_HANDLE_ID } from "./flow-handles";
import { getContentNodeEmptySize, getContentNodeSize, isContentNodeEmpty } from "../node/geometry";
import type { ContentNodeData, ContentProjectDocument } from "../project/types";
import type { ContentStoryEntity } from "../agent/entity-extraction";
import type {
	ContentModelDescriptor,
	ImportedContentAsset,
	ImportedContentReference,
} from "../generation/types";
import type { ContentImageEditRequest } from "../image-edit/image-edit-document";
import type { ContentFlowNode } from "../node/ContentNodeCard";
import { resolveContentConnection, type ResolvedContentConnection } from "../node/connections";
import { parseDefaultKindNodeName } from "../project/node-semantics";
import {
	isContentInputBindingAvailable,
	listConnectedContentAssets,
	listContentNodeAssets,
} from "../node/material-assets";
import { listConnectedPromptSources, listContentPromptReferences } from "../node/prompt-sources";
import { listContentAssetReferenceCandidates } from "../node/reference-candidates";
import {
	listContentKeyframeReferences,
	type ContentKeyframeSlotId,
} from "../node/keyframe-sources";

export interface ContentNodeActions {
	onDelete: (nodeId: string) => void;
	/** Select one node without waiting for React Flow's own click pipeline. */
	onSelectNode?: (nodeId: string) => void;
	onDuplicate: (nodeId: string) => void;
	onBranchNode?: (nodeId: string) => Promise<void> | void;
	onPortClick?: (nodeId: string, side: "left" | "right", point: { x: number; y: number }) => void;
	onToggleLock: (nodeId: string) => void;
	onRename: (nodeId: string, name: string) => Promise<void>;
	onUpdate: (nodeId: string, data: ContentNodeData) => Promise<void>;
	onResize: (nodeId: string, position: { x: number; y: number }, width: number, height: number) => void;
	/** Resize from measured media natural dimensions while the node is still auto-sized. */
	onAutoResize?: (nodeId: string, width: number, height: number) => void;
	onRunNode: (nodeId: string) => Promise<void>;
	onCancelJob?: (jobId: string) => void | Promise<void>;
	onCancelNodeAction?: (nodeId: string) => void;
	onRunImageEdit: (nodeId: string, edit: ContentImageEditRequest) => Promise<void>;
	onImportAssets: (nodeId: string, files: readonly ImportedContentAsset[]) => Promise<void>;
	onImportReferences: (nodeId: string, files: readonly ImportedContentReference[], slotId?: string) => Promise<void>;
	onSetKeyframeSource: (
		nodeId: string,
		slotId: ContentKeyframeSlotId,
		assetId: string,
		sourceNodeId?: string,
	) => Promise<void>;
	onClearKeyframeSource: (nodeId: string, slotId: ContentKeyframeSlotId) => Promise<void>;
	onAddToTimeline: (nodeId: string) => Promise<void>;
	onOpenNodeWorkbench?: (
		target: "editor" | "director3d" | "remake",
		nodeId?: string,
		options?: { initialTab?: "scene" | "actors" | "cameras" | "props" | "light" | "snapshots" },
	) => void;
	onStage3DAction?: (nodeId: string, action: "syncCameras" | "modelingCode") => void;
	onStage3DAIBuild?: (nodeId: string, prompt: string) => Promise<void> | void;
	onEditorAction?: (
		nodeId: string,
		action: "open" | "quickCompose" | "mixCut" | "subtitleMode" | "batchDrama",
	) => void;
	editorSummary?: {
		visualCount: number;
		audioCount: number;
		clipCount: number;
		subtitleCount: number;
		aspectRatio: string;
		resolution: string;
	};
	onDirectorAction?: (
		nodeId: string,
		action: "breakdown" | "characters",
		prompt: string,
		options: { aspectRatio?: string; quality?: string; autoBuild?: boolean; modelKey?: string },
	) => Promise<void>;
	onScriptAction?: (
		nodeId: string,
		action: "generate" | "characters",
		prompt: string,
		options?: { modelKey?: string },
	) => Promise<void>;
	onSpawnAudioToVideo?: (nodeId: string) => Promise<void>;
	onRequestPromptFocus?: (nodeId: string) => void;
}

export function getNextClipStart(project: ContentProjectDocument, trackId: string): number {
	const track = project.timeline.tracks.find((candidate) => candidate.id === trackId);
	return track?.clips.reduce((end, clip) => Math.max(end, clip.start + clip.duration), 0) ?? 0;
}

export function toContentFlowNodes(
	project: ContentProjectDocument,
	models: readonly ContentModelDescriptor[],
	actions: ContentNodeActions,
	assetPreviewUrls: ReadonlyMap<string, string>,
	entities: readonly ContentStoryEntity[] = [],
): ContentFlowNode[] {
	const nodeById = new Map(project.graph.nodes.map((node) => [node.id, node]));
	return project.graph.nodes.map((node) => {
		const emptySize = getContentNodeEmptySize(node.kind, node.data.aspectRatio);
		const outputAsset =
			node.kind === "image-generator" || node.kind === "video-generator" || node.kind === "editor"
				? project.assets.find((asset) => asset.id === node.data.assetId) ??
					project.assets.find((asset) => asset.id === node.data.assetIds?.[0])
				: undefined;
		const contentSize = getContentNodeSize(
			node.kind,
			node.data.aspectRatio,
			outputAsset ? { width: outputAsset.width ?? 0, height: outputAsset.height ?? 0 } : null,
		);
		const nodeEmpty = isContentNodeEmpty(node.kind, node.data);
		const fallbackSize = nodeEmpty ? emptySize : contentSize;
		const persistedSize =
			node.width !== undefined && node.height !== undefined ? { width: node.width, height: node.height } : null;
		// Auto-sized nodes always follow the current empty/content/media size. Only a user resize
		// (`manualSize`) pins the persisted dimensions; otherwise stale auto sizes leave letterboxing.
		// Director, script, and rich empty states (prompt / audio) auto-measure their height.
		const autoHeightContent =
			node.kind === "director" ||
			node.kind === "script" ||
			((node.kind === "prompt" || node.kind === "audio-generator") && nodeEmpty);
		const persistedAutoHeight =
			autoHeightContent && !node.manualSize && typeof persistedSize?.height === "number"
				? persistedSize.height
				: undefined;
		// Imported/template media assets may lack stored dimensions. Until the image or video reports
		// its natural size (which persists a fresh automatic resize), the persisted size is the only
		// measurement that matches the media; aspectRatio defaults would letterbox the stage.
		const outputAssetHasDimensions = Boolean(
			outputAsset && (outputAsset.width ?? 0) > 0 && (outputAsset.height ?? 0) > 0,
		);
		const measuredMediaSize =
			!node.manualSize &&
			!outputAssetHasDimensions &&
			outputAsset &&
			(node.kind === "image-generator" || node.kind === "video-generator" || node.kind === "editor") &&
			persistedSize
				? persistedSize
				: undefined;
		const resolvedSize =
			persistedSize && (node.manualSize || node.kind === "director")
				? persistedSize
				: persistedAutoHeight !== undefined
					? { width: fallbackSize.width, height: persistedAutoHeight }
					: (measuredMediaSize ?? fallbackSize);
		const rawName = node.name?.trim() ?? "";
		const defaultOrdinal = parseDefaultKindNodeName(node.kind, rawName);
		const job = project.jobs.filter((candidate) => candidate.nodeId === node.id).at(-1);
		const withPreview = (asset: ContentProjectDocument["assets"][number]) => {
			const previewUrl = assetPreviewUrls.get(asset.id);
			return previewUrl ? { ...asset, previewUrl } : asset;
		};
		const assets = listContentNodeAssets(project, node).map(withPreview);
		const baseReferenceAssets =
			node.kind === "prompt"
				? listContentPromptReferences(project, node).map(({ binding, asset }) => ({
						binding,
						asset: withPreview(asset),
					}))
				: (node.data.inputs ?? []).flatMap((binding) => {
						if (!isContentInputBindingAvailable(project, node.id, binding)) return [];
						const asset = project.assets.find((candidate) => candidate.id === binding.assetId);
						return asset ? [{ binding, asset: withPreview(asset) }] : [];
					});
		// The director node surfaces connected image / stage3d outputs as reference images automatically.
		const connectedImageRefs =
			node.kind === "director"
				? project.graph.edges
						.filter((edge) => edge.target === node.id)
						.flatMap((edge) => {
							const source = nodeById.get(edge.source);
							if (!source || (source.kind !== "image-generator" && source.kind !== "stage3d")) return [];
							const asset =
								project.assets.find((candidate) => candidate.id === source.data.assetId) ??
								project.assets.find((candidate) => candidate.id === source.data.assetIds?.[0]);
							if (!asset) return [];
							if (baseReferenceAssets.some((entry) => entry.asset.id === asset.id)) return [];
							return [
								{
									binding: { id: `connected-${edge.source}`, assetId: asset.id, slotId: "reference", sourceNodeId: source.id },
									asset: withPreview(asset),
								},
							];
						})
					: [];
		const referenceAssets = [...baseReferenceAssets, ...connectedImageRefs];
		const connectedAssets = listConnectedContentAssets(project, node.id)
			.filter((candidate) => nodeById.get(candidate.sourceNodeId)?.kind === "asset")
			.map((candidate) => ({
				...candidate,
				asset: withPreview(candidate.asset),
			}));
		const connectedPrompts = listConnectedPromptSources(project, node.id).map((source) => ({
			...source,
			references: source.references.map(({ binding, asset }) => ({ binding, asset: withPreview(asset) })),
		}));
		const mentionAssets = listContentAssetReferenceCandidates(project, node.id).map((candidate) => ({
			...candidate,
			asset: withPreview(candidate.asset),
		}));
		const keyframeReferences = listContentKeyframeReferences(project, node.id).map((reference) => ({
			...reference,
			asset: withPreview(reference.asset),
		}));
		return {
			...resolvedSize,
			width: resolvedSize.width,
			height: resolvedSize.height,
			id: node.id,
			type: "contentNode",
			position: node.position,
			draggable: !node.locked,
			data: {
				kind: node.kind,
				// Empty here lets the card/panel fall back to the localized node kind name instead of
				// leaking the internal kind id (e.g. "image-generator") as the node title.
				name: defaultOrdinal === null ? rawName : "",
				nameOrdinal: defaultOrdinal ?? undefined,
				nodeData: node.data,
				onAssetNaturalSize: actions.onAutoResize
					? (width: number, height: number) => {
							const size = getContentNodeSize(node.kind, node.data.aspectRatio, { width, height });
							actions.onAutoResize?.(node.id, size.width, size.height);
						}
					: undefined,
				manualSize: Boolean(node.manualSize),
				onAutoResizeHeight:
					actions.onAutoResize && autoHeightContent
						? (height: number) => actions.onAutoResize?.(node.id, resolvedSize.width, height)
						: undefined,
				stage3d: node.data.stage3d,
				generationTakes: (() => {
					if (
						node.kind !== "image-generator" &&
						node.kind !== "video-generator" &&
						node.kind !== "audio-generator"
					) {
						return undefined;
					}
					const assetIds = new Set(project.assets.map((asset) => asset.id));
					const takes = project.jobs
						.filter(
							(job) =>
								job.nodeId === node.id &&
								job.status === "succeeded" &&
								job.assetId !== undefined &&
								assetIds.has(job.assetId),
						)
						.sort((left, right) => left.createdAt.localeCompare(right.createdAt))
						.map((job) => ({ assetId: job.assetId as string, createdAt: job.createdAt }));
					return takes.length > 1 ? takes : undefined;
				})(),
				editorSummary:
					node.kind === "editor"
						? (() => {
								const sourceIds = new Set(
									project.graph.edges.filter((edge) => edge.target === node.id).map((edge) => edge.source),
								);
								const sources = project.graph.nodes.filter((candidate) => sourceIds.has(candidate.id));
								const visualCount = sources.filter((source) =>
									["image-generator", "video-generator", "stage3d", "editor", "asset"].includes(source.kind),
								).length;
								const audioCount = sources.filter((source) => source.kind === "audio-generator").length;
								const videoTrackClips = project.timeline.tracks
									.filter((track) => track.kind === "video")
									.flatMap((track) => track.clips);
								const firstClipAsset = videoTrackClips
									.map((clip) => project.assets.find((asset) => asset.id === clip.assetId))
									.find(Boolean);
								const ratio =
									node.data.aspectRatio ??
									(firstClipAsset?.width && firstClipAsset?.height
										? firstClipAsset.width >= firstClipAsset.height
											? "16:9"
											: "9:16"
										: "16:9");
								const quality = node.data.quality ?? "720p";
								return {
									visualCount,
									audioCount,
									clipCount: videoTrackClips.length,
									subtitleCount: 0,
									aspectRatio: ratio,
									resolution: quality === "standard" ? "720P" : quality === "hd" ? "1080P" : quality === "ultra" ? "4K" : quality.toUpperCase(),
								};
							})()
						: undefined,
				assets,
				connectedAssets,
				connectedPrompts,
				mentionAssets,
				keyframeReferences,
				assetUrl: node.data.assetId ? assetPreviewUrls.get(node.data.assetId) : undefined,
				assetKind: node.data.assetId ? project.assets.find((asset) => asset.id === node.data.assetId)?.kind : undefined,
				status: node.status,
				job,
				locked: Boolean(node.locked),
				models,
				referenceAssets,
				entities: node.kind === "director" || node.kind === "script" ? entities : undefined,
				onSelectNode: actions.onSelectNode ? () => actions.onSelectNode?.(node.id) : undefined,
				onDelete: () => actions.onDelete(node.id),
				onDuplicate: () => actions.onDuplicate(node.id),
				onBranchNode: actions.onBranchNode ? () => void actions.onBranchNode?.(node.id) : undefined,
				onPortClick: actions.onPortClick
					? (side, point) => actions.onPortClick?.(node.id, side, point)
					: undefined,
				onToggleLock: () => actions.onToggleLock(node.id),
				onRename: (name) => actions.onRename(node.id, name),
				onUpdate: (data) => actions.onUpdate(node.id, data),
				onResize: (position, width, height) => actions.onResize(node.id, position, width, height),
				onRunNode: () => actions.onRunNode(node.id),
				onCancelJob: actions.onCancelJob,
				onCancelNodeAction: actions.onCancelNodeAction
					? () => actions.onCancelNodeAction?.(node.id)
					: undefined,
				onRunImageEdit: (edit) => actions.onRunImageEdit(node.id, edit),
				onImportAssets: (files) => actions.onImportAssets(node.id, files),
				onImportReferences: (files, slotId) => actions.onImportReferences(node.id, files, slotId),
				onSetKeyframeSource: (slotId, assetId, sourceNodeId) =>
					actions.onSetKeyframeSource(node.id, slotId, assetId, sourceNodeId),
				onClearKeyframeSource: (slotId) => actions.onClearKeyframeSource(node.id, slotId),
				onAddToTimeline:
					node.kind === "image-generator" || node.kind === "video-generator" || node.kind === "asset"
						? () => actions.onAddToTimeline(node.id)
						: undefined,
				onOpenNodeWorkbench: actions.onOpenNodeWorkbench
					? (target, options) => actions.onOpenNodeWorkbench!(target, node.id, options)
					: undefined,
				onStage3DAction: actions.onStage3DAction
					? (action) => actions.onStage3DAction!(node.id, action)
					: undefined,
				onStage3DAIBuild: actions.onStage3DAIBuild
					? (prompt) => actions.onStage3DAIBuild!(node.id, prompt)
					: undefined,
				onEditorAction: actions.onEditorAction
					? (action) => actions.onEditorAction!(node.id, action)
					: undefined,
				onRequestPromptFocus: actions.onRequestPromptFocus
					? () => actions.onRequestPromptFocus!(node.id)
					: undefined,
				onDirectorAction: actions.onDirectorAction
					? (action, prompt, options) => actions.onDirectorAction!(node.id, action, prompt, options)
					: undefined,
				onScriptAction: actions.onScriptAction
					? (action, prompt, options) => actions.onScriptAction!(node.id, action, prompt, options)
					: undefined,
				onSpawnAudioToVideo: actions.onSpawnAudioToVideo
					? () => actions.onSpawnAudioToVideo!(node.id)
					: undefined,
			},
		};
	});
}

export function toContentFlowEdges(project: ContentProjectDocument): Edge[] {
	return project.graph.edges.map((edge) => ({
		...edge,
		sourceHandle: CONTENT_FLOW_SOURCE_HANDLE_ID,
		targetHandle: CONTENT_FLOW_TARGET_HANDLE_ID,
	}));
}

export function resolveContentFlowConnection(
	project: ContentProjectDocument,
	connection: Pick<Connection, "source" | "target">,
): ResolvedContentConnection | null {
	if (!connection.source || !connection.target) return null;
	const sourceNode = project.graph.nodes.find((node) => node.id === connection.source);
	const targetNode = project.graph.nodes.find((node) => node.id === connection.target);
	if (!sourceNode || !targetNode) return null;
	return resolveContentConnection(project, sourceNode, targetNode);
}

export function getConnectionPointerPosition(event: MouseEvent | TouchEvent): { x: number; y: number } | null {
	if ("changedTouches" in event) {
		const touch = event.changedTouches[0];
		return touch ? { x: touch.clientX, y: touch.clientY } : null;
	}
	return { x: event.clientX, y: event.clientY };
}
