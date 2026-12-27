import { PluginMediaError } from "@astravia-org/plugin-sdk";
import type {
	ContentAsset,
	ContentNode,
	ContentNodeInputBinding,
	ContentProjectDocument,
	GenerationJob,
} from "../project/types";
import {
	isContentInputBindingAvailable,
	listConnectedContentAssets,
} from "../node/material-assets";
import {
	listConnectedPromptSources,
	PROMPT_REFERENCE_SLOT_ID,
	resolveConnectedPromptSources,
	resolveContentPrompt,
	type ConnectedPromptSource,
} from "../node/prompt-sources";
import {
	appendContentPromptReferences,
	createContentPromptDocument,
} from "../node/prompt-document";
import type { ContentCreationWorkspace } from "../project/workspace";
import type { ContentHistoryMetadata } from "../project/history";
import { isStaleContentCommandError } from "../project/dispatch-errors";
import { joinContentPath } from "../shared/path";
import {
	assignContentReferenceSlots,
	isContentReferenceSlotCompatibleWithMode,
	isContentReferenceSlotDeclared,
	isStrictContentGenerationMode,
	listAcceptedReferenceKinds,
	outputKindForNodeKind,
	shouldResolveStrictContentGenerationMode,
	slotIdForReferenceKind,
	type ContentReferenceShape,
} from "./model-inputs";
import { resolveContentAspectRatio } from "./aspect-ratio";
import { inferImageDimensionsFromBase64 } from "./image-dimensions";
import { resolveSupportedModelOption } from "./model-options";
import type { ContentProviderRegistry } from "./provider-registry";
import type {
	ContentArtifactStore,
	ContentGenerationOutputKind,
	ContentGenerationReference,
	ContentModelDescriptor,
	ContentProviderGenerationContext,
	ImportedContentAsset,
	ImportedContentReference,
} from "./types";
import {
	assetKindForMimeType,
	ContentAssetImportService,
	extensionForMimeType,
} from "./asset-import-service";
import {
	serializeImageEditInstructions,
	type ContentImageEditRequest,
} from "../image-edit/image-edit-document";

function requireNode(project: ContentProjectDocument, nodeId: string): ContentNode {
	const node = project.graph.nodes.find((candidate) => candidate.id === nodeId);
	if (!node) throw new Error(`content node not found: ${nodeId}`);
	return node;
}

interface ReferenceCandidate {
	id: string;
	asset: ContentAsset;
	slotId?: string;
	origin: "binding" | "edge" | "prompt" | "edit-source";
}

export class ContentGenerationService {
	private readonly jobControllers = new Map<string, AbortController>();
	private readonly activeJobIds = new Set<string>();
	private disposed = false;
	private readonly assetImports: ContentAssetImportService;

	constructor(
		private readonly workspace: ContentCreationWorkspace,
		private readonly providers: ContentProviderRegistry,
		private readonly artifacts: ContentArtifactStore,
		assetImports?: ContentAssetImportService,
	) {
		this.assetImports = assetImports ?? new ContentAssetImportService(workspace, artifacts);
	}

	dispose(): void {
		this.disposed = true;
		const reason = new DOMException("Content generation runtime was disposed", "AbortError");
		for (const controller of this.jobControllers.values()) controller.abort(reason);
		this.jobControllers.clear();
	}

	/** Cancel one active job without touching sibling jobs running on other nodes. */
	async cancelJob(cwd: string | null, jobId: string): Promise<ContentProjectDocument> {
		const project = await this.workspace.load(cwd);
		const job = project.jobs.find((candidate) => candidate.id === jobId);
		// A job disappears when its node or the canvas is cleared while a late cancel arrives.
		if (!job) return project;
		if (job.status !== "queued" && job.status !== "running") return project;
		const controller = this.jobControllers.get(jobId);
		controller?.abort(new DOMException("cancelled", "AbortError"));
		try {
			return await this.workspace.dispatch(
				cwd,
				[{ type: "job.cancel", jobId }],
				undefined,
				{ record: false },
			);
		} catch (error) {
			if (isStaleContentCommandError(error)) return await this.workspace.load(cwd);
			throw error;
		}
	}

	listModels(outputKind?: ContentGenerationOutputKind): ContentModelDescriptor[] {
		return this.providers.listModels(outputKind);
	}

	async importAssets(
		cwd: string | null,
		nodeId: string,
		files: readonly ImportedContentAsset[],
		history?: ContentHistoryMetadata,
	): Promise<ContentProjectDocument> {
		return (await this.assetImports.import(cwd, files, { targetNodeId: nodeId, history })).project;
	}

	async importProjectAssets(
		cwd: string | null,
		files: readonly ImportedContentAsset[],
		history?: ContentHistoryMetadata,
	) {
		return await this.assetImports.import(cwd, files, { attachToCanvas: false, history });
	}

	async importReferences(
		cwd: string | null,
		nodeId: string,
		files: readonly ImportedContentReference[],
		preferredSlotId?: string,
	): Promise<ContentProjectDocument> {
		if (files.length === 0) return await this.workspace.load(cwd);
		const project = await this.workspace.load(cwd);
		const node = requireNode(project, nodeId);
		if (node.kind === "prompt") {
			return await this.importPromptReferences(cwd, node, files);
		}
		const outputKind = requireOutputKind(node);
		const existingBindings = node.data.inputs ?? [];
		const promptSources = listConnectedPromptSources(project, node.id);
		const selectedPrompts = resolveConnectedPromptSources(promptSources, node.data);
		const existingCandidates = listGenerationReferenceCandidates(project, node, selectedPrompts);
		const model = findSelectedModel(this.listModels(outputKind), node, existingCandidates);
		if (!model) throw new Error("no compatible content model is configured");

		const currentAssignment = assignReferenceCandidates(model, existingCandidates, node.data.modeId).assignment;
		const nextShapes = [...currentAssignment.references];
		const pending: Array<{
			asset: ContentAsset;
			binding: ContentNodeInputBinding;
			file: ImportedContentReference;
		}> = [];
		for (const file of files) {
			const kind = assetKindForMimeType(file.mimeType);
			const preferredSlot = preferredSlotId
				? model.modes
						.find((mode) => mode.id === node.data.modeId)
						?.inputs.find((slot) => slot.id === preferredSlotId && kind && slot.accepts.includes(kind))
				: undefined;
			if (
				!kind ||
				(preferredSlotId
					? !preferredSlot
					: !listAcceptedReferenceKinds(model, nextShapes, node.data.modeId).includes(kind))
			) {
				throw new Error(`content model does not accept ${file.mimeType}: ${model.providerId}/${model.modelId}`);
			}
			const preferredCount = preferredSlot
				? nextShapes.filter((shape) => shape.slotId === preferredSlot.id).length
				: 0;
			const slotId = preferredSlotId
				? preferredSlot && preferredCount < preferredSlot.maxItems
					? preferredSlot.id
					: null
				: slotIdForReferenceKind(model, nextShapes, kind, node.data.modeId);
			if (!slotId) throw new Error(`content model input capacity exceeded: ${model.providerId}/${model.modelId}`);
			const assetId = crypto.randomUUID();
			const binding = { id: crypto.randomUUID(), assetId, slotId };
			pending.push({
				file,
				binding,
				asset: {
					id: assetId,
					blobId: assetId,
					kind,
					name: file.name.trim() || `${kind}-${assetId.slice(0, 8)}.${extensionForMimeType(file.mimeType)}`,
					mimeType: file.mimeType,
					...(file.width === undefined ? {} : { width: file.width }),
					...(file.height === undefined ? {} : { height: file.height }),
					createdAt: new Date().toISOString(),
				},
			});
			nextShapes.push({ slotId, kind });
		}

		for (const item of pending) {
			const stored = await this.artifacts.putImported(item.asset.id, item.file);
			item.asset.blobId = stored.blobId;
			item.asset.mimeType = stored.mimeType;
		}
		return await this.workspace.dispatch(cwd, [
			...pending.map(({ asset }) => ({ type: "asset.add" as const, asset })),
			{
				type: "node.update",
				nodeId,
				data: {
					providerId: model.providerId,
					modelId: model.modelId,
					inputs: [...existingBindings, ...pending.map(({ binding }) => binding)],
				},
			},
		]);
	}

	private async importPromptReferences(
		cwd: string | null,
		node: ContentNode,
		files: readonly ImportedContentReference[],
	): Promise<ContentProjectDocument> {
		const pending: Array<{
			asset: ContentAsset;
			binding: ContentNodeInputBinding;
			file: ImportedContentReference;
		}> = [];
		for (const file of files) {
			const kind = assetKindForMimeType(file.mimeType);
			if (!kind) throw new Error(`unsupported content asset type: ${file.mimeType}`);
			const assetId = crypto.randomUUID();
			pending.push({
				file,
				binding: { id: crypto.randomUUID(), assetId, slotId: PROMPT_REFERENCE_SLOT_ID },
				asset: {
					id: assetId,
					blobId: assetId,
					kind,
					name: file.name.trim() || `${kind}-${assetId.slice(0, 8)}.${extensionForMimeType(file.mimeType)}`,
					mimeType: file.mimeType,
					...(file.width === undefined ? {} : { width: file.width }),
					...(file.height === undefined ? {} : { height: file.height }),
					createdAt: new Date().toISOString(),
				},
			});
		}
		for (const item of pending) {
			const stored = await this.artifacts.putImported(item.asset.id, item.file);
			item.asset.blobId = stored.blobId;
			item.asset.mimeType = stored.mimeType;
		}
		return await this.workspace.dispatch(cwd, [
			...pending.map(({ asset }) => ({ type: "asset.add" as const, asset })),
			{
				type: "node.update",
				nodeId: node.id,
				data: {
					inputs: [...(node.data.inputs ?? []), ...pending.map(({ binding }) => binding)],
					promptDocument: appendContentPromptReferences(
						createContentPromptDocument(node.data),
						pending.map(({ binding }) => binding.id),
					),
				},
			},
		]);
	}

	async runNode(cwd: string | null, nodeId: string): Promise<ContentProjectDocument> {
		return await this.runNodeWithImageEdit(cwd, nodeId);
	}

	/** UI-only entry point. Agent tools intentionally expose only runNode(). */
	async runImageEdit(
		cwd: string | null,
		nodeId: string,
		edit: ContentImageEditRequest,
	): Promise<ContentProjectDocument> {
		if (edit.regions.length === 0) throw new Error("image editing requires at least one region");
		return await this.runNodeWithImageEdit(cwd, nodeId, edit);
	}

	private async runNodeWithImageEdit(
		cwd: string | null,
		nodeId: string,
		edit?: ContentImageEditRequest,
	): Promise<ContentProjectDocument> {
		if (!cwd) throw new Error("content generation requires a workspace output directory");
		const project = await this.workspace.load(cwd);
		const node = requireNode(project, nodeId);
		const outputKind = requireOutputKind(node);
		if (edit && outputKind !== "image") throw new Error("image editing requires an image generator node");
		if (node.status === "running" || node.status === "queued") throw new Error(`node is already running: ${nodeId}`);
		const promptSources = listConnectedPromptSources(project, node.id);
		const selectedPrompts = resolveConnectedPromptSources(promptSources, node.data);
		const prompt = resolveContentPrompt(promptSources, node.data);
		if (!prompt) throw new Error("content generation requires a prompt");
		const candidates = listGenerationReferenceCandidates(project, node, selectedPrompts, edit?.sourceAssetId);
		const models = this.listModels(outputKind);
		const model = edit
			? models.find((candidate) => candidate.providerId === edit.providerId && candidate.modelId === edit.modelId)
			: findSelectedModel(models, node, candidates);
		if (!model) throw new Error("no compatible content model is configured");
		const prepared = assignReferenceCandidates(model, candidates, edit ? "image-to-image" : node.data.modeId);
		const assignment = prepared.assignment;
		const mode = assignment.mode;
		if (!mode) throw new Error(`content model inputs are incompatible: ${model.providerId}/${model.modelId}`);
		const jobId = crypto.randomUUID();
		const assetId = crypto.randomUUID();

		await this.workspace.dispatch(
			cwd,
			[
				...(edit
					? []
					: [
							{
								type: "node.update" as const,
								nodeId,
								data: { providerId: model.providerId, modelId: model.modelId, modeId: mode.id },
							},
						]),
				{
					type: "job.start",
					job: { id: jobId, nodeId, providerId: model.providerId, modelId: model.modelId, outputAssetId: assetId },
				},
			],
			undefined,
			{ record: false },
		);
		const controller = new AbortController();
		this.jobControllers.set(jobId, controller);
		this.activeJobIds.add(jobId);
		try {
			const references = await this.resolveReferences(cwd, prepared.candidates, assignment.assignedSlotIds);
			const explicitAspectRatio = mode.aspectRatioPolicy === "input-derived" ? undefined : node.data.aspectRatio;
			const aspectRatioReferences = await this.resolveAspectRatioReferences(
				outputKind,
				explicitAspectRatio,
				prepared.candidates,
				references,
			);
			const editInstructions = serializeImageEditInstructions(edit?.regions ?? []);
			const requestPrompt = editInstructions ? `${prompt.trim()}\n\n${editInstructions}` : prompt;
			const generated = await this.providers.generate(
				{
					modeId: mode.id,
					providerId: model.providerId,
					modelId: model.modelId,
					prompt: requestPrompt,
					aspectRatio: resolveContentAspectRatio({
						outputKind,
						explicitAspectRatio,
						supportedAspectRatios: model.aspectRatios,
						references: aspectRatioReferences,
					}),
					quality: node.data.quality,
					...(node.data.voice ? { voice: node.data.voice } : {}),
					duration: node.data.duration,
					resolution: resolveSupportedModelOption(
						node.data.resolution,
						model.resolutions,
						model.defaultResolution,
					),
					references,
				},
				this.createProviderContext(cwd, jobId),
			);
			return await this.completeJob(cwd, jobId, generated);
		} catch (error) {
			if (this.disposed) throw error;
			if (controller.signal.aborted && controller.signal.reason instanceof DOMException && controller.signal.reason.message === "cancelled") {
				const current = await this.workspace.load(cwd);
				const job = current.jobs.find((candidate) => candidate.id === jobId);
				if (job && (job.status === "queued" || job.status === "running")) {
					return await this.workspace.dispatch(
						cwd,
						[{ type: "job.cancel", jobId }],
						undefined,
						{ record: false },
					);
				}
				return current;
			}
			const message = error instanceof Error ? error.message : String(error);
			const errorCode = error instanceof PluginMediaError ? error.code : undefined;
			try {
				await this.workspace.dispatch(cwd, [
					{ type: "job.fail", jobId, error: message, ...(errorCode ? { errorCode } : {}) },
				]);
			} catch (failError) {
				// Clearing or replacing the canvas removes the job while the provider request is still
				// unwinding; the old job no longer exists, so there is nothing left to mark failed.
				if (isStaleContentCommandError(failError) || isStaleContentCommandError(error)) {
					return await this.workspace.load(cwd);
				}
				throw failError;
			}
			throw error;
		} finally {
			this.jobControllers.delete(jobId);
			this.activeJobIds.delete(jobId);
		}
	}

	async recoverActiveJobs(cwd: string | null): Promise<void> {
		if (!cwd || this.disposed) return;
		const project = await this.workspace.load(cwd);
		const activeJobs = project.jobs.filter((job) => job.status === "queued" || job.status === "running");
		await Promise.all(activeJobs.map((job) => this.recoverJob(cwd, job)));
	}

	private async recoverJob(cwd: string, job: GenerationJob): Promise<void> {
		if (this.activeJobIds.has(job.id)) return;
		const controller = new AbortController();
		this.jobControllers.set(job.id, controller);
		this.activeJobIds.add(job.id);
		try {
			if (!job.execution) {
				await this.failInterruptedJob(cwd, job.id, "generation job has no resumable host execution");
				return;
			}
			const generated = await this.providers.resume(
				job.provider,
				job.execution,
				this.createProviderContext(cwd, job.id),
			);
			await this.completeJob(cwd, job.id, generated);
		} catch (error) {
			if (this.disposed) return;
			if (controller.signal.aborted && controller.signal.reason instanceof DOMException && controller.signal.reason.message === "cancelled") {
				return;
			}
			const message = error instanceof Error ? error.message : String(error);
			const errorCode = error instanceof PluginMediaError ? error.code : "provider-failed";
			await this.workspace.dispatch(cwd, [{ type: "job.fail", jobId: job.id, error: message, errorCode }]);
		} finally {
			this.jobControllers.delete(job.id);
			this.activeJobIds.delete(job.id);
		}
	}

	private createProviderContext(cwd: string, jobId: string): ContentProviderGenerationContext {
		let controller = this.jobControllers.get(jobId);
		if (!controller) {
			controller = new AbortController();
			this.jobControllers.set(jobId, controller);
		}
		const signal = controller.signal;
		return {
			cwd,
			signal,
			readReference: async (reference) => {
				const stored = await this.artifacts.readReference(reference);
				if (!stored) throw new Error(`content reference data not found: ${reference.id}`);
				return stored;
			},
			onExecution: async (execution) => {
				try {
					await this.workspace.dispatch(cwd, [
						{ type: "job.attach", jobId, execution, status: "queued", progress: 0 },
					]);
				} catch (error) {
					if (!isStaleContentCommandError(error)) throw error;
				}
			},
			onProgress: async ({ status, progress }) => {
				try {
					await this.workspace.dispatch(cwd, [{ type: "job.update", jobId, status, progress }]);
				} catch (error) {
					// The job is gone after a canvas clear/switch; late progress ticks are not errors.
					if (!isStaleContentCommandError(error)) throw error;
				}
			},
		};
	}

	private async completeJob(
		cwd: string,
		jobId: string,
		generated: Awaited<ReturnType<ContentProviderRegistry["generate"]>>,
	): Promise<ContentProjectDocument> {
		const project = await this.workspace.load(cwd);
		const job = project.jobs.find((candidate) => candidate.id === jobId);
		if (!job) {
			// The canvas or node was cleared while the provider request was in flight.
			await this.artifacts.releaseGenerated(generated);
			return project;
		}
		if (job.status === "cancelled") {
			await this.artifacts.releaseGenerated(generated);
			return project;
		}
		const node = requireNode(project, job.nodeId);
		const assetId = job.outputAssetId ?? crypto.randomUUID();
		const fileName = generatedFileName(node.name, generated.kind, assetId, generated.mimeType);
		const stored = await this.artifacts.putGenerated(cwd, fileName, generated);
		try {
			const completed = await this.workspace.dispatch(cwd, [
				{
					type: "job.succeed",
					jobId,
					asset: {
						id: assetId,
						filePath: stored.filePath,
						kind: generated.kind,
						name: fileName,
						mimeType: stored.mimeType,
						duration: generated.duration,
						width: generated.width,
						height: generated.height,
						createdAt: new Date().toISOString(),
					},
				},
			]);
			return completed;
		} catch (error) {
			if (isStaleContentCommandError(error)) {
				return await this.workspace.load(cwd);
			}
			throw error;
		} finally {
			await this.artifacts.releaseGenerated(generated);
		}
	}

	private async failInterruptedJob(cwd: string, jobId: string, error: string): Promise<void> {
		try {
			await this.workspace.dispatch(cwd, [{ type: "job.fail", jobId, error, errorCode: "provider-failed" }]);
		} catch (dispatchError) {
			if (!isStaleContentCommandError(dispatchError)) throw dispatchError;
		}
	}

	private async resolveReferences(
		cwd: string,
		candidates: readonly ReferenceCandidate[],
		assignedSlotIds: readonly string[],
	): Promise<ContentGenerationReference[]> {
		let unassignedIndex = 0;
		return await Promise.all(
			candidates.map(async (candidate) => {
				const slotId = candidate.slotId ?? assignedSlotIds[unassignedIndex++];
				if (!slotId) throw new Error(`content reference slot not resolved: ${candidate.asset.id}`);
				const asset = candidate.asset;
				const source = asset.filePath
					? { type: "workspace-file" as const, path: joinContentPath(cwd, asset.filePath) }
					: asset.blobId
						? { type: "plugin-blob" as const, blobId: asset.blobId }
						: null;
				if (!source) throw new Error(`content reference location not found: ${asset.id}`);
				return { id: candidate.id, slotId, kind: asset.kind, mimeType: asset.mimeType, source };
			}),
		);
	}

	private async resolveAspectRatioReferences(
		outputKind: ContentGenerationOutputKind,
		explicitAspectRatio: string | undefined,
		candidates: readonly ReferenceCandidate[],
		references: readonly ContentGenerationReference[],
	) {
		const assets = candidates.map(({ asset }) => asset);
		if (outputKind !== "video" || explicitAspectRatio) return assets;
		const firstImageIndex = candidates.findIndex(({ asset }) => asset.kind === "image");
		if (firstImageIndex < 0) return assets;
		const image = assets[firstImageIndex];
		if (!image || (isPositiveDimension(image.width) && isPositiveDimension(image.height))) return assets;
		const reference = references[firstImageIndex];
		if (!reference) return assets;
		const stored = await this.artifacts.readReference(reference).catch(() => null);
		if (!stored) return assets;
		const dimensions = await inferImageDimensionsFromBase64(stored.data, stored.mimeType);
		if (!dimensions) return assets;
		return assets.map((asset, index) => (index === firstImageIndex ? { ...asset, ...dimensions } : asset));
	}
}

function isPositiveDimension(value: number | undefined): value is number {
	return Number.isFinite(value) && (value ?? 0) > 0;
}

function requireOutputKind(node: ContentNode): ContentGenerationOutputKind {
	const outputKind = outputKindForNodeKind(node.kind);
	if (!outputKind) throw new Error(`node is not executable: ${node.kind}`);
	return outputKind;
}

function findSelectedModel(
	models: readonly ContentModelDescriptor[],
	node: ContentNode,
	references: readonly ReferenceCandidate[],
): ContentModelDescriptor | undefined {
	const selected = models.find(
		(model) => model.providerId === node.data.providerId && model.modelId === node.data.modelId,
	);
	if (selected) return selected;
	return models.find(
		(model) => assignReferenceCandidates(model, references, node.data.modeId).assignment.mode !== null,
	);
}

function assignReferenceCandidates(
	model: ContentModelDescriptor,
	candidates: readonly ReferenceCandidate[],
	preferredModeId?: string,
) {
	let strictPreferredMode = shouldResolveStrictContentGenerationMode(
		model,
		preferredModeId,
		candidates.flatMap((candidate) =>
			candidate.origin === "binding" && candidate.slotId
				? [{ slotId: candidate.slotId, kind: candidate.asset.kind }]
				: [],
		),
	);
	if (strictPreferredMode && preferredModeId && isStrictContentGenerationMode(preferredModeId)) {
		const preferred = model.modes.find((mode) => mode.id === preferredModeId);
		const activeOutsidePreferred = candidates.some((candidate) => {
			if (candidate.origin === "binding") return false;
			if (candidate.slotId) {
				return !isContentReferenceSlotCompatibleWithMode(model, preferredModeId, {
					slotId: candidate.slotId,
					kind: candidate.asset.kind,
				});
			}
			return !preferred?.inputs.some((slot) => slot.accepts.includes(candidate.asset.kind));
		});
		if (activeOutsidePreferred) strictPreferredMode = false;
	}
	const preferredMode = strictPreferredMode ? model.modes.find((mode) => mode.id === preferredModeId) : undefined;
	const normalizedCandidates = candidates.flatMap((candidate) => {
		if (
			!candidate.slotId ||
			isContentReferenceSlotCompatibleWithMode(model, preferredModeId, {
				slotId: candidate.slotId,
				kind: candidate.asset.kind,
			})
		) {
			return [candidate];
		}
		if (preferredMode && candidate.origin === "binding" && isContentReferenceSlotDeclared(model, candidate.slotId)) {
			return [];
		}
		return [{ ...candidate, slotId: undefined }];
	});
	const assignment = assignCandidates(model, normalizedCandidates, preferredModeId, strictPreferredMode);
	const result = {
		candidates: normalizedCandidates,
		assignment,
	};
	if (assignment.mode || assignment.reason !== "too-many-inputs") return result;

	const explicitKinds = new Set(
		normalizedCandidates
			.filter((candidate) => candidate.origin !== "edge")
			.map(({ asset }) => asset.kind),
	);
	const prioritizedCandidates = normalizedCandidates.filter(
		(candidate) => candidate.origin !== "edge" || !explicitKinds.has(candidate.asset.kind),
	);
	if (prioritizedCandidates.length === normalizedCandidates.length) return result;
	const prioritizedAssignment = assignCandidates(model, prioritizedCandidates, preferredModeId, strictPreferredMode);
	return prioritizedAssignment.mode
		? { candidates: prioritizedCandidates, assignment: prioritizedAssignment }
		: result;
}

function assignCandidates(
	model: ContentModelDescriptor,
	candidates: readonly ReferenceCandidate[],
	preferredModeId?: string,
	strictPreferredMode = isStrictContentGenerationMode(preferredModeId),
) {
	const fixedReferences = referenceShapes(candidates.filter((candidate) => candidate.slotId));
	const unassignedKinds = candidates.filter((candidate) => !candidate.slotId).map(({ asset }) => asset.kind);
	return assignContentReferenceSlots(
		model,
		fixedReferences,
		unassignedKinds,
		preferredModeId,
		strictPreferredMode && model.modes.some((mode) => mode.id === preferredModeId),
	);
}

function listGenerationReferenceCandidates(
	project: ContentProjectDocument,
	node: ContentNode,
	promptSources: readonly ConnectedPromptSource[],
	editSourceAssetId?: string,
): ReferenceCandidate[] {
	if (editSourceAssetId) {
		const source = project.assets.find((asset) => asset.id === editSourceAssetId && asset.kind === "image");
		if (!source) throw new Error(`image edit source not found: ${editSourceAssetId}`);
		return [{ id: `edit-source:${source.id}`, asset: source, slotId: "referenceImages", origin: "edit-source" }];
	}
	const candidates: ReferenceCandidate[] = (node.data.inputs ?? []).flatMap((binding) => {
		if (!isContentInputBindingAvailable(project, node.id, binding)) return [];
		const asset = project.assets.find((candidate) => candidate.id === binding.assetId);
		return asset ? [{ id: binding.id, asset, slotId: binding.slotId, origin: "binding" }] : [];
	});
	for (const { asset, edgeId, role } of listConnectedContentAssets(project, node.id)) {
		if (!asset || (asset.kind !== "image" && asset.kind !== "video")) continue;
		candidates.push({
			id: `edge:${edgeId ?? asset.id}`,
			asset,
			slotId: role ?? (asset.kind === "image" ? "referenceImages" : "referenceVideo"),
			origin: "edge",
		});
	}
	for (const promptSource of promptSources) {
		for (const { binding, asset } of promptSource.references) {
			candidates.push({ id: `prompt:${promptSource.nodeId}:${binding.id}`, asset, origin: "prompt" });
		}
	}
	return candidates.filter(
		(candidate, index) =>
			candidates.findIndex(
				(current) => current.asset.id === candidate.asset.id && current.slotId === candidate.slotId,
			) === index,
	);
}

function referenceShapes(candidates: readonly ReferenceCandidate[]): ContentReferenceShape[] {
	return candidates.flatMap((candidate) =>
		candidate.slotId ? [{ slotId: candidate.slotId, kind: candidate.asset.kind }] : [],
	);
}

function generatedFileName(
	label: string | undefined,
	kind: "image" | "video" | "audio",
	assetId: string,
	mimeType: string,
): string {
	const requestedStem = label?.trim() || kind;
	const stem = requestedStem
		.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
		.replace(/[. ]+$/g, "")
		.slice(0, 80) || kind;
	return `${stem}-${assetId}.${extensionForMimeType(mimeType)}`;
}
