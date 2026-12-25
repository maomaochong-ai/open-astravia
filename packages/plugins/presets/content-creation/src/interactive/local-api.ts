import type { ContentCreationPluginRuntime } from "../plugin/runtime";
import { contentPromptTextFromData } from "../node/prompt-document";
import type { ContentNode, ContentNodeData, ContentProjectDocument } from "../project/types";
import { exportStoryHtml } from "./export-html";
import { buildStoryPackage } from "./export-zip";
import {
	applyMediaSwap,
	autoLayoutStoryNodes,
	fixOutOfBoundsEvents,
	parseScriptToStory,
	revertMediaSwap,
} from "./engine";
import { createBlankStory, createStoryFromTemplate, INTERACTIVE_TEMPLATES } from "./templates";
import { isNewInteractiveStoryDocument, migrateLegacyStory } from "./migrate";
import { INTERACTIVE_SCHEMA_VERSION } from "./types";
import type {
	InteractiveExportOptions,
	InteractiveExportSummary,
	InteractiveStoryDocument,
	InteractiveStorySummary,
	InteractiveTemplateMeta,
	MediaSwapReport,
	SimulationRequest,
	SimulationResult,
	StoryAspectRatio,
	StoryBatchGenerateRequest,
	StoryBatchGenerateResult,
	StoryCanvasLinkRequest,
	StoryCanvasLinkResult,
	StoryCanvasSyncRequest,
	StoryCanvasSyncResult,
	StoryMediaSnapshot,
	StoryNode,
	StoryNodeGenerateRequest,
	StoryNodeGenerateResult,
	StoryVideoRenderResult,
	ValidationReport,
} from "./types";
import type { ContentModelDescriptor } from "../generation/types";
import { simulateInteractiveStory, validateInteractiveStory } from "./validator";

type StoryDocumentWithProjectName = InteractiveStoryDocument & { projectName?: string };
export type StoryMutationResponse = { story: StoryDocumentWithProjectName; validation: ValidationReport };
type StoryList = { stories: InteractiveStorySummary[] };

export type LocalCreateStoryOptions = {
	mode: "template" | "blank" | "script";
	templateId?: string;
	title?: string;
	aspectRatio?: StoryAspectRatio;
	scriptText?: string;
	sourceCanvasId?: string;
};

export type LocalImportCanvasOptions = {
	canvasId?: string;
	title?: string;
	aspectRatio?: StoryAspectRatio;
};

export type LocalInteractiveApiOptions = {
	/** Optional translator `(key, params?) => string` (usually `useTranslation().t`). */
	translate?: (key: string, params?: Record<string, unknown>) => string;
	/** Locale used for exported HTML labels; defaults to zh-CN. */
	locale?: string;
	/** Overrides the project name shown in story summaries. */
	projectName?: string;
};

const LOCAL_PROJECT_ID = "local";

export class InteractiveExportBlockedError extends Error {
	readonly validation: ValidationReport;

	constructor(validation: ValidationReport, message = "Export blocked by story validation") {
		super(message);
		this.name = "InteractiveExportBlockedError";
		this.validation = validation;
	}
}

function summaryOf(story: InteractiveStoryDocument, projectName: string): InteractiveStorySummary {
	const validation = validateInteractiveStory(story);
	const errorCount = validation.issues.filter((issue) => issue.severity === "error").length;
	return {
		id: story.id,
		projectId: story.projectId,
		projectName,
		...(story.sourceCanvasId ? { sourceCanvasId: story.sourceCanvasId } : {}),
		title: story.title,
		...(story.description ? { description: story.description } : {}),
		aspectRatio: story.aspectRatio,
		...(story.coverUrl ? { coverUrl: story.coverUrl } : {}),
		nodeCount: story.nodes.length,
		endingCount: story.nodes.filter((node) => node.role === "ending").length,
		variableCount: story.variables.length,
		...(story.sourceKind ? { sourceKind: story.sourceKind } : {}),
		...(story.templateId ? { templateId: story.templateId } : {}),
		storyVersion: story.storyVersion,
		publishable: validation.publishable,
		errorCount,
		updatedAt: story.updatedAt,
		createdAt: story.createdAt,
	};
}

function touchStory(story: InteractiveStoryDocument): InteractiveStoryDocument {
	return { ...story, schemaVersion: INTERACTIVE_SCHEMA_VERSION, storyVersion: 1, updatedAt: new Date().toISOString() };
}

function extractPrompt(data: ContentNodeData): string {
	try {
		return contentPromptTextFromData(data).trim();
	} catch {
		return data.prompt?.trim() ?? "";
	}
}

function canvasNodeToStoryNode(
	node: ContentNode,
	index: number,
	project: ContentProjectDocument,
): StoryNode {
	const data = node.data;
	const assetId = data.assetId ?? data.assetIds?.[0];
	const asset = assetId ? project.assets.find((candidate) => candidate.id === assetId) : undefined;
	const url = asset?.previewUrl;
	const prompt = extractPrompt(data);
	const title = node.name?.trim() || node.kind;
	return {
		id: node.id,
		code: String(index + 1).padStart(2, "0"),
		title,
		role: "main",
		...(prompt ? { summary: prompt, dialogue: prompt } : {}),
		position: { x: 0, y: 0 },
		media: url
			? {
					kind: asset?.kind === "video" ? "video" : "image",
					url,
					posterUrl: url,
					durationMs: 5000,
					placeholderConfirmed: true,
					sourceCanvasNodeId: node.id,
				}
			: { kind: "placeholder", durationMs: 8000, placeholderConfirmed: true, sourceCanvasNodeId: node.id },
		choices: [],
		events: [],
	};
}

function nextCanvasPosition(project: ContentProjectDocument): { x: number; y: number } {
	const nodes = project.graph.nodes;
	if (nodes.length === 0) return { x: 0, y: 0 };
	let maxRight = Number.NEGATIVE_INFINITY;
	let top = Number.POSITIVE_INFINITY;
	for (const candidate of nodes) {
		const width = (candidate as { width?: number }).width ?? 280;
		maxRight = Math.max(maxRight, candidate.position.x + width);
		top = Math.min(top, candidate.position.y);
	}
	return { x: Math.round(maxRight + 80), y: Math.round(top) };
}

function parseProductionModel(value: string | undefined): { providerId?: string; modelId?: string } {
	const trimmed = value?.trim();
	if (!trimmed) return {};
	const slash = trimmed.indexOf("/");
	if (slash <= 0 || slash === trimmed.length - 1) return { modelId: trimmed };
	return { providerId: trimmed.slice(0, slash), modelId: trimmed.slice(slash + 1) };
}

function bytesToBase64(bytes: Uint8Array): string {
	let binary = "";
	const chunkSize = 0x8000;
	for (let index = 0; index < bytes.length; index += chunkSize) {
		binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
	}
	return btoa(binary);
}

function hasTargetMedia(node: StoryNode, target: "image" | "video"): boolean {
	const media = node.media;
	if (target === "video") return media.kind === "video";
	return media.kind === "image" || Boolean(media.posterUrl || media.url);
}

/**
 * Stories live in the plugin workspace store (`runtime.interactiveStories`); server-only
 * capabilities degrade with an explicit localized notice instead of failing silently.
 */
export function createLocalInteractiveApi(
	runtime: ContentCreationPluginRuntime,
	cwd: string | null | undefined,
	options: LocalInteractiveApiOptions = {},
) {
	const workspaceKey = cwd ?? "global";
	const translate = options.translate;
	const fallbackMessages: Record<string, string> = {
		"interactive.studio.localUnsupported":
			"Video rendering is not available locally yet. Render the final film in the editor instead.",
		"interactive.studio.localProjectName": "Local project",
		"interactive.studio.unsupportedHint":
			"Locally you can edit, validate, playtest, generate node media, link canvas nodes and export HTML; video rendering is not available.",
		"interactive.studio.noModel":
			"No generation model is available. Configure an image or video model in settings first.",
		"interactive.studio.syncNotLinked": "This scene is not linked to a canvas node yet.",
		"interactive.studio.syncNoOutput": "The linked canvas node has no generated media yet.",
		"interactive.studio.invalidManifest": "Invalid interactive story manifest; the file could not be imported.",
		"interactive.studio.canvasLinkFailed": "Failed to link the canvas node.",
	};
	const t = (key: string): string => translate?.(key) ?? fallbackMessages[key] ?? key;

	const loadStories = async (): Promise<InteractiveStoryDocument[]> => {
		const projectName = await resolveProjectName();
		return runtime.interactiveStories.load(workspaceKey, projectName);
	};
	const saveStories = (stories: readonly InteractiveStoryDocument[]) =>
		runtime.interactiveStories.save(workspaceKey, stories);
	const resolveProjectName = async (): Promise<string> => {
		if (options.projectName) return options.projectName;
		if (cwd) {
			try {
				const project = await runtime.workspace.load(cwd);
				const title = project.workflow.title?.trim();
				if (title) return title;
			} catch {
				// fall through to default name
			}
		}
		return t("interactive.studio.localProjectName");
	};
	const requireStory = async (storyId: string) => {
		const stories = await loadStories();
		const story = stories.find((candidate) => candidate.id === storyId);
		if (!story) throw new Error(`Interactive story not found: ${storyId}`);
		return { story, stories };
	};
	const upsertStory = async (story: InteractiveStoryDocument): Promise<StoryMutationResponse> => {
		const projectName = await resolveProjectName();
		const namedStory = story as StoryDocumentWithProjectName;
		const nextStory: StoryDocumentWithProjectName =
			namedStory.projectName === projectName ? namedStory : { ...story, projectName };
		const stories = await loadStories();
		const exists = stories.some((candidate) => candidate.id === nextStory.id);
		const nextStories = exists
			? stories.map((candidate) => (candidate.id === nextStory.id ? nextStory : candidate))
			: [nextStory, ...stories];
		await saveStories(nextStories);
		return { story: nextStory, validation: validateInteractiveStory(nextStory) };
	};
	const unsupported = <T,>(..._args: unknown[]): Promise<T> => {
		const message = t("interactive.studio.localUnsupported");
		if (typeof runtime.notify === "function") runtime.notify(message);
		const error = new Error(message) as Error & { notified?: boolean };
		// Studio catches rejected operations; mark the error so it does not toast the same notice twice.
		error.notified = true;
		return Promise.reject(error);
	};

	async function listProjectStories(_projectId: string): Promise<StoryList> {
		const projectName = await resolveProjectName();
		const stories = await runtime.interactiveStories.load(workspaceKey, projectName);
		const summaries = stories
			.map((story) => summaryOf(story, projectName))
			.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
		return { stories: summaries };
	}

	async function createStory(projectId: string, body: LocalCreateStoryOptions): Promise<StoryMutationResponse> {
		void projectId;
		let story: InteractiveStoryDocument;
		if (body.mode === "template") {
			if (!body.templateId) throw new Error("templateId is required for template mode");
			story = createStoryFromTemplate(body.templateId, {
				projectId: LOCAL_PROJECT_ID,
				...(body.title ? { title: body.title } : {}),
				...(body.sourceCanvasId ? { sourceCanvasId: body.sourceCanvasId } : {}),
			});
			if (body.aspectRatio && body.aspectRatio !== story.aspectRatio) {
				story = { ...story, aspectRatio: body.aspectRatio };
			}
		} else if (body.mode === "script") {
			const parsed = parseScriptToStory({
				projectId: LOCAL_PROJECT_ID,
				title: body.title?.trim() || "script",
				scriptText: body.scriptText ?? "",
				...(body.aspectRatio ? { aspectRatio: body.aspectRatio } : {}),
			});
			story = {
				...parsed,
				sourceKind: "script",
				nodes: autoLayoutStoryNodes(parsed.nodes, parsed.startNodeId),
			};
		} else if (body.mode === "blank") {
			story = createBlankStory({
				projectId: LOCAL_PROJECT_ID,
				...(body.title ? { title: body.title } : {}),
				...(body.aspectRatio ? { aspectRatio: body.aspectRatio } : {}),
			});
		} else {
			throw new Error(`Unsupported story creation mode: ${String((body as { mode?: unknown }).mode)}`);
		}
		return await upsertStory(story);
	}

	async function importFromCanvas(
		projectId: string,
		body: LocalImportCanvasOptions = {},
	): Promise<StoryMutationResponse & { importedNodes: number }> {
		void projectId;
		if (!cwd) throw new Error("workspace is required to import from canvas");
		const project = await runtime.workspace.load(cwd);
		const nodes = [...project.graph.nodes].sort(
			(left, right) => left.position.x - right.position.x || left.position.y - right.position.y,
		);
		if (nodes.length === 0) throw new Error("canvas has no nodes to import");
		const converted = nodes.map((node, index) => canvasNodeToStoryNode(node, index, project));
		const mapped = converted.map((node, index) => {
			const next = converted[index + 1];
			if (!next) {
				return {
					...node,
					role: "ending" as const,
					ending: { id: `${node.id}-ending`, title: node.title, kind: "neutral" as const },
				};
			}
			return { ...node, nextNodeId: next.id };
		});
		const now = new Date().toISOString();
		const storyId = `story-${crypto.randomUUID()}`;
		const title = body.title?.trim() || project.workflow.title?.trim() || t("interactive.studio.localProjectName");
		const story: InteractiveStoryDocument = {
			schemaVersion: INTERACTIVE_SCHEMA_VERSION,
			storyVersion: 1,
			id: storyId,
			projectId: LOCAL_PROJECT_ID,
			sourceCanvasId: body.canvasId ?? "default",
			sourceKind: "canvas",
			title,
			aspectRatio: body.aspectRatio ?? "9:16",
			startNodeId: mapped[0]!.id,
			variables: [],
			nodes: autoLayoutStoryNodes(mapped, mapped[0]!.id),
			...(mapped[0]?.media.url ? { coverUrl: mapped[0].media.url } : {}),
			createdAt: now,
			updatedAt: now,
		};
		const response = await upsertStory(story);
		return { ...response, importedNodes: mapped.length };
	}

	async function saveStory(
		projectId: string,
		storyId: string,
		story: InteractiveStoryDocument,
	): Promise<StoryMutationResponse> {
		void projectId;
		const next = touchStory({ ...story, id: storyId, projectId: story.projectId || LOCAL_PROJECT_ID });
		return await upsertStory(next);
	}

	async function deleteStory(projectId: string, storyId: string): Promise<{ ok: true }> {
		void projectId;
		const stories = await loadStories();
		await saveStories(stories.filter((story) => story.id !== storyId));
		return { ok: true };
	}

	async function getStory(projectId: string, storyId: string): Promise<StoryMutationResponse> {
		void projectId;
		const { story } = await requireStory(storyId);
		return { story, validation: validateInteractiveStory(story) };
	}

	async function validateStory(
		projectId: string,
		storyId: string,
		opts: { strictMedia?: boolean; maxStatesBudget?: number } = {},
	): Promise<{ validation: ValidationReport }> {
		void projectId;
		const { story } = await requireStory(storyId);
		return { validation: validateInteractiveStory(story, opts) };
	}

	async function simulateStory(
		projectId: string,
		storyId: string,
		req: SimulationRequest = {},
	): Promise<{ simulation: SimulationResult }> {
		void projectId;
		const { story } = await requireStory(storyId);
		return { simulation: simulateInteractiveStory(story, req) };
	}

	async function swapNodeMedia(
		projectId: string,
		storyId: string,
		nodeId: string,
		media: StoryMediaSnapshot,
	): Promise<StoryMutationResponse & { report: MediaSwapReport }> {
		void projectId;
		const { story } = await requireStory(storyId);
		const swapped = applyMediaSwap(story, nodeId, media);
		const saved = await upsertStory(touchStory(swapped.story));
		return { ...saved, report: swapped.report };
	}

	async function revertNodeMedia(
		projectId: string,
		storyId: string,
		nodeId: string,
	): Promise<StoryMutationResponse & { reverted: boolean }> {
		void projectId;
		const { story } = await requireStory(storyId);
		const reverted = revertMediaSwap(story, nodeId);
		const saved = reverted.reverted ? await upsertStory(touchStory(reverted.story)) : {
			story,
			validation: validateInteractiveStory(story),
		};
		return { ...saved, reverted: reverted.reverted };
	}

	async function fixNodeTiming(
		projectId: string,
		storyId: string,
		nodeId: string,
	): Promise<StoryMutationResponse & { fixedCount: number }> {
		void projectId;
		const { story } = await requireStory(storyId);
		const fixed = fixOutOfBoundsEvents(story, nodeId);
		const saved = fixed.fixedCount > 0 ? await upsertStory(touchStory(fixed.story)) : {
			story,
			validation: validateInteractiveStory(story),
		};
		return { ...saved, fixedCount: fixed.fixedCount };
	}

	async function exportStory(projectId: string, storyId: string, opts: InteractiveExportOptions) {
		void projectId;
		const { story } = await requireStory(storyId);
		const validation = validateInteractiveStory(story, { strictMedia: !opts.allowPlaceholders });
		if (!validation.valid) throw new InteractiveExportBlockedError(validation);
		const endingCount = story.nodes.filter((node) => node.role === "ending").length;
		const referencedAssetCount = story.nodes.filter(
			(node) => Boolean(node.media.url || node.media.assetPath),
		).length;
		const safeName = (story.title.trim() || storyId).replace(/[\\/:*?"<>|]/g, "_");
		const zipRuntime = runtime as {
			exportInteractiveStoryZip?: (base64: string, fileName: string) => Promise<string | null>;
		};
		if (opts.format === "zip" && typeof zipRuntime.exportInteractiveStoryZip === "function") {
			const pkg = buildStoryPackage(story, options.locale);
			const savedPath = await zipRuntime.exportInteractiveStoryZip(bytesToBase64(pkg.bytes), pkg.fileName);
			const blob = new Blob([pkg.bytes as BlobPart], { type: "application/zip" });
			const summary: InteractiveExportSummary = {
				format: "zip",
				filename: pkg.fileName,
				sizeBytes: pkg.bytes.length,
				dedupedAssetCount: validation.stats.sharedMediaAssets.length,
				referencedAssetCount,
				nodeCount: story.nodes.length,
				endingCount,
				validation,
			};
			return { blob, filename: pkg.fileName, summary, savedByHost: Boolean(savedPath) };
		}
		// HTML export, or a host without ZIP saving support (falls back to the self-contained HTML player).
		const html = exportStoryHtml(story, options.locale);
		const filename = `${safeName}.html`;
		const savedPath = await runtime.exportInteractiveStoryHtml(html, filename);
		const blob = new Blob([html], { type: "text/html" });
		const summary: InteractiveExportSummary = {
			format: "html",
			filename,
			sizeBytes: html.length,
			dedupedAssetCount: validation.stats.sharedMediaAssets.length,
			referencedAssetCount,
			nodeCount: story.nodes.length,
			endingCount,
			validation,
		};
		return { blob, filename, summary, savedByHost: Boolean(savedPath) };
	}

	function resolveGenerationModel(
		target: "image" | "video",
		req: { providerId?: string; model?: string; modelId?: string },
	): ContentModelDescriptor {
		const models = runtime.generation.listModels(target);
		const wantProvider = req.providerId?.trim();
		const wantModel = req.modelId?.trim() ?? req.model?.trim();
		const model = models.find(
			(candidate) =>
				(!wantProvider || candidate.providerId === wantProvider) &&
				(!wantModel || candidate.modelId === wantModel),
		);
		if (!model) throw new Error(t("interactive.studio.noModel"));
		return model;
	}

	type GeneratedNode = {
		story: InteractiveStoryDocument;
		report: MediaSwapReport;
		nodeId: string;
		target: "image" | "video";
		assetPath: string;
		modelId: string;
		providerId: string;
	};

	async function generateNodeIntoStory(
		story: InteractiveStoryDocument,
		req: StoryNodeGenerateRequest & { modelId?: string },
		signal?: AbortSignal,
	): Promise<GeneratedNode> {
		if (signal?.aborted) throw new DOMException("Generation aborted", "AbortError");
		const node = story.nodes.find((candidate) => candidate.id === req.nodeId);
		if (!node) throw new Error(`Interactive story node not found: ${req.nodeId}`);
		if (!cwd) throw new Error("workspace is required to generate media");
		const target = req.target;
		const model = resolveGenerationModel(target, req);
		const project = await runtime.workspace.load(cwd);
		const tempNodeId = `interactive-temp-${crypto.randomUUID()}`;
		const prompt = (
			req.prompt?.trim() ||
			node.visualPrompt?.trim() ||
			node.dialogue?.trim() ||
			node.title
		).trim();
		const durationSec = req.durationSec ?? story.production?.defaultDurationSec ?? 5;
		const kind = target === "image" ? "image-generator" : "video-generator";
		const firstModeId = model.modes[0]?.id;
		const data: ContentNodeData = {
			providerId: model.providerId,
			modelId: model.modelId,
			prompt,
			aspectRatio: story.aspectRatio,
			...(target === "video" ? { duration: durationSec } : {}),
			...(firstModeId ? { modeId: firstModeId } : {}),
		};
		let runProject: ContentProjectDocument;
		try {
			await runtime.workspace.dispatch(cwd, [
				{
					type: "node.add",
					node: {
						id: tempNodeId,
						kind,
						name: node.title,
						position: nextCanvasPosition(project),
						data,
					},
				},
			]);
			runProject = await runtime.generation.runNode(cwd, tempNodeId);
		} finally {
			try {
				await runtime.workspace.dispatch(cwd, [{ type: "node.delete", nodeId: tempNodeId }]);
			} catch {
				// Best-effort cleanup of the temporary generator node.
			}
		}
		if (signal?.aborted) throw new DOMException("Generation aborted", "AbortError");
		const generatedNode = runProject.graph.nodes.find((candidate) => candidate.id === tempNodeId);
		const assetIds = generatedNode?.data.assetIds ?? [];
		const assetId = generatedNode?.data.assetId ?? assetIds[assetIds.length - 1];
		const asset = assetId ? runProject.assets.find((candidate) => candidate.id === assetId) : undefined;
		if (!asset) throw new Error(`Generation produced no asset for node: ${node.id}`);
		const previews = await runtime.assetPreviewResolver.resolveAll(cwd, runProject.assets);
		const url = previews.get(asset.id) ?? asset.previewUrl;
		const assetPath = asset.filePath ?? asset.blobId;
		const durationMs =
			target === "video"
				? Math.max(1, Math.round(durationSec * 1000))
				: req.durationSec
					? Math.max(1, Math.round(req.durationSec * 1000))
					: node.media.durationMs;
		const media: StoryMediaSnapshot = {
			kind: target,
			...(url ? { url, posterUrl: url } : {}),
			durationMs,
			placeholderConfirmed: true,
			...(assetPath ? { assetPath } : {}),
		};
		const swapped = applyMediaSwap(story, node.id, media);
		return {
			story: swapped.story,
			report: swapped.report,
			nodeId: node.id,
			target,
			assetPath: assetPath ?? "",
			modelId: model.modelId,
			providerId: model.providerId,
		};
	}

	async function generateNodeMedia(
		projectId: string,
		storyId: string,
		req: StoryNodeGenerateRequest,
		signal?: AbortSignal,
	): Promise<StoryNodeGenerateResult> {
		void projectId;
		const { story } = await requireStory(storyId);
		const generated = await generateNodeIntoStory(story, req, signal);
		const saved = await upsertStory(touchStory(generated.story));
		return {
			story: saved.story,
			validation: saved.validation,
			nodeId: generated.nodeId,
			target: generated.target,
			assetPath: generated.assetPath,
			modelId: generated.modelId,
			providerId: generated.providerId,
			estimatedCostUsd: 0,
			usedParentLastFrame: false,
			report: generated.report,
		};
	}

	async function batchGenerateMedia(
		projectId: string,
		storyId: string,
		req: StoryBatchGenerateRequest,
		signal?: AbortSignal,
	): Promise<StoryBatchGenerateResult> {
		void projectId;
		const { story } = await requireStory(storyId);
		const targetIds = req.nodeIds?.length ? req.nodeIds : story.nodes.map((node) => node.id);
		const generatedNodeIds: string[] = [];
		const skippedNodeIds: string[] = [];
		const failedNodes: Array<{ nodeId: string; message: string }> = [];
		let current = story;
		for (const nodeId of targetIds) {
			if (signal?.aborted) throw new DOMException("Generation aborted", "AbortError");
			const node = current.nodes.find((candidate) => candidate.id === nodeId);
			if (!node) {
				failedNodes.push({ nodeId, message: `Interactive story node not found: ${nodeId}` });
				continue;
			}
			if (req.onlyMissing !== false && hasTargetMedia(node, req.target)) {
				skippedNodeIds.push(nodeId);
				continue;
			}
			try {
				const generated = await generateNodeIntoStory(
					current,
					{
						nodeId,
						target: req.target,
						...(req.model ? { model: req.model } : {}),
						...(req.providerId ? { providerId: req.providerId } : {}),
						...(req.durationSec !== undefined ? { durationSec: req.durationSec } : {}),
						...(req.generateAudio !== undefined ? { generateAudio: req.generateAudio } : {}),
						...(req.inheritParentLastFrame !== undefined
							? { inheritParentLastFrame: req.inheritParentLastFrame }
							: {}),
						...(req.useCastReferences !== undefined ? { useCastReferences: req.useCastReferences } : {}),
					},
					signal,
				);
				current = generated.story;
				generatedNodeIds.push(nodeId);
			} catch (error) {
				if (error instanceof DOMException && error.name === "AbortError") throw error;
				failedNodes.push({ nodeId, message: error instanceof Error ? error.message : String(error) });
			}
		}
		const saved =
			generatedNodeIds.length > 0
				? await upsertStory(touchStory(current))
				: { story: current, validation: validateInteractiveStory(current) };
		return {
			story: saved.story,
			validation: saved.validation,
			target: req.target,
			generatedNodeIds,
			skippedNodeIds,
			failedNodes,
			totalEstimatedCostUsd: 0,
		};
	}

	async function linkNodeToCanvas(
		projectId: string,
		storyId: string,
		req: StoryCanvasLinkRequest,
	): Promise<StoryCanvasLinkResult> {
		void projectId;
		const { story } = await requireStory(storyId);
		const node = story.nodes.find((candidate) => candidate.id === req.nodeId);
		if (!node) throw new Error(`Interactive story node not found: ${req.nodeId}`);
		const canvasId = req.canvasId ?? "default";
		const linkedId = node.media.sourceCanvasNodeId;
		if (linkedId && cwd) {
			try {
				const existingProject = await runtime.workspace.load(cwd);
				if (existingProject.graph.nodes.some((candidate) => candidate.id === linkedId)) {
					return {
						story,
						validation: validateInteractiveStory(story),
						nodeId: node.id,
						canvasId,
						canvasNodeId: linkedId,
						created: false,
					};
				}
			} catch {
				// Proceed to create a new canvas node when the existing project cannot be read.
			}
		}
		if (!cwd) throw new Error(t("interactive.studio.canvasLinkFailed"));
		const project = await runtime.workspace.load(cwd);
		const nodeType = req.nodeType ?? (node.media.kind === "video" ? "video" : "image");
		const kind = nodeType === "video" ? "video-generator" : "image-generator";
		const model = parseProductionModel(
			nodeType === "video" ? story.production?.videoModel : story.production?.imageModel,
		);
		const prompt = node.visualPrompt?.trim() || node.dialogue?.trim() || node.title;
		const canvasNodeId = crypto.randomUUID();
		try {
			await runtime.workspace.dispatch(cwd, [
				{
					type: "node.add",
					node: {
						id: canvasNodeId,
						kind,
						name: node.title,
						position: nextCanvasPosition(project),
						data: {
							prompt,
							aspectRatio: story.aspectRatio,
							...(model.providerId ? { providerId: model.providerId } : {}),
							...(model.modelId ? { modelId: model.modelId } : {}),
						},
					},
				},
			]);
		} catch (error) {
			const detail = error instanceof Error ? error.message : String(error);
			throw new Error(`${t("interactive.studio.canvasLinkFailed")}: ${detail}`);
		}
		const linkedStory: InteractiveStoryDocument = {
			...story,
			nodes: story.nodes.map((candidate) =>
				candidate.id === node.id
					? {
							...candidate,
							media: { ...candidate.media, sourceCanvasNodeId: canvasNodeId, sourceCanvasId: canvasId },
						}
					: candidate,
			),
		};
		const saved = await upsertStory(touchStory(linkedStory));
		return {
			story: saved.story,
			validation: saved.validation,
			nodeId: node.id,
			canvasId,
			canvasNodeId,
			created: true,
		};
	}

	async function syncNodeFromCanvas(
		projectId: string,
		storyId: string,
		req: StoryCanvasSyncRequest,
	): Promise<StoryCanvasSyncResult> {
		void projectId;
		const { story } = await requireStory(storyId);
		const node = story.nodes.find((candidate) => candidate.id === req.nodeId);
		if (!node) throw new Error(`Interactive story node not found: ${req.nodeId}`);
		const linkedId = node.media.sourceCanvasNodeId;
		const canvasId = node.media.sourceCanvasId ?? "default";
		const unsynced = (reason: string): StoryCanvasSyncResult => ({
			story,
			validation: validateInteractiveStory(story),
			nodeId: node.id,
			canvasId,
			canvasNodeId: linkedId ?? "",
			synced: false,
			reason,
		});
		if (!linkedId || !cwd) return unsynced(t("interactive.studio.syncNotLinked"));
		const project = await runtime.workspace.load(cwd);
		const canvasNode = project.graph.nodes.find((candidate) => candidate.id === linkedId);
		if (!canvasNode) return unsynced(t("interactive.studio.syncNotLinked"));
		const data = canvasNode.data;
		const assetIds = data.assetIds ?? [];
		const assetId = data.assetId ?? assetIds[assetIds.length - 1];
		const asset = assetId ? project.assets.find((candidate) => candidate.id === assetId) : undefined;
		if (!asset) return unsynced(t("interactive.studio.syncNoOutput"));
		const previews = await runtime.assetPreviewResolver.resolveAll(cwd, project.assets);
		const url = previews.get(asset.id) ?? asset.previewUrl;
		const assetPath = asset.filePath ?? asset.blobId;
		if (!url && !assetPath) return unsynced(t("interactive.studio.syncNoOutput"));
		const mediaKind = asset.kind === "video" ? "video" : "image";
		const durationMs =
			typeof asset.duration === "number" && asset.duration > 0
				? Math.round(asset.duration * 1000)
				: node.media.durationMs;
		const media: StoryMediaSnapshot = {
			kind: mediaKind,
			...(url ? { url, posterUrl: url } : {}),
			durationMs,
			placeholderConfirmed: true,
			...(assetPath ? { assetPath } : {}),
			sourceCanvasNodeId: linkedId,
			sourceCanvasId: canvasId,
		};
		const swapped = applyMediaSwap(story, node.id, media);
		const saved = await upsertStory(touchStory(swapped.story));
		return {
			story: saved.story,
			validation: saved.validation,
			nodeId: node.id,
			canvasId,
			canvasNodeId: linkedId,
			synced: true,
			mediaKind,
			report: swapped.report,
		};
	}

	async function importInteractiveManifest(
		projectId: string,
		input: { manifest: unknown; title?: string },
	): Promise<StoryMutationResponse> {
		void projectId;
		const invalid = () => new Error(t("interactive.studio.invalidManifest"));
		if (!input || typeof input !== "object") throw invalid();
		let candidate: unknown = input.manifest;
		if (candidate && typeof candidate === "object" && !Array.isArray(candidate) && "story" in candidate) {
			const wrapped = (candidate as { story?: unknown }).story;
			if (wrapped !== undefined) candidate = wrapped;
		}
		let base: InteractiveStoryDocument | undefined;
		if (isNewInteractiveStoryDocument(candidate)) {
			base = structuredClone(candidate);
		} else {
			const migrated = migrateLegacyStory(candidate, options.projectName);
			if (migrated) base = migrated;
		}
		if (!base || base.nodes.length === 0) throw invalid();
		const firstNode = base.nodes[0];
		if (!firstNode) throw invalid();
		const startNodeId = base.nodes.some((node) => node.id === base.startNodeId)
			? base.startNodeId
			: firstNode.id;
		const now = new Date().toISOString();
		const { projectName: _legacyProjectName, ...rest } = base as InteractiveStoryDocument & {
			projectName?: string;
		};
		const story: InteractiveStoryDocument = {
			...rest,
			id: `story-${crypto.randomUUID()}`,
			projectId: LOCAL_PROJECT_ID,
			sourceKind: "import",
			title: input.title?.trim() || base.title,
			startNodeId,
			variables: base.variables ?? [],
			createdAt: now,
			updatedAt: now,
		};
		return await upsertStory(story);
	}

	return {
		listAllStories: () => listProjectStories(LOCAL_PROJECT_ID),
		listProjectStories,
		createStory,
		importFromCanvas,
		getStory,
		saveStory,
		deleteStory,
		swapNodeMedia,
		revertNodeMedia,
		fixNodeTiming,
		validateStory,
		simulateStory,
		exportStory,
		listTemplates: (): { templates: InteractiveTemplateMeta[] } => ({ templates: INTERACTIVE_TEMPLATES }),
		generateNodeMedia,
		batchGenerateMedia,
		renderInteractiveVideos: (...args: unknown[]) => unsupported<StoryVideoRenderResult>(...args),
		linkNodeToCanvas,
		syncNodeFromCanvas,
		importInteractiveManifest,
	};
}

export type LocalInteractiveApi = ReturnType<typeof createLocalInteractiveApi>;
