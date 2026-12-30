import type {
	PluginAiModelListResult,
	PluginContext,
	PluginPromptAttachment,
	PluginRegisterShortcutScope,
} from "@astravia-org/plugin-sdk";
import { readJsonFile, writeJsonFile } from "@astravia-org/plugin-sdk";
import { ContentEntityExtractionService, type ContentEntityExtractionInput } from "../agent/entity-extraction";
import { ContentCreationAgentService } from "../agent/service";
import { ContentAssetPreviewResolver } from "../generation/asset-preview-resolver";
import { ContentAssetImportService } from "../generation/asset-import-service";
import { PluginContentArtifactStore } from "../generation/artifact-store";
import { createContentProviderRegistry } from "../generation/create-provider-registry";
import { ContentGenerationService } from "../generation/generation-service";
import { ContentLocalAssetService } from "../generation/local-asset-service";
import { ContentInteractiveStoryStore } from "../interactive/interactive-story-store";
import { RemakeAdaptationService, type RemakeAdaptationInput } from "../remake/adaptation";
import {
	buildRemakeProjectCommands,
	type RemakeProjectMappingOptions,
	type RemakeProjectNodeMap,
} from "../remake/remake-project";
import {
	runReferenceBreakdown,
	type ReferenceBreakdown,
	type ReferenceBreakdownOptions,
} from "../remake/reference-breakdown";
import { completeContentText } from "../shared/ai-request";
import { joinContentPath } from "../shared/path";
import { ContentRemakePlanStore } from "../remake/remake-plan-store";
import {
	renderTimelineToFfmpeg,
	type TimelineRenderResult,
} from "../timeline/timeline-render";
import type { ContentSubtitleCue } from "../timeline/timeline-captions";
import type { RemakePlan } from "../remake/remake-plan";
import { CONTENT_WORKSPACE_TAB_ID } from "./tools/shared";
import { PluginContentProjectHistoryRepository } from "../project/history-repository";
import { getContentProjectRegistry, type ContentProjectRegistry } from "../project/registry";
import { isContentProjectFile, serializeContentProject } from "../project/persistence";
import type { ContentProjectDocument } from "../project/types";
import { ContentCustomTemplateStore } from "../templates/custom-templates";
import { PluginContentProjectRepository } from "../project/repository";
import { ContentCreationWorkspace } from "../project/workspace";
import type { ContentAsset } from "../project/types";
import { ContentPromptOptimizationService } from "../prompt-optimization/prompt-optimization-service";
import { ContentSettingsStore } from "../settings/content-settings";
import { SETTINGS_VIEW_ID } from "../settings/view-id";
import { ContentRunApprovalStore } from "./run-approval";
import { ContentCustomSkillStore, type ImportedSkillFile } from "../skills/custom-skills";

/** Resources owned by one plugin activation. Instances may overlap during hot reload. */
export class ContentCreationPluginRuntime {
	readonly workspace: ContentCreationWorkspace;
	readonly agent: ContentCreationAgentService;
	readonly assetPreviewResolver: ContentAssetPreviewResolver;
	readonly localAssets: ContentLocalAssetService;
	readonly promptOptimization: ContentPromptOptimizationService;
	readonly runApprovals = new ContentRunApprovalStore();
	readonly settings: ContentSettingsStore;
	readonly interactiveStories: ContentInteractiveStoryStore;
	readonly remakePlans: ContentRemakePlanStore;

	private generationRuntime: ContentGenerationService | null = null;
	private mediaProviderSubscription: { dispose(): void } | null = null;
	private settingsSubscription: { dispose(): void } | null = null;
	private mediaProviderRefreshVersion = 0;
	private historyPersistenceErrorNotified = false;
	private readonly modelListeners = new Set<() => void>();
	private readonly canvasViewModeListeners = new Set<(mode: "canvas" | "storyboard") => void>();
	private disposed = false;
	private readonly artifacts: PluginContentArtifactStore;
	private readonly assetImports: ContentAssetImportService;
	private readonly projectRegistry: ContentProjectRegistry;
	readonly customTemplates: ContentCustomTemplateStore;
	readonly customSkills: ContentCustomSkillStore;

	private constructor(private readonly ctx: PluginContext) {
		this.settings = new ContentSettingsStore({
			readJson: (key) => readJsonFile<unknown>(ctx.storage, key),
			writeJson: (key, value) => writeJsonFile(ctx.storage, key, value).then(() => undefined),
			readSecret: (key) => ctx.secrets.get(key),
			writeSecret: (key, value) => ctx.secrets.set(key, value),
		});
		this.interactiveStories = new ContentInteractiveStoryStore({
			readJson: (key) => readJsonFile<unknown>(ctx.storage, key),
			writeJson: (key, value) => writeJsonFile(ctx.storage, key, value).then(() => undefined),
		});
		this.remakePlans = new ContentRemakePlanStore({
			readJson: (key) => readJsonFile<unknown>(ctx.storage, key),
			writeJson: (key, value) => writeJsonFile(ctx.storage, key, value).then(() => undefined),
		});
		this.projectRegistry = getContentProjectRegistry(ctx.storage);
		this.customTemplates = new ContentCustomTemplateStore(ctx.storage);
		this.customSkills = new ContentCustomSkillStore({
			readJson: (key) => readJsonFile<unknown>(ctx.storage, key),
			writeJson: (key, value) => writeJsonFile(ctx.storage, key, value).then(() => undefined),
		});
		this.workspace = new ContentCreationWorkspace(new PluginContentProjectRepository(ctx.fs, ctx.storage), {
			historyRepository: new PluginContentProjectHistoryRepository(ctx.storage),
			onHistoryPersistenceError: (error) => {
				if (this.historyPersistenceErrorNotified) return;
				this.historyPersistenceErrorNotified = true;
				ctx.ui.notify({ message: ctx.i18n.t("error.historyPersistence"), error });
			},
			onProjectSaved: (project) => {
				if (!project.cwd) return;
				return this.projectRegistry.record({
					cwd: project.cwd,
					projectId: project.projectId,
					title: project.workflow.title,
					revision: project.revision,
					updatedAt: project.updatedAt,
				});
			},
		});
		const artifacts = new PluginContentArtifactStore(ctx.fs, ctx.storage, ctx.artifacts);
		const assetImports = new ContentAssetImportService(this.workspace, artifacts);
		this.agent = new ContentCreationAgentService(this.workspace, () => this.generation);
		this.assetPreviewResolver = new ContentAssetPreviewResolver(ctx.fs, ctx.storage);
		this.localAssets = new ContentLocalAssetService(ctx.fs, assetImports);
		this.promptOptimization = new ContentPromptOptimizationService(ctx.ai);
		this.artifacts = artifacts;
		this.assetImports = assetImports;
	}

	static async create(ctx: PluginContext): Promise<ContentCreationPluginRuntime> {
		const runtime = new ContentCreationPluginRuntime(ctx);
		try {
			await runtime.initialize();
			return runtime;
		} catch (error) {
			runtime.dispose();
			throw error;
		}
	}

	get generation(): ContentGenerationService {
		if (!this.generationRuntime) {
			throw new Error("content-creation generation runtime is not available");
		}
		return this.generationRuntime;
	}

	registerShortcutScope: PluginRegisterShortcutScope = (contribution) =>
		this.ctx.ui.registerShortcutScope(contribution);


	/** 面板里的「设置」入口：跳到本插件自己的工作区配置页。 */
	openSettings = (): void => {
		this.ctx.ui.openWorkspaceView(SETTINGS_VIEW_ID);
	};

	publishPromptAttachment(attachment: PluginPromptAttachment | null): void {
		this.ctx.ui.setPromptAttachment(attachment);
	}

	private selectedNodeIds: readonly string[] = [];

	/** The canvas selection is also the default target for one-call generation tools. */
	setSelectedNodeIds(nodeIds: readonly string[]): void {
		this.selectedNodeIds = [...nodeIds];
	}

	readSelectedNodeIds(): readonly string[] {
		return this.selectedNodeIds;
	}

	notifyError(message: string, error: unknown): void {
		this.ctx.ui.notify({ message, error });
	}

	notify(message: string): void {
		this.ctx.ui.notify({ message });
	}

	/** Send a 3D modeling brief to the host conversation Agent (creates a session when none is active). */
	async askAgentBuild3D(cwd: string, brief: string): Promise<void> {
		const trimmed = brief.trim();
		if (!trimmed) throw new Error(this.ctx.i18n.t("node.stage3d.aiPromptRequired"));
		const prompt = this.ctx.i18n.t("node.stage3d.agentBrief", { brief: trimmed });
		const send = async () => {
			try {
				return await this.ctx.conversation.sendPrompt(prompt);
			} catch {
				await this.ctx.conversation.createSession(cwd);
				return await this.ctx.conversation.sendPrompt(prompt);
			}
		};
		const result = await send();
		if (result.status === "failed") {
			throw new Error(result.error?.message ?? this.ctx.i18n.t("node.stage3d.agentFailed"));
		}
	}

	openWorkspaceTab(cwd: string): void {
		this.ctx.ui.openActivityTab(CONTENT_WORKSPACE_TAB_ID, { width: "max", cwd });
	}

	async listProjects(): Promise<Awaited<ReturnType<ContentProjectRegistry["list"]>>> {
		return await this.projectRegistry.list();
	}

	/** Create an app-managed project folder under the current workspace and open it in a new tab. */
	async createProject(
		name: string,
		parentCwd: string | null,
	): Promise<{ cwd: string; project: ContentProjectDocument }> {
		const trimmed = name.trim();
		if (!trimmed) throw new Error("project name is required");
		const cwd = await this.createManagedProjectDirectory(parentCwd, trimmed);
		const project = await this.workspace.dispatch(cwd, [
			{ type: "workflow.update", workflow: { title: trimmed } },
		]);
		this.openWorkspaceTab(cwd);
		return { cwd, project };
	}

	/** Import a serialized project document into an app-managed project folder and open it. */
	async importProjectDocument(
		parentCwd: string | null,
		document: unknown,
		name?: string,
	): Promise<{ cwd: string; project: ContentProjectDocument }> {
		if (!isContentProjectFile(document)) throw new Error("imported project file is invalid");
		const requestedTitle = name?.trim();
		const rawWorkflow = (document as { workflow?: { title?: unknown } }).workflow;
		const documentTitle =
			typeof rawWorkflow?.title === "string" ? rawWorkflow.title.trim() || undefined : undefined;
		const title = requestedTitle || documentTitle || "Imported project";
		const cwd = await this.createManagedProjectDirectory(parentCwd, title);
		let project = await this.workspace.importDocument(cwd, document, true);
		if (requestedTitle && project.workflow.title !== requestedTitle) {
			project = await this.workspace.dispatch(cwd, [
				{ type: "workflow.update", workflow: { title: requestedTitle } },
			]);
		}
		this.openWorkspaceTab(cwd);
		return { cwd, project };
	}

	/** Link an existing local folder as a project: record it in the list and open a tab for it. */
	async linkProjectFolder(path: string, name?: string): Promise<{ cwd: string; title: string }> {
		const cwd = path.trim();
		if (!cwd || !(cwd.startsWith("/") || /^[a-zA-Z]:[\\/]/.test(cwd))) {
			throw new Error("absolute folder path is required");
		}
		let project: ContentProjectDocument | null = null;
		try {
			project = await this.workspace.load(cwd);
		} catch {
			// The folder may be outside the current session's readable roots; the new tab can still load it.
		}
		const fallbackTitle = cwd.replace(/\\/g, "/").split("/").filter(Boolean).pop() || "Project";
		const title = name?.trim() || project?.workflow.title?.trim() || fallbackTitle;
		if (project && name?.trim() && project.workflow.title !== name.trim()) {
			try {
				project = await this.workspace.dispatch(cwd, [{ type: "workflow.update", workflow: { title: name.trim() } }]);
			} catch {
				// Renaming is best-effort when the folder is not writable from this session.
			}
		}
		await this.projectRegistry.record({
			cwd,
			projectId: project?.projectId ?? crypto.randomUUID(),
			title,
			revision: project?.revision ?? 0,
			updatedAt: project?.updatedAt,
		});
		this.openWorkspaceTab(cwd);
		return { cwd, title };
	}

	/** Save a serialized project document through the host's native save dialog. */
	async exportProjectToFile(cwd: string | null, fileName?: string): Promise<string | null> {
		const project = await this.workspace.load(cwd);
		const document = serializeContentProject(project);
		const base = (fileName?.trim() || project.workflow.title.trim() || "content-project").replace(/[\\/:*?"<>|]+/g, "_");
		return await this.ctx.fs.saveAs(`${base}.content-project.json`, JSON.stringify(document, null, 2), "utf8", {
			title: base,
			filters: [{ name: "JSON", extensions: ["json"] }],
		});
	}

	/** Delete a project's plugin data and remove it from the project list. Workspace folders themselves stay. */
	async deleteProject(cwd: string, projectId?: string): Promise<void> {
		await this.projectRegistry.remove(cwd, projectId);
		await this.interactiveStories.save(cwd, []).catch(() => undefined);
		await this.remakePlans.save(cwd, []).catch(() => undefined);
		await this.ctx.fs.delete(joinContentPath(cwd, "content-creation.json")).catch(() => undefined);
		await this.ctx.fs.delete(joinContentPath(cwd, ".content-canvases")).catch(() => undefined);
		this.workspace.forget(cwd);
	}

	private async createManagedProjectDirectory(parentCwd: string | null, title: string): Promise<string> {
		const parent = parentCwd?.trim();
		if (!parent) throw new Error("workspace directory is required");
		const slugBase =
			title
				.toLowerCase()
				.replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-")
				.replace(/^-+|-+$/g, "")
				.slice(0, 40) || "project";
		const folder = `${slugBase}-${crypto.randomUUID().slice(0, 6)}`;
		const cwd = joinContentPath(joinContentPath(parent, ".content-projects"), folder);
		await this.ctx.fs.createDirectory(cwd);
		return cwd;
	}

	async applyRemakePlan(
		cwd: string,
		plan: RemakePlan,
		options: RemakeProjectMappingOptions = {},
	): Promise<{
		projectId: string;
		revision: number;
		nodeCount: number;
		edgeCount: number;
		nodeIds: readonly string[];
		nodeMap: RemakeProjectNodeMap;
	}> {
		const prefix = options.idPrefix?.trim() || `remake-${crypto.randomUUID().slice(0, 6)}`;
		const mapping = buildRemakeProjectCommands(plan, { ...options, idPrefix: prefix });
		const project = await this.agent.applyRemakePlan(cwd, plan, { ...options, idPrefix: prefix });
		this.openWorkspaceTab(cwd);
		const nodeIds = project.graph.nodes
			.filter(
				(node) =>
					node.id.startsWith(`${prefix}-`) &&
					(node.kind === "image-generator" ||
						node.kind === "video-generator" ||
						node.kind === "audio-generator"),
			)
			.map((node) => node.id);
		return {
			projectId: project.projectId,
			revision: project.revision,
			nodeCount: project.graph.nodes.length,
			edgeCount: project.graph.edges.length,
			nodeIds,
			nodeMap: mapping.nodeIds,
		};
	}

	async prepareRemakeGenerationRun(cwd: string, nodeIds: readonly string[]): Promise<void> {
		const run = await this.agent.prepareRun(cwd, nodeIds);
		this.runApprovals.request(run.id);
	}

	async breakdownRemakeReference(cwd: string, options: ReferenceBreakdownOptions): Promise<ReferenceBreakdown> {
		return await runReferenceBreakdown({ command: this.ctx.command, fs: this.ctx.fs }, cwd, options);
	}

	async adaptRemakePlan(input: RemakeAdaptationInput) {
		return await new RemakeAdaptationService(this.ctx.ai).adapt(input);
	}

	/** Host-managed text completion for local remake helpers (per-shot direction, film review). */
	async completeRemakeText(input: {
		prompt: string;
		systemPrompt?: string;
		modelKey?: string;
		signal?: AbortSignal;
	}): Promise<{ text: string; modelKey: string }> {
		const result = await completeContentText(
			this.ctx.ai,
			{
				...(input.modelKey ? { modelKey: input.modelKey } : {}),
				...(input.systemPrompt ? { systemPrompt: input.systemPrompt } : {}),
				prompt: input.prompt,
				temperature: 0.4,
				maxTokens: 4_000,
			},
			input.signal,
		);
		return { text: result.text, modelKey: result.modelKey };
	}

	/** Story entity extraction for script / prompt nodes (model with deterministic fallback). */
	async extractContentEntities(input: ContentEntityExtractionInput) {
		return await new ContentEntityExtractionService(this.ctx.ai).extract(input);
	}

	/** Plugin-level JSON storage (local remake character library, etc.). */
	async readPluginJson(key: string): Promise<unknown> {
		if (this.disposed) return null;
		return await readJsonFile<unknown>(this.ctx.storage, key).catch(() => null);
	}

	async writePluginJson(key: string, value: unknown): Promise<void> {
		if (this.disposed) return;
		await writeJsonFile(this.ctx.storage, key, value);
	}

	async saveLocalRemakeVideo(cwd: string, fileName: string, dataBase64: string): Promise<string> {
		const safeName = fileName.trim().replace(/[^a-zA-Z0-9._-]+/g, "_") || "reference.mp4";
		const directory = ".content-remake";
		await this.ctx.fs.createDirectory(joinContentPath(cwd, directory)).catch(() => undefined);
		const relativePath = `${directory}/${crypto.randomUUID().slice(0, 8)}-${safeName}`;
		await this.ctx.fs.writeFile(joinContentPath(cwd, relativePath), dataBase64, "base64");
		return relativePath;
	}

	async downloadRemakeVideo(cwd: string, url: string): Promise<string> {
		let parsed: URL;
		try {
			parsed = new URL(url.trim());
		} catch {
			throw new Error("Invalid video URL");
		}
		if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
			throw new Error("Only http and https video URLs are supported");
		}
		const response = await this.ctx.network.request<string>({
			url: parsed.toString(),
			method: "GET",
			responseType: "base64",
			timeoutMs: 300_000,
		});
		if (!response.ok) throw new Error(`Video download returned HTTP ${response.status}`);
		const pathname = parsed.pathname.toLowerCase();
		const extension = /\.(mp4|mov|webm|m4v|mkv)$/.test(pathname)
			? pathname.slice(pathname.lastIndexOf("."))
			: ".mp4";
		return await this.saveLocalRemakeVideo(cwd, `remote-video${extension}`, response.body);
	}

	async saveCustomTemplate(cwd: string, name: string): Promise<{ id: string; name: string }> {
		const project = await this.workspace.load(cwd);
		const template = await this.customTemplates.saveFromProject(name, project);
		return { id: template.id, name: template.name };
	}

	async applyCustomTemplate(cwd: string, templateId: string): Promise<{ nodeCount: number; revision: number }> {
		const template = await this.customTemplates.load(templateId);
		if (!template) throw new Error(`custom template not found: ${templateId}`);
		const project = await this.agent.applyCustomTemplate(cwd, template);
		this.openWorkspaceTab(cwd);
		return { nodeCount: template.nodes.length, revision: project.revision };
	}

	async importCustomTemplate(payload: unknown, fileName?: string) {
		return await this.customTemplates.importTemplate(payload, fileName);
	}

	async exportCustomTemplateFile(templateId: string): Promise<string | null> {
		const template = await this.customTemplates.load(templateId);
		if (!template) throw new Error(`custom template not found: ${templateId}`);
		const base = template.name.trim().replace(/[\\/:*?"<>|]+/g, "_") || "content-template";
		return await this.ctx.fs.saveAs(
			`${base}.content-template.json`,
			JSON.stringify(template, null, 2),
			"utf8",
			{ title: base, filters: [{ name: "JSON", extensions: ["json"] }] },
		);
	}

	async listImportedSkills() {
		return await this.customSkills.list();
	}

	async importSkillFiles(cwd: string | null, files: readonly ImportedSkillFile[], category?: string) {
		return await this.customSkills.import(this.ctx.fs, cwd, files, category);
	}

	async removeImportedSkill(id: string): Promise<boolean> {
		return await this.customSkills.remove(id);
	}

	async pickLocalFolder(): Promise<string | null> {
		return await this.ctx.official.dialog.selectFolder();
	}

	/** Bring a skill into the host composer as an `@skill:` badge in a fresh session draft. */
	async useSkillInComposer(skillName: string, cwd: string | null): Promise<void> {
		const name = skillName.trim();
		if (!name) throw new Error("skill name is required");
		const targetCwd = cwd?.trim();
		if (!targetCwd) throw new Error("workspace directory is required");
		await this.ctx.official.navigation.open({
			target: "new-session",
			cwd: targetCwd,
			draft: `@skill:${name} `,
		});
	}

	async prepareAllGenerationRun(cwd: string): Promise<void> {
		const run = await this.agent.prepareRun(cwd);
		this.runApprovals.request(run.id);
	}

	async renderTimeline(
		cwd: string,
		options: {
			outputPath?: string;
			width?: number;
			height?: number;
			crf?: number;
			preset?: string;
			subtitleCues?: readonly ContentSubtitleCue[];
			fps?: number;
			includeVideoAudio?: boolean;
			subtitleStyle?: {
				fontSize?: number;
				fontName?: string;
				color?: string;
				outlineColor?: string;
				alignment?: "top" | "middle" | "bottom";
			};
			timeoutMs?: number;
			onProgress?: (progress: number) => void;
			signal?: AbortSignal;
		} = {},
	): Promise<TimelineRenderResult & { assetId: string }> {
		const project = await this.workspace.load(cwd);
		const token = new Date().toISOString().replace(/[:.]/g, "-");
		const outputPath = options.outputPath?.trim() || `output/timeline-${token}.mp4`;
		const result = await renderTimelineToFfmpeg(
			{ command: this.ctx.command, fs: this.ctx.fs, storage: this.ctx.storage },
			{
				cwd,
				project,
				outputPath,
				...(options.width !== undefined ? { width: options.width } : {}),
				...(options.height !== undefined ? { height: options.height } : {}),
				...(options.crf !== undefined ? { crf: options.crf } : {}),
				...(options.preset ? { preset: options.preset } : {}),
				...(options.subtitleCues ? { subtitleCues: options.subtitleCues } : {}),
				...(options.fps !== undefined ? { fps: options.fps } : {}),
				...(options.includeVideoAudio !== undefined ? { includeVideoAudio: options.includeVideoAudio } : {}),
				...(options.subtitleStyle ? { subtitleStyle: options.subtitleStyle } : {}),
				...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
				...(options.onProgress ? { onProgress: options.onProgress } : {}),
				...(options.signal ? { signal: options.signal } : {}),
			},
		);
		const assetId = crypto.randomUUID();
		const slash = Math.max(outputPath.lastIndexOf("/"), outputPath.lastIndexOf("\\"));
		const name = slash >= 0 ? outputPath.slice(slash + 1) : outputPath || "timeline.mp4";
		await this.workspace.dispatch(cwd, [
			{
				type: "asset.add",
				asset: {
					id: assetId,
					filePath: outputPath,
					kind: "video",
					name,
					mimeType: "video/mp4",
					duration: result.durationSec,
					width: result.width,
					height: result.height,
					createdAt: new Date().toISOString(),
				},
			},
		]);
		this.notify(this.ctx.i18n.t("timeline.export.saved", { path: outputPath }));
		return { ...result, assetId };
	}

	async exportInteractiveStoryHtml(html: string, fileName: string): Promise<string | null> {
		try {
			const saved = await this.ctx.fs.saveAs(fileName, html, "utf8", {
				title: fileName,
				filters: [{ name: "HTML", extensions: ["html"] }],
			});
			if (saved) this.notify(this.ctx.i18n.t("interactive.export.saved"));
			return saved;
		} catch (error) {
			this.notifyError(this.ctx.i18n.t("interactive.export.failed"), error);
			return null;
		}
	}

	async importTemplateMediaAssets(
		cwd: string | null,
		files: ReadonlyArray<{
			name: string;
			kind: "image" | "video" | "audio";
			mimeType: string;
			dataBase64: string;
			width?: number;
			height?: number;
			duration?: number;
		}>,
	): Promise<Record<string, string>> {
		const idByName: Record<string, string> = {};
		const idByData = new Map<string, string>();
		const assets: ContentAsset[] = [];
		const createdBlobIds: string[] = [];
		const createdAt = new Date().toISOString();
		try {
			for (const file of files) {
				if (Object.hasOwn(idByName, file.name)) continue;
				const existingId = idByData.get(file.dataBase64);
				if (existingId) {
					idByName[file.name] = existingId;
					continue;
				}
				const id = crypto.randomUUID();
				const stored = await this.artifacts.putImported(id, {
					name: file.name,
					mimeType: file.mimeType,
					data: file.dataBase64,
				});
				createdBlobIds.push(stored.blobId);
				assets.push({
					id,
					kind: file.kind,
					name: file.name,
					mimeType: stored.mimeType || file.mimeType,
					blobId: stored.blobId,
					...(file.width === undefined ? {} : { width: file.width }),
					...(file.height === undefined ? {} : { height: file.height }),
					...(file.duration === undefined ? {} : { duration: file.duration }),
					createdAt,
				});
				idByData.set(file.dataBase64, id);
				idByName[file.name] = id;
			}
			if (assets.length > 0) {
				await this.workspace.dispatch(
					cwd,
					assets.map((asset) => ({ type: "asset.add" as const, asset })),
				);
			}
			return idByName;
		} catch (error) {
			for (const blobId of createdBlobIds) {
				await this.artifacts.deleteImported?.(blobId).catch(() => undefined);
			}
			throw error;
		}
	}

	async exportInteractiveStoryZip(base64: string, fileName: string): Promise<string | null> {
		try {
			const saved = await this.ctx.fs.saveAs(fileName, base64, "base64", {
				title: fileName,
				filters: [{ name: "ZIP", extensions: ["zip"] }],
			});
			if (saved) this.notify(this.ctx.i18n.t("interactive.export.saved"));
			return saved;
		} catch (error) {
			this.notifyError(this.ctx.i18n.t("interactive.export.failed"), error);
			return null;
		}
	}

	subscribeModels(listener: () => void): () => void {
		if (this.disposed) return () => undefined;
		this.modelListeners.add(listener);
		return () => this.modelListeners.delete(listener);
	}

	/** Ask the canvas host to switch between the canvas graph and the storyboard view. */
	requestCanvasViewMode(mode: "canvas" | "storyboard"): void {
		if (this.disposed) return;
		for (const listener of this.canvasViewModeListeners) listener(mode);
	}

	subscribeCanvasViewMode(listener: (mode: "canvas" | "storyboard") => void): () => void {
		if (this.disposed) return () => undefined;
		this.canvasViewModeListeners.add(listener);
		return () => this.canvasViewModeListeners.delete(listener);
	}

	/** Host-managed AI model catalog, used to populate the remake adaptation model dropdown. */
	async getModels(): Promise<PluginAiModelListResult> {
		if (this.disposed) return { defaultModel: null, models: [] };
		return await this.ctx.ai.listModels().catch(() => ({ defaultModel: null, models: [] }));
	}

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		this.runApprovals.clear();
		this.mediaProviderRefreshVersion += 1;
		this.generationRuntime?.dispose();
		this.mediaProviderSubscription?.dispose();
		this.settingsSubscription?.dispose();
		this.mediaProviderSubscription = null;
		this.settingsSubscription = null;
		this.modelListeners.clear();
		this.canvasViewModeListeners.clear();
	}

	private async initialize(): Promise<void> {
		this.mediaProviderSubscription = this.ctx.media.onProvidersChanged(() => {
			void this.refreshMediaProviders();
		});
		// 密钥改动会改变可用模型清单，所以配置页保存后要重新广播一次。
		this.settingsSubscription = { dispose: this.settings.subscribe(() => this.emitModelsChanged()) };
		await this.settings.load();
		await this.refreshMediaProviders();
	}

	private async refreshMediaProviders(): Promise<void> {
		const refreshVersion = ++this.mediaProviderRefreshVersion;
		const mediaProviders = await this.ctx.media.listProviders().catch((error: unknown) => {
			this.ctx.ui.notify({ message: this.ctx.i18n.t("error.mediaProviderDiscovery"), error });
			return [];
		});
		if (this.disposed || refreshVersion !== this.mediaProviderRefreshVersion) return;

		const providers = createContentProviderRegistry(
			this.ctx.network,
			this.settings,
			this.ctx.media,
			this.ctx.jobs,
			mediaProviders,
			this.ctx.command,
			this.ctx.fs,
		);
		const nextGenerationRuntime = new ContentGenerationService(
			this.workspace,
			providers,
			this.artifacts,
			this.assetImports,
		);
		const previousGenerationRuntime = this.generationRuntime;
		this.generationRuntime = nextGenerationRuntime;
		previousGenerationRuntime?.dispose();
		this.emitModelsChanged();
	}

	private emitModelsChanged(): void {
		if (this.disposed) return;
		for (const listener of this.modelListeners) listener();
	}
}
