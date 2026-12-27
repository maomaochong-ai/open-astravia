import type { EcosystemHookContributionSource } from "@astravia/ecosystem-adapter";
import type { PromptRequest, PromptResourceRef } from "@astravia/runtime-core";
import type {
	ModelCallFrameCompositionContext,
	RuntimeInputRequestPreparationContext,
	RuntimeInputRequestPreparationResult,
	RuntimeSnapshotAcquireContext,
} from "@astravia/runtime-core/kernel";
import type { CodingAgentLegacyImageSettingsSource } from "../model-context/image-settings-source.js";
import type { BuildSystemPromptOptions, PersonalizationSettingsSource } from "../model-context/index.js";
import type { SessionResourceRuntime } from "../resources/index.js";

export interface CodingAgentPromptResourceExpansion {
	readonly text: string;
	readonly promptRef?: PromptResourceRef;
	readonly skillInjection?: string;
	readonly promptResourceHookContribution?: EcosystemHookContributionSource;
	/**
	 * 一次 prompt 挂多个技能时的 hook 贡献（按请求顺序）。与
	 * `promptResourceHookContribution` 取并集，单技能路径不会两者同时出现。
	 */
	readonly promptResourceHookContributions?: readonly EcosystemHookContributionSource[];
	/** @deprecated Use promptResourceHookContribution. */
	readonly skillHookContribution?: EcosystemHookContributionSource;
}

export type CodingAgentPromptResourceResolver = {
	(
		text: string,
		promptRef: PromptResourceRef,
		context: RuntimeInputRequestPreparationContext,
	): Promise<CodingAgentPromptResourceExpansion> | CodingAgentPromptResourceExpansion;
	/**
	 * Names of the skills only the user may invoke. The model neither sees nor can load them, so an
	 * inline `@skill:name` the user wrote is expanded with the prompt instead of left to `invoke_skill`.
	 */
	readUserOnlySkillNames?(context: RuntimeInputRequestPreparationContext): Promise<readonly string[]>;
	bindForTurn?(
		context: RuntimeSnapshotAcquireContext,
	): Promise<CodingAgentPromptResourceResolver> | CodingAgentPromptResourceResolver;
};

/** Prompt metadata: a model wrote this text (a worker's brief), so it cannot invoke user-only skills. */
export const CODING_AGENT_MODEL_AUTHORED_PROMPT_METADATA_KEY = "modelAuthored";

/** Coding Agent Prompt policy that turns one admitted request into Kernel input. */
export interface CodingAgentPromptRequestRuntime {
	bindForTurn?(
		context: RuntimeSnapshotAcquireContext,
	): Promise<CodingAgentPromptRequestRuntime> | CodingAgentPromptRequestRuntime;
	releaseTurnBinding?(): Promise<void> | void;
	prepare(
		request: PromptRequest,
		context: RuntimeInputRequestPreparationContext,
	): Promise<RuntimeInputRequestPreparationResult>;
}

export type CodingAgentPromptResourceSource = Pick<
	SessionResourceRuntime,
	| "getAgentsFiles"
	| "getAppendSystemPrompt"
	| "getSkills"
	| "getSystemPrompt"
	| "refreshContextResourcesIfChanged"
	| "refreshSkillsIfChanged"
	| "setRuntimeSkillPaths"
>;

export interface CodingAgentPromptSettingsSource
	extends PersonalizationSettingsSource,
		CodingAgentLegacyImageSettingsSource {
	reloadPersonalizationSettings(): void;
}

export interface CodingAgentModelCallPromptContext extends ModelCallFrameCompositionContext {
	readonly activeToolNames: readonly string[];
}

export type CodingAgentSystemPromptOptionsResolver = (
	context: CodingAgentModelCallPromptContext,
) => Promise<Omit<BuildSystemPromptOptions, "selectedTools">> | Omit<BuildSystemPromptOptions, "selectedTools">;
