import {
	createExtensionEventBus,
	createExtensionRuntime,
	type EventBus,
	type LoadExtensionsResult,
} from "../../extensions/index.js";
import { CONFIG_DIR_NAME } from "../../identity.js";
import type { Theme } from "../../theme/index.js";
import type { ResourceDiagnostic } from "../contracts/diagnostics.js";
import type {
	ResourceExtensionPaths,
	SessionResourceRuntime,
	SessionResourceRuntimeOptions,
} from "../contracts/resource-runtime.js";
import type { ResolvedResourcePath, ResourcePathMetadata } from "../contracts/resource-source.js";
import { isResourceEnabledByOverrides } from "../packages/resource-patterns.js";
import type { PromptTemplate } from "../prompts/index.js";
import type { Skill } from "../skills/index.js";
import { discoverPromptFile, loadProjectContextFiles, resolvePromptInput } from "./context-resources.js";
import { loadExtensionResources } from "./extension-resources.js";
import { loadPromptResources } from "./prompt-resource-state.js";
import { mergeResourcePaths, ResourceMetadataIndex, resolveResourcePath } from "./resource-state.js";
import { computeSkillsFingerprint, loadSkillResources } from "./skill-resource-state.js";
import { loadThemeResources } from "./theme-resources.js";

export function createSessionResourceRuntime(options: SessionResourceRuntimeOptions): SessionResourceRuntime {
	return new DefaultSessionResourceRuntime(options);
}

class DefaultSessionResourceRuntime implements SessionResourceRuntime {
	private readonly options: SessionResourceRuntimeOptions;
	private readonly projectCwd: string | undefined;
	private readonly metadata: ResourceMetadataIndex;
	private readonly eventBus: EventBus;
	private additionalExtensionPaths: string[];
	private additionalSkillPaths: string[];
	private runtimeSkillPaths: string[];
	private extensionsResult: LoadExtensionsResult;
	private skills: Skill[] = [];
	private skillDiagnostics: ResourceDiagnostic[] = [];
	private prompts: PromptTemplate[] = [];
	private promptDiagnostics: ResourceDiagnostic[] = [];
	private themes: Theme[] = [];
	private themeDiagnostics: ResourceDiagnostic[] = [];
	private agentsFiles: Array<{ path: string; content: string }> = [];
	private systemPrompt: string | undefined;
	private appendSystemPrompt: string[] = [];
	private nonRuntimeSkillPaths: string[] = [];
	private lastSkillPaths: string[] = [];
	private lastPromptPaths: string[] = [];
	private lastThemePaths: string[] = [];
	private skillsFingerprint = "";
	private contextResourcesFingerprint = "";
	private skillOperation: Promise<void> = Promise.resolve();
	private promptOperation: Promise<void> = Promise.resolve();
	private themeOperation: Promise<void> = Promise.resolve();

	constructor(options: SessionResourceRuntimeOptions) {
		this.options = options;
		this.projectCwd = options.scope === "global" ? undefined : options.cwd;
		this.metadata = new ResourceMetadataIndex(options.resourceAccess.paths, options.cwd, options.agentDir);
		this.eventBus = options.eventBus ?? createExtensionEventBus();
		this.additionalExtensionPaths = options.additionalExtensionPaths ?? [];
		this.additionalSkillPaths = options.additionalSkillPaths ?? [];
		this.runtimeSkillPaths = this.merge([], options.runtimeSkillPaths ?? []);
		this.extensionsResult = { extensions: [], errors: [], runtime: createExtensionRuntime() };
	}

	getExtensions(): LoadExtensionsResult {
		return this.extensionsResult;
	}

	getSkills(): { skills: Skill[]; diagnostics: ResourceDiagnostic[] } {
		return { skills: [...this.skills], diagnostics: [...this.skillDiagnostics] };
	}

	getPrompts(): { prompts: PromptTemplate[]; diagnostics: ResourceDiagnostic[] } {
		return { prompts: [...this.prompts], diagnostics: [...this.promptDiagnostics] };
	}

	getThemes(): { themes: Theme[]; diagnostics: ResourceDiagnostic[] } {
		return { themes: this.themes, diagnostics: this.themeDiagnostics };
	}

	getAgentsFiles(): { agentsFiles: Array<{ path: string; content: string }> } {
		return { agentsFiles: this.agentsFiles };
	}

	getSystemPrompt(): string | undefined {
		return this.systemPrompt;
	}

	getAppendSystemPrompt(): string[] {
		return this.appendSystemPrompt;
	}

	getPathMetadata(): Map<string, ResourcePathMetadata> {
		return this.metadata.get();
	}

	setAdditionalSkillPaths(paths: string[], signal?: AbortSignal): Promise<void> {
		return this.enqueueSkillOperation(() => this.setAdditionalSkillPathsNow(paths, signal));
	}

	private async setAdditionalSkillPathsNow(paths: string[], signal?: AbortSignal): Promise<void> {
		const previousPaths = this.merge([], this.additionalSkillPaths);
		const nextPaths = this.merge([], paths);
		if (
			previousPaths.length === nextPaths.length &&
			previousPaths.every((path, index) => path === nextPaths[index])
		) {
			return;
		}
		const previous = new Set(previousPaths);
		this.additionalSkillPaths = nextPaths;
		this.nonRuntimeSkillPaths = this.merge(
			this.nonRuntimeSkillPaths.filter(
				(path) => !previous.has(this.options.resourceAccess.paths.resolve(this.options.cwd, path)),
			),
			this.additionalSkillPaths,
		);
		this.lastSkillPaths = this.merge(this.nonRuntimeSkillPaths, this.runtimeSkillPaths);
		await this.reloadSkillsNow(signal);
	}

	setRuntimeSkillPaths(paths: string[], signal?: AbortSignal): Promise<void> {
		return this.enqueueSkillOperation(() => this.setRuntimeSkillPathsNow(paths, signal));
	}

	private async setRuntimeSkillPathsNow(paths: string[], signal?: AbortSignal): Promise<void> {
		const nextPaths = this.merge([], paths);
		if (
			this.runtimeSkillPaths.length === nextPaths.length &&
			this.runtimeSkillPaths.every((path, index) => path === nextPaths[index])
		) {
			return;
		}
		this.runtimeSkillPaths = nextPaths;
		this.lastSkillPaths = this.merge(this.nonRuntimeSkillPaths, this.runtimeSkillPaths);
		await this.reloadSkillsNow(signal);
	}

	setAdditionalExtensionPaths(paths: string[]): void {
		this.additionalExtensionPaths = this.merge([], paths);
	}

	reloadSkills(signal?: AbortSignal): Promise<void> {
		return this.enqueueSkillOperation(() => this.reloadSkillsNow(signal));
	}

	private async reloadSkillsNow(
		signal?: AbortSignal,
		extensionPaths: NonNullable<ResourceExtensionPaths["skillPaths"]> = [],
	): Promise<void> {
		// Capture the baseline before loading so edits during the load remain visible to the next refresh.
		const fingerprint = await this.computeFingerprint(signal);
		await this.updateSkills(this.lastSkillPaths, extensionPaths, signal);
		this.skillsFingerprint = fingerprint;
	}

	async extendResources(paths: ResourceExtensionPaths, signal?: AbortSignal): Promise<void> {
		const skills = this.normalizeExtensionPaths(paths.skillPaths ?? []);
		const prompts = this.normalizeExtensionPaths(paths.promptPaths ?? []);
		const themes = this.normalizeExtensionPaths(paths.themePaths ?? []);
		if (skills.length > 0) {
			await this.enqueueSkillOperation(async () => {
				this.nonRuntimeSkillPaths = this.merge(
					this.nonRuntimeSkillPaths,
					skills.map((entry) => entry.path),
				);
				this.lastSkillPaths = this.merge(this.nonRuntimeSkillPaths, this.runtimeSkillPaths);
				await this.reloadSkillsNow(signal, skills);
			});
		}
		if (prompts.length > 0) {
			await this.enqueuePromptOperation(async () => {
				const nextPaths = this.merge(
					this.lastPromptPaths,
					prompts.map((entry) => entry.path),
				);
				await this.updatePrompts(nextPaths, prompts, signal);
				this.lastPromptPaths = nextPaths;
			});
		}
		if (themes.length > 0) {
			await this.enqueueThemeOperation(async () => {
				const nextPaths = this.merge(
					this.lastThemePaths,
					themes.map((entry) => entry.path),
				);
				await this.updateThemes(nextPaths, themes, signal);
				this.lastThemePaths = nextPaths;
			});
		}
	}

	async reload(signal?: AbortSignal): Promise<void> {
		signal?.throwIfAborted();
		// Convention-based Agent Skills are loaded with their own scope and switch in updateSkills.
		const resolved = await this.options.packages.resolve(undefined, {
			scope: this.options.scope,
			includeAncestorAgentSkills: false,
		});
		signal?.throwIfAborted();
		const additional = await this.options.packages.resolveAdditionalSources(this.additionalExtensionPaths, {
			temporary: true,
		});
		signal?.throwIfAborted();
		this.metadata.reset();
		const enabledExtensions = this.enabledPaths(resolved.extensions);
		const enabledSkills = await Promise.all(
			this.metadata.enabled(resolved.skills).map((resource) => this.resolveSkillPath(resource, signal)),
		);
		signal?.throwIfAborted();
		const enabledPrompts = this.enabledPaths(resolved.prompts);
		const enabledThemes = this.enabledPaths(resolved.themes);
		const additionalExtensions = this.enabledPaths(additional.extensions);
		const additionalSkills = this.enabledPaths(additional.skills);
		const additionalPrompts = this.enabledPaths(additional.prompts);
		const additionalThemes = this.enabledPaths(additional.themes);

		const extensionPaths = this.options.noExtensions
			? additionalExtensions
			: this.merge(enabledExtensions, additionalExtensions);
		const extensionsResult = await loadExtensionResources({
			paths: extensionPaths,
			cwd: this.options.cwd,
			resourceAccess: this.options.resourceAccess,
			factoryLoader: this.options.extensionFactoryLoader,
			commandExecutor: this.options.extensionCommandExecutor,
			eventBus: this.eventBus,
			factories: this.options.extensionFactories ?? [],
		});
		signal?.throwIfAborted();
		this.extensionsResult = this.options.extensionsOverride
			? this.options.extensionsOverride(extensionsResult)
			: extensionsResult;

		const skillPaths = this.options.noSkills
			? this.merge(additionalSkills, this.additionalSkillPaths)
			: this.merge([...enabledSkills, ...additionalSkills], this.additionalSkillPaths);
		await this.enqueueSkillOperation(async () => {
			this.nonRuntimeSkillPaths = skillPaths;
			this.lastSkillPaths = this.merge(this.nonRuntimeSkillPaths, this.runtimeSkillPaths);
			await this.reloadSkillsNow(signal);
		});
		const promptPaths = this.options.noPromptTemplates
			? this.merge(additionalPrompts, this.options.additionalPromptTemplatePaths ?? [])
			: this.merge([...enabledPrompts, ...additionalPrompts], this.options.additionalPromptTemplatePaths ?? []);
		await this.enqueuePromptOperation(async () => {
			await this.updatePrompts(promptPaths, [], signal);
			this.lastPromptPaths = promptPaths;
		});
		const themePaths = this.options.noThemes
			? this.merge(additionalThemes, this.options.additionalThemePaths ?? [])
			: this.merge([...enabledThemes, ...additionalThemes], this.options.additionalThemePaths ?? []);
		await this.enqueueThemeOperation(async () => {
			await this.updateThemes(themePaths, [], signal);
			this.lastThemePaths = themePaths;
		});
		for (const extension of this.extensionsResult.extensions) this.metadata.addDefault(extension.path);
		await this.updateContextResources(signal);
	}

	refreshSkillsIfChanged(signal?: AbortSignal): Promise<boolean> {
		return this.enqueueSkillOperation(() => this.refreshSkillsIfChangedNow(signal));
	}

	private async refreshSkillsIfChangedNow(signal?: AbortSignal): Promise<boolean> {
		const fingerprint = await this.computeFingerprint(signal);
		if (fingerprint === this.skillsFingerprint) return false;
		await this.updateSkills(this.lastSkillPaths, [], signal);
		this.skillsFingerprint = fingerprint;
		return true;
	}

	async refreshContextResourcesIfChanged(signal?: AbortSignal): Promise<boolean> {
		const resources = await this.readContextResources(signal);
		const fingerprint = JSON.stringify(resources);
		if (fingerprint === this.contextResourcesFingerprint) return false;
		this.applyContextResources(resources);
		this.contextResourcesFingerprint = fingerprint;
		return true;
	}

	private enabledPaths(resources: ResolvedResourcePath[]): string[] {
		return this.metadata.enabled(resources).map((resource) => resource.path);
	}

	private async resolveSkillPath(resource: ResolvedResourcePath, signal?: AbortSignal): Promise<string> {
		if (resource.metadata.source !== "auto" && resource.metadata.origin !== "package") return resource.path;
		try {
			if ((await this.options.resourceAccess.files.stat(resource.path, { signal }))?.kind !== "directory") {
				return resource.path;
			}
		} catch {
			signal?.throwIfAborted();
			return resource.path;
		}
		const skillFile = this.options.resourceAccess.paths.join(resource.path, "SKILL.md");
		if ((await this.options.resourceAccess.files.stat(skillFile, { signal }))?.kind === "file") {
			this.metadata.apply([{ path: skillFile, metadata: resource.metadata }], []);
			return skillFile;
		}
		return resource.path;
	}

	private async updateSkills(
		resourcePaths: string[],
		extensionPaths: Array<{ path: string; metadata: ResourcePathMetadata }> = [],
		signal?: AbortSignal,
	): Promise<void> {
		const result = await loadSkillResources(
			{
				resourceAccess: this.options.resourceAccess,
				cwd: this.options.cwd,
				scope: this.options.scope,
				agentDir: this.options.agentDir,
				skillPaths: this.merge(this.defaultSkillPaths(), resourcePaths),
				includeDefaults: false,
				includeAgentSkills: this.includeAgentSkills(),
				isSkillEnabled: this.createSkillOverrideFilter(),
				signal,
			},
			this.options.skillLocations,
			this.options.skillsOverride,
		);
		this.skills = result.skills.map((skill) => Object.freeze({ ...skill }));
		this.skillDiagnostics = result.diagnostics;
		this.metadata.apply(
			extensionPaths,
			this.skills.map((skill) => skill.filePath),
		);
		for (const skill of this.skills) this.metadata.addDefault(skill.filePath);
	}

	private createSkillOverrideFilter(): ((skill: Skill) => boolean) | undefined {
		const { settings, agentDir } = this.options;
		if (!settings) return undefined;
		const globalOverrides = settings.getGlobalSettings().skills ?? [];
		const projectOverrides = this.projectCwd === undefined ? [] : (settings.getProjectSettings().skills ?? []);
		const pathPort = this.options.resourceAccess.paths;
		const projectBaseDir = pathPort.resolve(this.options.cwd, CONFIG_DIR_NAME);
		return (skill) => {
			if (skill.source === "project" || skill.source === "agents-project") {
				return isResourceEnabledByOverrides(pathPort, skill.filePath, projectOverrides, projectBaseDir);
			}
			if (skill.source === "user") {
				return isResourceEnabledByOverrides(pathPort, skill.filePath, globalOverrides, agentDir);
			}
			return true;
		};
	}

	private async updatePrompts(
		paths: string[],
		extensionPaths: Array<{ path: string; metadata: ResourcePathMetadata }> = [],
		signal?: AbortSignal,
	): Promise<void> {
		const result = await loadPromptResources({
			resourceAccess: this.options.resourceAccess,
			cwd: this.options.cwd,
			agentDir: this.options.agentDir,
			paths,
			disabled: this.options.noPromptTemplates ?? false,
			signal,
			override: this.options.promptsOverride,
		});
		this.prompts = result.prompts.map((prompt) => Object.freeze({ ...prompt }));
		this.promptDiagnostics = [...result.diagnostics];
		this.metadata.apply(
			extensionPaths,
			this.prompts.map((prompt) => prompt.filePath),
		);
		for (const prompt of this.prompts) this.metadata.addDefault(prompt.filePath);
	}

	private async updateThemes(
		paths: string[],
		extensionPaths: Array<{ path: string; metadata: ResourcePathMetadata }> = [],
		signal?: AbortSignal,
	): Promise<void> {
		let result =
			this.options.noThemes && paths.length === 0
				? { themes: [], diagnostics: [] }
				: await loadThemeResources({
						resourceAccess: this.options.resourceAccess,
						paths,
						cwd: this.options.cwd,
						parse: this.options.themeParser,
						signal,
					});
		result = this.options.themesOverride ? this.options.themesOverride(result) : result;
		this.themes = result.themes;
		this.themeDiagnostics = result.diagnostics;
		const sourcePaths = this.themes.flatMap((theme) => (theme.sourcePath ? [theme.sourcePath] : []));
		this.metadata.apply(extensionPaths, sourcePaths);
		for (const path of sourcePaths) this.metadata.addDefault(path);
	}

	private async updateContextResources(signal?: AbortSignal): Promise<void> {
		const resources = await this.readContextResources(signal);
		this.applyContextResources(resources);
		this.contextResourcesFingerprint = JSON.stringify(resources);
	}

	private async readContextResources(signal?: AbortSignal): Promise<ContextResourcesSnapshot> {
		const access = this.options.resourceAccess;
		const agentsFiles = await loadProjectContextFiles(access, this.projectCwd, this.options.agentDir, signal);
		const systemPrompt = await resolvePromptInput(
			access,
			this.options.systemPrompt ??
				(await discoverPromptFile(access, this.projectCwd, this.options.agentDir, "SYSTEM.md", signal)),
			"system prompt",
			signal,
		);
		const append = await resolvePromptInput(
			access,
			this.options.appendSystemPrompt ??
				(await discoverPromptFile(access, this.projectCwd, this.options.agentDir, "APPEND_SYSTEM.md", signal)),
			"append system prompt",
			signal,
		);
		return { agentsFiles, systemPrompt, appendSystemPrompt: append ? [append] : [] };
	}

	private applyContextResources(resources: ContextResourcesSnapshot): void {
		const agentsFiles = { agentsFiles: resources.agentsFiles };
		this.agentsFiles = (this.options.agentsFilesOverride?.(agentsFiles) ?? agentsFiles).agentsFiles;
		this.systemPrompt = this.options.systemPromptOverride
			? this.options.systemPromptOverride(resources.systemPrompt)
			: resources.systemPrompt;
		const appendPrompts = resources.appendSystemPrompt;
		this.appendSystemPrompt = this.options.appendSystemPromptOverride?.(appendPrompts) ?? appendPrompts;
	}

	private normalizeExtensionPaths(
		entries: Array<{ path: string; metadata: ResourcePathMetadata }>,
	): Array<{ path: string; metadata: ResourcePathMetadata }> {
		return entries.map((entry) => ({
			path: resolveResourcePath(this.options.resourceAccess.paths, this.options.cwd, entry.path),
			metadata: entry.metadata,
		}));
	}

	private merge(primary: string[], additional: string[]): string[] {
		return mergeResourcePaths(this.options.resourceAccess.paths, this.options.cwd, primary, additional);
	}

	private computeFingerprint(signal?: AbortSignal): Promise<string> {
		return computeSkillsFingerprint(
			this.options.resourceAccess,
			this.merge(this.defaultSkillPaths(), this.lastSkillPaths),
			{
				projectCwd: this.projectCwd,
				includeAgentSkills: this.includeAgentSkills(),
				manifestPath: this.options.skillLocations.manifestPath,
				signal,
			},
		);
	}

	private defaultSkillPaths(): string[] {
		if (this.options.noSkills) return [];
		const { paths } = this.options.resourceAccess;
		const userSkills = paths.join(this.options.agentDir, "skills");
		return this.projectCwd === undefined
			? [userSkills]
			: [paths.resolve(this.projectCwd, CONFIG_DIR_NAME, "skills"), userSkills];
	}

	private includeAgentSkills(): boolean {
		return !this.options.noSkills && (this.options.includeAgentSkills ?? true);
	}

	private enqueueSkillOperation<T>(operation: () => Promise<T>): Promise<T> {
		const result = this.skillOperation.then(operation, operation);
		this.skillOperation = result.then(
			() => undefined,
			() => undefined,
		);
		return result;
	}

	private enqueuePromptOperation<T>(operation: () => Promise<T>): Promise<T> {
		const result = this.promptOperation.then(operation, operation);
		this.promptOperation = result.then(
			() => undefined,
			() => undefined,
		);
		return result;
	}

	private enqueueThemeOperation<T>(operation: () => Promise<T>): Promise<T> {
		const result = this.themeOperation.then(operation, operation);
		this.themeOperation = result.then(
			() => undefined,
			() => undefined,
		);
		return result;
	}
}

interface ContextResourcesSnapshot {
	readonly agentsFiles: Array<{ path: string; content: string }>;
	readonly systemPrompt: string | undefined;
	readonly appendSystemPrompt: string[];
}
