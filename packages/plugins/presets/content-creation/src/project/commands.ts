import type {
	TimelineSubtitleCue,
	TimelineSubtitlePreset,
	CanvasPosition,
	ContentAsset,
	ContentEdge,
	GenerationJob,
	ContentNode,
	ContentNodeData,
	ContentNodeKind,
	ContentNodeLayoutOwnership,
	ContentProjectDocument,
	ContentWorkflow,
	TimelineClip,
} from "./types";
import type { ContentVideoGenerationPlan } from "../generation/generation-intent";
import { contentNodeDataEqual } from "../node/content-node-data-equal";
import { resolveContentConnectionResult } from "../node/connections";
import { createDefaultContentNodeData } from "../node/definitions";
import { getContentNodeEmptySize, getContentNodeSize, isContentNodeEmpty } from "../node/geometry";
import type { ContentKeyframeSlotId } from "../node/keyframe-sources";
import { contentPromptText, createContentPromptDocument } from "../node/prompt-document";
import { PROMPT_REFERENCE_SLOT_ID } from "../node/prompt-sources";
import { getDefaultNodePurpose } from "./node-semantics";

function samePromptOptimization(
	left: ContentNodeData["promptOptimization"],
	right: ContentNodeData["promptOptimization"],
): boolean {
	if (left === right) return true;
	if (!left || !right) return false;
	return left.text === right.text && left.modelKey === right.modelKey && left.createdAt === right.createdAt;
}

export type ContentProjectCommand =
	| { type: "workflow.update"; workflow: Partial<ContentWorkflow> }
	| {
			type: "node.add";
			node: {
				id?: string;
				kind: ContentNodeKind;
				name?: string;
				purpose?: string;
				position: CanvasPosition;
				data?: ContentNode["data"];
				layoutOwnership?: ContentNodeLayoutOwnership;
			};
	  }
	| { type: "node.rename"; nodeId: string; name: string }
	| { type: "node.set-purpose"; nodeId: string; purpose: string }
	| { type: "node.update"; nodeId: string; data: ContentNode["data"] }
	| { type: "node.status"; nodeId: string; status: ContentNode["status"] }
	| { type: "node.move"; nodeId: string; position: CanvasPosition }
	| { type: "node.layout"; nodeId: string; position: CanvasPosition }
	| {
			type: "node.resize";
			nodeId: string;
			width: number;
			height: number;
			position?: CanvasPosition;
			/** Automatic layout/ratio resize keeps the node on automatic sizing. */
			automatic?: boolean;
		}
	| { type: "node.lock"; nodeId: string; locked: boolean }
	| {
			type: "node.duplicate";
			nodeId: string;
			id?: string;
			position?: CanvasPosition;
			layoutOwnership?: ContentNodeLayoutOwnership;
	  }
	| {
			type: "node.branch";
			nodeId: string;
			id?: string;
			position?: CanvasPosition;
	  }
	| {
			type: "node.bind-assets";
			sourceNodeId: string;
			targetNodeId: string;
			assetIds: string[];
			targetHandle: string;
			slotId: string;
	  }
	| {
			type: "node.set-keyframe-source";
			targetNodeId: string;
			slotId: ContentKeyframeSlotId;
			assetId: string;
			sourceNodeId?: string;
	  }
	| { type: "node.clear-keyframe-source"; targetNodeId: string; slotId: ContentKeyframeSlotId }
	| { type: "node.configure-generated-image-reference"; targetNodeId: string; referenceSourceNodeId: string }
	| { type: "node.configure-generation"; targetNodeId: string; plan: ContentVideoGenerationPlan }
	| { type: "node.delete"; nodeId: string }
	| {
			type: "edge.connect";
			id?: string;
			source: string;
			target: string;
			sourceHandle?: string;
			targetHandle?: string;
			role?: string;
	  }
	| { type: "edge.delete"; edgeId: string }
	| { type: "asset.add"; asset: ContentAsset }
	| {
			type: "job.start";
			job: { id: string; nodeId: string; providerId: string; modelId: string; outputAssetId: string };
	  }
	| {
			type: "job.attach";
			jobId: string;
			execution: NonNullable<GenerationJob["execution"]>;
			status: "queued" | "running";
			progress?: number;
	  }
	| { type: "job.update"; jobId: string; status: "queued" | "running"; progress?: number }
	| { type: "job.succeed"; jobId: string; asset: ContentAsset }
	| { type: "job.fail"; jobId: string; error: string; errorCode?: GenerationJob["errorCode"] }
	| { type: "job.cancel"; jobId: string }
	| {
			type: "timeline.clip.add";
			clip: Omit<TimelineClip, "id"> & { id?: string };
	  }
	| { type: "timeline.clip.move"; clipId: string; trackId: string; start: number }
	| { type: "timeline.clip.trim"; clipId: string; sourceIn: number; duration: number }
	| { type: "timeline.clip.delete"; clipId: string }
	| { type: "timeline.track.update"; trackId: string; muted?: boolean; hidden?: boolean }
	| { type: "timeline.subtitles.replace"; subtitles: TimelineSubtitleCue[] }
	| { type: "timeline.subtitle.add"; subtitle: TimelineSubtitleCue; index?: number }
	| {
			type: "timeline.subtitle.update";
			subtitleId: string;
			patch: Partial<Omit<TimelineSubtitleCue, "id">>;
	  }
	| { type: "timeline.subtitle.delete"; subtitleId: string }
	| { type: "timeline.subtitle-preset.set"; preset: TimelineSubtitlePreset }
	| { type: "timeline.subtitle-track.set"; hidden: boolean }
	| {
			type: "timeline.clip.update";
			clipId: string;
			start?: number;
			duration?: number;
			sourceIn?: number;
			speed?: number;
			trackId?: string;
			volume?: number;
			muted?: boolean;
			brightness?: number;
			contrast?: number;
			saturation?: number;
			transition?: "none" | "fade" | "dissolve" | "wipe";
			transitionDuration?: number;
	  };

export class ContentProjectCommandError extends Error {
	constructor(
		message: string,
		readonly code = "invalid-command",
		readonly details?: Record<string, unknown>,
	) {
		super(message);
	}
}

function assertFiniteNonNegative(value: number, field: string): void {
	if (!Number.isFinite(value) || value < 0) throw new ContentProjectCommandError(`${field} must be a finite non-negative number`);
}

function assertPosition(position: CanvasPosition): void {
	if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) {
		throw new ContentProjectCommandError("node position must contain finite coordinates");
	}
}

function assertNodeSize(width: number, height: number): void {
	if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
		throw new ContentProjectCommandError("node size must contain positive finite dimensions");
	}
}

function findNode(project: ContentProjectDocument, nodeId: string): ContentNode {
	const node = project.graph.nodes.find((candidate) => candidate.id === nodeId);
	if (!node) throw new ContentProjectCommandError(`node not found: ${nodeId}`);
	return node;
}

function replaceGeneratorMediaInputs(
	project: ContentProjectDocument,
	target: ContentNode,
): NonNullable<ContentNode["data"]["inputs"]> {
	project.graph.edges = project.graph.edges.filter(
		(edge) => edge.target !== target.id || edge.targetHandle === "prompt",
	);
	const preservedInputs = (target.data.inputs ?? []).filter(
		(binding) => binding.slotId === PROMPT_REFERENCE_SLOT_ID,
	);
	const preservedBindingIds = new Set(preservedInputs.map((binding) => binding.id));
	if (target.data.promptDocument) {
		target.data.promptDocument = {
			...target.data.promptDocument,
			segments: target.data.promptDocument.segments.filter(
				(segment) => segment.type !== "asset-reference" || preservedBindingIds.has(segment.bindingId),
			),
		};
	}
	return preservedInputs;
}

function findTrack(project: ContentProjectDocument, trackId: string) {
	const track = project.timeline.tracks.find((candidate) => candidate.id === trackId);
	if (!track) throw new ContentProjectCommandError(`track not found: ${trackId}`);
	return track;
}

function findClip(project: ContentProjectDocument, clipId: string) {
	for (const track of project.timeline.tracks) {
		const clip = track.clips.find((candidate) => candidate.id === clipId);
		if (clip) return { track, clip };
	}
	throw new ContentProjectCommandError(`clip not found: ${clipId}`);
}


function assertSubtitleCue(cue: TimelineSubtitleCue, label = "subtitle"): void {
	assertFiniteNonNegative(cue.startMs, `${label}.startMs`);
	assertFiniteNonNegative(cue.endMs, `${label}.endMs`);
	if (cue.endMs < cue.startMs) throw new ContentProjectCommandError(`${label}.endMs must not be before startMs`);
	if (typeof cue.text !== "string") throw new ContentProjectCommandError(`${label}.text must be a string`);
	if (cue.style !== undefined && cue.style !== "classic" && cue.style !== "cinema" && cue.style !== "vivid") {
		throw new ContentProjectCommandError(`${label}.style is invalid`);
	}
}

function findSubtitleIndex(project: ContentProjectDocument, subtitleId: string): number {
	const subtitles = project.timeline.subtitles ?? [];
	const byId = subtitles.findIndex((cue) => cue.id === subtitleId);
	if (byId >= 0) return byId;
	if (/^\d+$/.test(subtitleId)) {
		const index = Number(subtitleId);
		if (index >= 0 && index < subtitles.length) return index;
	}
	throw new ContentProjectCommandError(`subtitle not found: ${subtitleId}`);
}

function findJob(project: ContentProjectDocument, jobId: string): GenerationJob {
	const job = project.jobs.find((candidate) => candidate.id === jobId);
	if (!job) throw new ContentProjectCommandError(`job not found: ${jobId}`);
	return job;
}

function assertWorkflow(project: ContentProjectDocument): void {
	if (!project.workflow.title.trim()) throw new ContentProjectCommandError("workflow title must not be empty");
	for (const deliverable of project.workflow.deliverables) {
		if (!project.graph.nodes.some((node) => node.id === deliverable.fromNode)) {
			throw new ContentProjectCommandError(`deliverable node not found: ${deliverable.fromNode}`);
		}
	}
}

function applyCommand(project: ContentProjectDocument, command: ContentProjectCommand, now: string): void {
	switch (command.type) {
		case "workflow.update": {
			if (command.workflow.title !== undefined) project.workflow.title = command.workflow.title;
			if (command.workflow.objective !== undefined) project.workflow.objective = command.workflow.objective;
			if (command.workflow.deliverables !== undefined) {
				project.workflow.deliverables = structuredClone(command.workflow.deliverables);
			}
			return;
		}
		case "node.add": {
			assertPosition(command.node.position);
			const id = command.node.id ?? crypto.randomUUID();
			if (project.graph.nodes.some((node) => node.id === id)) {
				throw new ContentProjectCommandError(`node already exists: ${id}`);
			}
			const data = createDefaultContentNodeData(command.node.kind, command.node.data);
			const size = isContentNodeEmpty(command.node.kind, data)
				? getContentNodeEmptySize(command.node.kind, data.aspectRatio)
				: getContentNodeSize(command.node.kind, data.aspectRatio);
			project.graph.nodes.push({
				id,
				kind: command.node.kind,
				name: command.node.name?.trim() || defaultNodeName(project, command.node.kind),
				purpose: command.node.purpose?.trim() || getDefaultNodePurpose(command.node.kind),
				position: command.node.position,
				...size,
				layoutOwnership: command.node.layoutOwnership ?? "user",
				status: "idle",
				data,
			});
			return;
		}
		case "node.rename": {
			const name = command.name.trim();
			if (!name) throw new ContentProjectCommandError("node name must not be empty");
			findNode(project, command.nodeId).name = name;
			return;
		}
		case "node.set-purpose": {
			const purpose = command.purpose.trim();
			if (!purpose) throw new ContentProjectCommandError("node purpose must not be empty");
			findNode(project, command.nodeId).purpose = purpose;
			return;
		}
		case "node.update": {
			const node = findNode(project, command.nodeId);
			const nextData = { ...node.data, ...command.data };
			if (command.data.prompt !== undefined) {
				const incomingDocument = command.data.promptDocument;
				const documentMatchesPrompt =
					incomingDocument !== undefined &&
					contentPromptText(incomingDocument) === command.data.prompt.trim();
				if (!documentMatchesPrompt) {
					nextData.promptDocument = createContentPromptDocument({
						...nextData,
						promptDocument: undefined,
					});
				}
				// An edited prompt supersedes the stored optimized draft unless this update supplies a fresh one.
				const promptChanged = command.data.prompt !== (node.data.prompt ?? "");
				const reusesStoredOptimization =
					command.data.promptOptimization === undefined ||
					samePromptOptimization(command.data.promptOptimization, node.data.promptOptimization);
				if (promptChanged && reusesStoredOptimization) {
					nextData.promptOptimization = undefined;
				}
			}
			node.data = nextData;
			return;
		}
		case "node.status": {
			findNode(project, command.nodeId).status = command.status;
			return;
		}
		case "node.move": {
			assertPosition(command.position);
			const node = findNode(project, command.nodeId);
			if (node.locked) throw new ContentProjectCommandError(`node is locked: ${command.nodeId}`);
			node.position = command.position;
			node.layoutOwnership = "user";
			return;
		}
		case "node.layout": {
			assertPosition(command.position);
			const node = findNode(project, command.nodeId);
			if (node.locked) throw new ContentProjectCommandError(`node is locked: ${command.nodeId}`);
			node.position = command.position;
			return;
		}
		case "node.resize": {
			assertNodeSize(command.width, command.height);
			const node = findNode(project, command.nodeId);
			if (node.locked) throw new ContentProjectCommandError(`node is locked: ${command.nodeId}`);
			node.width = command.width;
			node.height = command.height;
			if (command.automatic) delete node.manualSize;
			else node.manualSize = true;
			node.layoutOwnership = "user";
			if (command.position) {
				assertPosition(command.position);
				node.position = command.position;
			}
			return;
		}
		case "node.lock": {
			findNode(project, command.nodeId).locked = command.locked;
			return;
		}
		case "node.duplicate": {
			const source = findNode(project, command.nodeId);
			const position = command.position ?? { x: source.position.x + 40, y: source.position.y + 40 };
			const id = command.id ?? crypto.randomUUID();
			assertPosition(position);
			if (project.graph.nodes.some((node) => node.id === id)) {
				throw new ContentProjectCommandError(`node already exists: ${id}`);
			}
			project.graph.nodes.push({
				...structuredClone(source),
				id,
				position,
				locked: false,
				layoutOwnership: command.layoutOwnership ?? "user",
				status: "idle",
			});
			return;
		}
		case "node.branch": {
			const source = findNode(project, command.nodeId);
			const id = command.id ?? crypto.randomUUID();
			if (project.graph.nodes.some((node) => node.id === id)) {
				throw new ContentProjectCommandError(`node already exists: ${id}`);
			}
			const position = command.position ?? {
				x: source.position.x + 30,
				y: source.position.y + 220,
			};
			assertPosition(position);
			const data = structuredClone(source.data);
			delete data.outputText;
			delete data.errorMessage;
			const sourceName = source.name?.trim();
			project.graph.nodes.push({
				...structuredClone(source),
				id,
				name: sourceName ? `${sourceName} (Branch B)` : "Branch B",
				position,
				locked: false,
				layoutOwnership: "user",
				status: "idle",
				data,
			});
			const incoming = project.graph.edges.filter((edge) => edge.target === source.id);
			for (const edge of incoming) {
				project.graph.edges.push({
					...structuredClone(edge),
					id: crypto.randomUUID(),
					target: id,
				});
			}
			return;
		}
		case "node.bind-assets": {
			const source = findNode(project, command.sourceNodeId);
			const target = findNode(project, command.targetNodeId);
			if (source.kind !== "asset") {
				throw new ContentProjectCommandError("asset binding source must be an asset node", "asset-binding-source-invalid");
			}
			if (target.kind !== "image-generator" && target.kind !== "video-generator") {
				throw new ContentProjectCommandError(
					"asset binding target must be an image or video generator",
					"asset-binding-target-invalid",
				);
			}
			const sourceAssetIds = new Set(source.data.assetIds ?? []);
			for (const assetId of command.assetIds) {
				if (!sourceAssetIds.has(assetId)) {
					throw new ContentProjectCommandError(
						`asset is not present in source node: ${assetId}`,
						"asset-binding-asset-not-found",
					);
				}
				const asset = project.assets.find((candidate) => candidate.id === assetId);
				if (!asset || !assetKindMatchesSlot(asset.kind, command.slotId)) {
					throw new ContentProjectCommandError(
						`asset is incompatible with ${command.slotId}: ${assetId}`,
						"asset-binding-type-mismatch",
					);
				}
			}
			applyCommand(
				project,
				{
					type: "edge.connect",
					source: source.id,
					target: target.id,
					targetHandle: command.targetHandle,
					role: command.slotId,
				},
				now,
			);
			const inputs = [...(target.data.inputs ?? [])];
			for (const assetId of command.assetIds) {
				if (
					inputs.some(
						(binding) =>
							binding.assetId === assetId &&
							binding.sourceNodeId === source.id &&
							binding.slotId === command.slotId,
					)
				) {
					continue;
				}
				inputs.push({ id: crypto.randomUUID(), assetId, slotId: command.slotId, sourceNodeId: source.id });
			}
			target.data.inputs = inputs;
			return;
		}
		case "node.set-keyframe-source": {
			const target = findNode(project, command.targetNodeId);
			if (target.kind !== "video-generator") {
				throw new ContentProjectCommandError(
					"keyframe target must be a video generator",
					"keyframe-target-invalid",
				);
			}
			const asset = project.assets.find((candidate) => candidate.id === command.assetId);
			if (!asset || asset.kind !== "image") {
				throw new ContentProjectCommandError(
					`keyframe source must be an existing image: ${command.assetId}`,
					"keyframe-asset-invalid",
				);
			}
			clearKeyframeSource(project, target, command.slotId);
			if (!command.sourceNodeId) {
				target.data.inputs = [
					...(target.data.inputs ?? []),
					{ id: crypto.randomUUID(), assetId: asset.id, slotId: command.slotId },
				];
				return;
			}

			const source = findNode(project, command.sourceNodeId);
			if (source.kind === "asset") {
				if (!new Set(source.data.assetIds ?? []).has(asset.id)) {
					throw new ContentProjectCommandError(
						`keyframe asset is not present in source node: ${asset.id}`,
						"keyframe-source-asset-missing",
					);
				}
				connectKeyframeSource(project, source.id, target.id, command.slotId, now);
				target.data.inputs = [
					...(target.data.inputs ?? []),
					{
						id: crypto.randomUUID(),
						assetId: asset.id,
						slotId: command.slotId,
						sourceNodeId: source.id,
					},
				];
				return;
			}
			if (source.kind !== "image-generator" || source.data.assetId !== asset.id) {
				throw new ContentProjectCommandError(
					"keyframe node output must be an available image-generator result",
					"keyframe-source-node-invalid",
				);
			}
			connectKeyframeSource(project, source.id, target.id, command.slotId, now);
			return;
		}
		case "node.clear-keyframe-source": {
			const target = findNode(project, command.targetNodeId);
			if (target.kind !== "video-generator") {
				throw new ContentProjectCommandError(
					"keyframe target must be a video generator",
					"keyframe-target-invalid",
				);
			}
			clearKeyframeSource(project, target, command.slotId);
			return;
		}
		case "node.configure-generated-image-reference": {
			const target = findNode(project, command.targetNodeId);
			if (target.kind !== "image-generator") {
				throw new ContentProjectCommandError(
					"image generation configuration target must be an image generator",
					"image-generation-configuration-target-invalid",
				);
			}
			const preservedInputs = replaceGeneratorMediaInputs(project, target);
			const source = findNode(project, command.referenceSourceNodeId);
			if (source.kind !== "image-generator") {
				throw new ContentProjectCommandError(
					"generated image reference source must be an image generator",
					"image-generation-reference-source-invalid",
				);
			}
			applyCommand(project, {
				type: "edge.connect",
				source: source.id,
				target: target.id,
				targetHandle: "reference",
				role: "referenceImages",
			}, now);
			target.data = {
				...target.data,
				providerId: undefined,
				modelId: undefined,
				modeId: "image-to-image",
				inputs: preservedInputs,
			};
			return;
		}
		case "node.configure-generation": {
			const target = findNode(project, command.targetNodeId);
			if (target.kind !== "video-generator") {
				throw new ContentProjectCommandError(
					"generation configuration target must be a video generator",
					"generation-configuration-target-invalid",
				);
			}
			const preservedInputs = replaceGeneratorMediaInputs(project, target);
			const nextInputs = [...preservedInputs];
			for (const binding of command.plan.bindings) {
				const source = findNode(project, binding.sourceNodeId);
				const sourceKind = source.kind === "image-generator"
					? "image"
					: source.kind === "video-generator"
						? "video"
						: null;
				if (source.kind !== "asset" && sourceKind !== binding.kind) {
					throw new ContentProjectCommandError(
						`generation source kind does not match ${binding.slotId}: ${source.id}`,
						"generation-source-kind-mismatch",
					);
				}
				if (source.kind === "asset") {
					const sourceAssetIds = new Set(source.data.assetIds ?? []);
					if (binding.assetIds.length === 0) {
						throw new ContentProjectCommandError(
							"asset generation sources require selected assets",
							"generation-source-assets-required",
						);
					}
					for (const assetId of binding.assetIds) {
						const asset = project.assets.find((candidate) => candidate.id === assetId);
						if (!sourceAssetIds.has(assetId) || asset?.kind !== binding.kind) {
							throw new ContentProjectCommandError(
								`generation source asset is unavailable or incompatible: ${assetId}`,
								"generation-source-asset-invalid",
							);
						}
						nextInputs.push({
							id: crypto.randomUUID(),
							assetId,
							slotId: binding.slotId,
							sourceNodeId: source.id,
						});
					}
				} else if (binding.assetIds.length > 0) {
					throw new ContentProjectCommandError(
						"generated node sources bind their future output and cannot include asset IDs",
						"generation-source-assets-unexpected",
					);
				}
				applyCommand(project, {
					type: "edge.connect",
					source: source.id,
					target: target.id,
					targetHandle: binding.targetHandle,
					role: binding.slotId,
				}, now);
			}
			target.data = {
				...target.data,
				providerId: command.plan.providerId,
				modelId: command.plan.modelId,
				modeId: command.plan.modeId,
				inputs: nextInputs,
			};
			return;
		}
		case "node.delete": {
			findNode(project, command.nodeId);
			if (
				project.jobs.some(
					(job) => job.nodeId === command.nodeId && (job.status === "queued" || job.status === "running"),
				)
			) {
				throw new ContentProjectCommandError(
					`node has an active generation job: ${command.nodeId}`,
					"node-active-generation",
				);
			}
			project.graph.nodes = project.graph.nodes.filter((node) => node.id !== command.nodeId);
			project.graph.edges = project.graph.edges.filter(
				(edge) => edge.source !== command.nodeId && edge.target !== command.nodeId,
			);
			for (const track of project.timeline.tracks) {
				track.clips = track.clips.filter((clip) => clip.sourceNodeId !== command.nodeId);
			}
			project.jobs = project.jobs.filter((job) => job.nodeId !== command.nodeId);
			project.workflow.deliverables = project.workflow.deliverables.filter(
				(deliverable) => deliverable.fromNode !== command.nodeId,
			);
			for (const node of project.graph.nodes) {
				const removedBindingIds = new Set(
					(node.data.inputs ?? [])
						.filter((binding) => binding.sourceNodeId === command.nodeId)
						.map((binding) => binding.id),
				);
				node.data.inputs = (node.data.inputs ?? []).filter(
					(binding) => binding.sourceNodeId !== command.nodeId,
				);
				if (node.data.promptDocument && removedBindingIds.size > 0) {
					node.data.promptDocument = {
						...node.data.promptDocument,
						segments: node.data.promptDocument.segments.filter(
							(segment) => segment.type !== "asset-reference" || !removedBindingIds.has(segment.bindingId),
						),
					};
				}
			}
			return;
		}
		case "edge.connect": {
			if (command.source === command.target) throw new ContentProjectCommandError("a node cannot connect to itself");
			if (command.id && project.graph.edges.some((edge) => edge.id === command.id)) {
				throw new ContentProjectCommandError(`edge already exists: ${command.id}`);
			}
			const sourceNode = findNode(project, command.source);
			const targetNode = findNode(project, command.target);
			const resolution = resolveContentConnectionResult(
				project,
				sourceNode,
				targetNode,
				command.sourceHandle,
				command.targetHandle,
			);
			if (!resolution.ok) {
				throw new ContentProjectCommandError(
					connectionFailureMessage(resolution.code, resolution.cyclePath),
					`connection-${resolution.code}`,
					{
						sourceNodeId: sourceNode.id,
						targetNodeId: targetNode.id,
						...(resolution.cyclePath ? { cyclePath: resolution.cyclePath } : {}),
						...(resolution.availableSourceHandles
							? { availableSourceHandles: resolution.availableSourceHandles }
							: {}),
						...(resolution.availableTargetHandles
							? { availableTargetHandles: resolution.availableTargetHandles }
							: {}),
					},
				);
			}
			const connection = resolution.connection;
			if (
				project.graph.edges.some(
					(edge) =>
						edge.source === command.source &&
						edge.target === command.target &&
						(edge.sourceHandle ?? connection.sourceHandle) === connection.sourceHandle &&
						(edge.targetHandle ?? connection.targetHandle) === connection.targetHandle &&
						(edge.role ?? null) === (command.role ?? null),
				)
			)
				return;
			const edge: ContentEdge = {
				id: command.id ?? crypto.randomUUID(),
				source: command.source,
				target: command.target,
				sourceHandle: connection.sourceHandle,
				targetHandle: connection.targetHandle,
				...(command.role ? { role: command.role } : {}),
			};
			project.graph.edges.push(edge);
			return;
		}
		case "edge.delete": {
			const edge = project.graph.edges.find((candidate) => candidate.id === command.edgeId);
			if (!edge) {
				throw new ContentProjectCommandError(`edge not found: ${command.edgeId}`);
			}
			project.graph.edges = project.graph.edges.filter((edge) => edge.id !== command.edgeId);
			const target = findNode(project, edge.target);
			if (edge.targetHandle === "prompt") {
				if (target.data.promptSourceNodeId === edge.source) target.data.promptSourceNodeId = null;
				if (target.data.promptDocument) {
					target.data.promptDocument = {
						...target.data.promptDocument,
						segments: target.data.promptDocument.segments.filter(
							(segment) => segment.type !== "prompt-reference" || segment.sourceNodeId !== edge.source,
						),
					};
				}
			} else {
				const removedBindingIds = new Set(
					(target.data.inputs ?? [])
						.filter(
							(binding) => binding.sourceNodeId === edge.source && (!edge.role || binding.slotId === edge.role),
						)
						.map((binding) => binding.id),
				);
				target.data.inputs = (target.data.inputs ?? []).filter((binding) => !removedBindingIds.has(binding.id));
				if (target.data.promptDocument && removedBindingIds.size > 0) {
					target.data.promptDocument = {
						...target.data.promptDocument,
						segments: target.data.promptDocument.segments.filter(
							(segment) => segment.type !== "asset-reference" || !removedBindingIds.has(segment.bindingId),
						),
					};
				}
			}
			return;
		}
		case "asset.add": {
			if (project.assets.some((asset) => asset.id === command.asset.id)) {
				throw new ContentProjectCommandError(`asset already exists: ${command.asset.id}`);
			}
			project.assets.push(structuredClone(command.asset));
			return;
		}
		case "job.start": {
			const node = findNode(project, command.job.nodeId);
			if (project.jobs.some((job) => job.id === command.job.id)) {
				throw new ContentProjectCommandError(`job already exists: ${command.job.id}`);
			}
			if (project.jobs.some((job) => job.nodeId === node.id && (job.status === "queued" || job.status === "running"))) {
				throw new ContentProjectCommandError(`node already has an active job: ${node.id}`);
			}
			project.jobs.push({
				id: command.job.id,
				nodeId: node.id,
				provider: command.job.providerId,
				model: command.job.modelId,
				status: "queued",
				progress: 0,
				outputAssetId: command.job.outputAssetId,
				createdAt: now,
				updatedAt: now,
			});
			node.status = "queued";
			return;
		}
		case "job.attach": {
			const job = findJob(project, command.jobId);
			if (job.status !== "queued" && job.status !== "running") return;
			job.execution = structuredClone(command.execution);
			job.status = command.status;
			job.progress = normalizeJobProgress(command.progress, job.progress);
			job.updatedAt = now;
			findNode(project, job.nodeId).status = command.status;
			return;
		}
		case "job.update": {
			const job = findJob(project, command.jobId);
			if (job.status !== "queued" && job.status !== "running") return;
			job.status = command.status;
			job.progress = normalizeJobProgress(command.progress, job.progress);
			job.updatedAt = now;
			findNode(project, job.nodeId).status = command.status;
			return;
		}
		case "job.succeed": {
			const job = findJob(project, command.jobId);
			if (job.status === "cancelled") return;
			if (project.assets.some((asset) => asset.id === command.asset.id)) {
				throw new ContentProjectCommandError(`asset already exists: ${command.asset.id}`);
			}
			project.assets.push(structuredClone(command.asset));
			job.status = "succeeded";
			job.progress = 1;
			job.assetId = command.asset.id;
			job.error = undefined;
			job.errorCode = undefined;
			job.updatedAt = now;
			const node = findNode(project, job.nodeId);
			node.status = "succeeded";
			node.data.assetId = command.asset.id;
			return;
		}
		case "job.fail": {
			const job = findJob(project, command.jobId);
			if (job.status === "cancelled") return;
			job.status = "failed";
			job.progress = 1;
			job.error = command.error;
			job.errorCode = command.errorCode;
			job.updatedAt = now;
			findNode(project, job.nodeId).status = "failed";
			return;
		}
		case "job.cancel": {
			const job = findJob(project, command.jobId);
			if (job.status !== "queued" && job.status !== "running") return;
			job.status = "cancelled";
			job.progress = 0;
			job.error = undefined;
			job.errorCode = undefined;
			job.updatedAt = now;
			findNode(project, job.nodeId).status = "idle";
			return;
		}
		case "timeline.clip.add": {
			assertFiniteNonNegative(command.clip.start, "clip.start");
			assertFiniteNonNegative(command.clip.sourceIn, "clip.sourceIn");
			if (!Number.isFinite(command.clip.duration) || command.clip.duration <= 0) {
				throw new ContentProjectCommandError("clip.duration must be positive");
			}
			if (!Number.isFinite(command.clip.speed) || command.clip.speed <= 0) {
				throw new ContentProjectCommandError("clip.speed must be positive");
			}
			if (command.clip.sourceNodeId) findNode(project, command.clip.sourceNodeId);
			if (command.clip.assetId && !project.assets.some((asset) => asset.id === command.clip.assetId)) {
				throw new ContentProjectCommandError(`asset not found: ${command.clip.assetId}`);
			}
			if (!command.clip.sourceNodeId && !command.clip.assetId) {
				throw new ContentProjectCommandError("clip requires sourceNodeId or assetId");
			}
			const track = findTrack(project, command.clip.trackId);
			const id = command.clip.id ?? crypto.randomUUID();
			if (project.timeline.tracks.some((candidate) => candidate.clips.some((clip) => clip.id === id))) {
				throw new ContentProjectCommandError(`clip already exists: ${id}`);
			}
			track.clips.push({ ...command.clip, id });
			return;
		}
		case "timeline.clip.move": {
			assertFiniteNonNegative(command.start, "clip.start");
			const found = findClip(project, command.clipId);
			const target = findTrack(project, command.trackId);
			found.clip.start = command.start;
			if (found.track.id !== target.id) {
				found.track.clips = found.track.clips.filter((clip) => clip.id !== command.clipId);
				found.clip.trackId = target.id;
				target.clips.push(found.clip);
			}
			return;
		}
		case "timeline.clip.trim": {
			assertFiniteNonNegative(command.sourceIn, "clip.sourceIn");
			if (!Number.isFinite(command.duration) || command.duration <= 0) {
				throw new ContentProjectCommandError("clip.duration must be positive");
			}
			const { clip } = findClip(project, command.clipId);
			clip.sourceIn = command.sourceIn;
			clip.duration = command.duration;
			return;
		}
		case "timeline.clip.delete": {
			const { track } = findClip(project, command.clipId);
			track.clips = track.clips.filter((clip) => clip.id !== command.clipId);
			return;
		}
		case "timeline.clip.update": {
			const { track, clip } = findClip(project, command.clipId);
			if (command.start !== undefined) {
				assertFiniteNonNegative(command.start, "clip.start");
				clip.start = command.start;
			}
			if (command.duration !== undefined) {
				if (!Number.isFinite(command.duration) || command.duration <= 0) {
					throw new ContentProjectCommandError("clip.duration must be positive");
				}
				clip.duration = command.duration;
			}
			if (command.sourceIn !== undefined) {
				assertFiniteNonNegative(command.sourceIn, "clip.sourceIn");
				clip.sourceIn = command.sourceIn;
			}
			if (command.speed !== undefined) {
				if (!Number.isFinite(command.speed) || command.speed <= 0) {
					throw new ContentProjectCommandError("clip.speed must be positive");
				}
				clip.speed = command.speed;
			}
			if (command.volume !== undefined) clip.volume = Math.min(4, Math.max(0, command.volume));
			if (command.muted !== undefined) clip.muted = command.muted;
			if (command.brightness !== undefined) clip.brightness = Math.min(1, Math.max(-1, command.brightness));
			if (command.contrast !== undefined) clip.contrast = Math.min(2, Math.max(0.2, command.contrast));
			if (command.saturation !== undefined) clip.saturation = Math.min(3, Math.max(0, command.saturation));
			if (command.transition !== undefined) clip.transition = command.transition;
			if (command.transitionDuration !== undefined) clip.transitionDuration = Math.min(5, Math.max(0, command.transitionDuration));
			if (command.trackId !== undefined && command.trackId !== track.id) {
				const target = findTrack(project, command.trackId);
				if (target.kind !== track.kind) throw new ContentProjectCommandError("clip track kind mismatch");
				track.clips = track.clips.filter((candidate) => candidate.id !== clip.id);
				clip.trackId = target.id;
				target.clips.push(clip);
			}
			return;
		}
		case "timeline.track.update": {
			const track = findTrack(project, command.trackId);
			if (command.muted !== undefined) {
				if (typeof command.muted !== "boolean") throw new ContentProjectCommandError("track.muted must be a boolean");
				track.muted = command.muted;
			}
			if (command.hidden !== undefined) {
				if (typeof command.hidden !== "boolean") throw new ContentProjectCommandError("track.hidden must be a boolean");
				track.hidden = command.hidden;
			}
			return;
		}
		case "timeline.subtitles.replace": {
			if (!Array.isArray(command.subtitles)) throw new ContentProjectCommandError("subtitles must be an array");
			for (const cue of command.subtitles) assertSubtitleCue(cue);
			project.timeline.subtitles = structuredClone(command.subtitles);
			return;
		}
		case "timeline.subtitle.add": {
			assertSubtitleCue(command.subtitle);
			const subtitles = project.timeline.subtitles ?? [];
			const cue = structuredClone(command.subtitle);
			if (command.index !== undefined) {
				if (!Number.isInteger(command.index) || command.index < 0 || command.index > subtitles.length) {
					throw new ContentProjectCommandError("subtitle.index is out of bounds");
				}
				subtitles.splice(command.index, 0, cue);
			} else {
				subtitles.push(cue);
			}
			project.timeline.subtitles = subtitles;
			return;
		}
		case "timeline.subtitle.update": {
			const subtitles = project.timeline.subtitles ?? [];
			const index = findSubtitleIndex(project, command.subtitleId);
			const merged: TimelineSubtitleCue = { ...subtitles[index]!, ...command.patch };
			assertSubtitleCue(merged);
			subtitles[index] = merged;
			project.timeline.subtitles = subtitles;
			return;
		}
		case "timeline.subtitle.delete": {
			const subtitles = project.timeline.subtitles ?? [];
			const index = findSubtitleIndex(project, command.subtitleId);
			subtitles.splice(index, 1);
			project.timeline.subtitles = subtitles;
			return;
		}
		case "timeline.subtitle-preset.set": {
			if (command.preset !== "classic" && command.preset !== "cinema" && command.preset !== "vivid") {
				throw new ContentProjectCommandError("subtitle preview preset is invalid");
			}
			project.timeline.subtitlePreset = command.preset;
			return;
		}
		case "timeline.subtitle-track.set": {
			if (typeof command.hidden !== "boolean") {
				throw new ContentProjectCommandError("subtitleTrackHidden must be a boolean");
			}
			project.timeline.subtitleTrackHidden = command.hidden;
			return;
		}
	}
}

function connectionFailureMessage(code: string, cyclePath?: readonly string[]): string {
	if (code === "would-create-cycle") {
		return cyclePath?.length
			? `connection would create a cycle: ${cyclePath.join(" -> ")}`
			: "connection would create a cycle";
	}
	if (code === "source-port-not-found") return "connection source port does not exist";
	if (code === "target-port-not-found") return "connection target port does not exist";
	if (code === "type-mismatch") return "connection node port types are incompatible";
	if (code === "target-occupied") return "connection target port is already occupied";
	return "a node cannot connect to itself";
}

function normalizeJobProgress(progress: number | undefined, fallback: number): number {
	if (progress === undefined || !Number.isFinite(progress)) return fallback;
	return Math.max(0, Math.min(1, progress));
}

function assetKindMatchesSlot(kind: ContentAsset["kind"], slotId: string): boolean {
	if (slotId === "firstFrame" || slotId === "lastFrame" || slotId === "referenceImages") return kind === "image";
	if (slotId === "referenceVideos" || slotId === "referenceVideo" || slotId === "sourceVideo") return kind === "video";
	if (slotId === "referenceAudios" || slotId === "referenceAudio") return kind === "audio";
	return false;
}

function clearKeyframeSource(
	project: ContentProjectDocument,
	target: ContentNode,
	slotId: ContentKeyframeSlotId,
): void {
	const removedBindingIds = new Set(
		(target.data.inputs ?? []).filter((binding) => binding.slotId === slotId).map((binding) => binding.id),
	);
	target.data.inputs = (target.data.inputs ?? []).filter((binding) => binding.slotId !== slotId);
	project.graph.edges = project.graph.edges.filter(
		(edge) => edge.target !== target.id || edge.role !== slotId,
	);
	if (target.data.promptDocument && removedBindingIds.size > 0) {
		target.data.promptDocument = {
			...target.data.promptDocument,
			segments: target.data.promptDocument.segments.filter(
				(segment) => segment.type !== "asset-reference" || !removedBindingIds.has(segment.bindingId),
			),
		};
	}
}

function connectKeyframeSource(
	project: ContentProjectDocument,
	sourceNodeId: string,
	targetNodeId: string,
	slotId: ContentKeyframeSlotId,
	now: string,
): void {
	const rolelessEdge = project.graph.edges.find(
		(edge) =>
			edge.source === sourceNodeId &&
			edge.target === targetNodeId &&
			(edge.targetHandle ?? "image") === "image" &&
			!edge.role,
	);
	if (rolelessEdge) {
		rolelessEdge.role = slotId;
		return;
	}
	applyCommand(
		project,
		{
			type: "edge.connect",
			source: sourceNodeId,
			target: targetNodeId,
			targetHandle: "image",
			role: slotId,
		},
		now,
	);
}

function defaultNodeName(project: ContentProjectDocument, kind: ContentNodeKind): string {
	const ordinal = project.graph.nodes.filter((node) => node.kind === kind).length + 1;
	return `${kind} ${ordinal}`;
}

export function applyContentProjectCommands(
	project: ContentProjectDocument,
	commands: readonly ContentProjectCommand[],
	now = new Date().toISOString(),
): ContentProjectDocument {
	if (commands.length === 0) return project;
	if (commands.length === 1) {
		const command = commands[0];
		if (command?.type === "node.update") {
			const node = findNode(project, command.nodeId);
			if (contentNodeDataEqual(node.data, { ...node.data, ...command.data })) return project;
		}
		if (command?.type === "job.update") {
			const job = findJob(project, command.jobId);
			const progress = normalizeJobProgress(command.progress, job.progress);
			if (job.status === command.status && job.progress === progress) return project;
		}
	}
	const next = structuredClone(project);
	for (const command of commands) applyCommand(next, command, now);
	assertWorkflow(next);
	next.revision = project.revision + 1;
	next.updatedAt = now;
	return next;
}
