import { capturePromptSkills } from "../model-context/prompt-snapshot.js";
import type { CodingAgentPromptResourceResolver } from "../runtime-contracts/prompt-runtime.js";
import type { SessionResourceRuntime } from "./contracts/resource-runtime.js";
import { expandPromptResourceReference, type PromptResourceExpansionDependencies } from "./prompt-resources/index.js";

export interface CodingAgentPromptResourceResolverOptions {
	readonly resourceLoader: Pick<SessionResourceRuntime, "getSkills" | "refreshSkillsIfChanged">;
	readonly emitError?: PromptResourceExpansionDependencies["emitError"];
}

/**
 * 将会话自己的 ResourceLoader 接到 Runtime Prompt 边界。
 *
 * 每次解析前刷新资源指纹，因此新增、修改或删除 Skill 只影响后续 Prompt，
 * 已进入执行中的 Turn 仍使用其已经准备好的输入。
 */
export function createCodingAgentPromptResourceResolver(
	options: CodingAgentPromptResourceResolverOptions,
): CodingAgentPromptResourceResolver {
	const resolver: CodingAgentPromptResourceResolver = async (text, promptRef, context) => {
		await options.resourceLoader.refreshSkillsIfChanged(context.signal);
		return expandPromptResourceReference(text, promptRef, {
			resourceLoader: options.resourceLoader,
			emitError: options.emitError,
		});
	};
	resolver.readUserOnlySkillNames = async (context) => {
		await options.resourceLoader.refreshSkillsIfChanged(context.signal);
		const { skills } = options.resourceLoader.getSkills();
		return skills.filter((skill) => skill.disableModelInvocation).map(({ name }) => name);
	};
	resolver.bindForTurn = async (context) => {
		const skills = await capturePromptSkills(options.resourceLoader, context.signal);
		return createCodingAgentPromptResourceResolver({
			...options,
			resourceLoader: {
				getSkills: () => ({ skills: [...skills], diagnostics: [] }),
				refreshSkillsIfChanged: async () => false,
			},
		});
	};
	return resolver;
}
