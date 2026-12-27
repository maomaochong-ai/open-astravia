import type { ImageContent, UserMessage } from "@astravia/ai";
import type { EcosystemHookContributionSource, EcosystemHookRuntime } from "@astravia/ecosystem-adapter/hooks";
import type { PromptAttachmentRef, PromptRequest, PromptResourceRef } from "@astravia/runtime-core";
import type {
	RuntimeInputRequestPreparationContext,
	RuntimeInputRequestPreparationResult,
	RuntimeSnapshotAcquireContext,
	SessionContextRecord,
	SessionInput,
} from "@astravia/runtime-core/kernel";
import type { InputEventResult, InputSource } from "../extensions/index.js";
import {
	type AgentPluginPromptContext,
	buildPluginPromptContextMessage,
	parsePluginPromptContexts,
} from "../plugins/runtime/plugin-prompt-context.js";
import { parseInlineSkillReferences } from "../resources/prompt-resources/inline-skill-references.js";
import { CODING_AGENT_EXTENSION_INPUT_SOURCE_METADATA_KEY } from "../runtime-contracts/extension-runtime.js";
import type {
	CodingAgentPromptRequestRuntime,
	CodingAgentPromptResourceExpansion,
	CodingAgentPromptResourceResolver,
} from "../runtime-contracts/index.js";
import { CODING_AGENT_MODEL_AUTHORED_PROMPT_METADATA_KEY } from "../runtime-contracts/prompt-runtime.js";
import {
	PROMPT_ATTACHMENT_CONTEXT_TYPE,
	PROMPT_ATTACHMENT_REFERENCE_TYPE,
	PROMPT_RESOURCE_REFERENCE_TYPE,
} from "./message-types.js";

export type {
	CodingAgentPromptResourceExpansion,
	CodingAgentPromptResourceResolver,
} from "../runtime-contracts/index.js";

export interface DefaultCodingAgentPromptRequestRuntimeOptions {
	readonly now?: () => number;
	readonly resolvePromptResource?: CodingAgentPromptResourceResolver;
	readonly hookRuntime?: EcosystemHookRuntime;
	readonly extensionEvents?: CodingAgentPromptInputInterceptor;
	readonly inputSource?: Exclude<InputSource, "extension">;
	readonly onPrepared?: () => Promise<void> | void;
}

/** Coding Agent 的 Prompt 输入拦截、资源展开与上下文投影策略。 */
export class DefaultCodingAgentPromptRequestRuntime implements CodingAgentPromptRequestRuntime {
	private readonly now: () => number;
	private readonly resolvePromptResource: CodingAgentPromptResourceResolver | undefined;
	private readonly hookRuntime: EcosystemHookRuntime | undefined;
	private readonly extensionEvents: CodingAgentPromptInputInterceptor | undefined;
	private readonly inputSource: Exclude<InputSource, "extension">;
	private readonly onPrepared: (() => Promise<void> | void) | undefined;

	constructor(options: DefaultCodingAgentPromptRequestRuntimeOptions = {}) {
		this.now = options.now ?? Date.now;
		this.resolvePromptResource = options.resolvePromptResource;
		this.hookRuntime = options.hookRuntime;
		this.extensionEvents = options.extensionEvents;
		this.inputSource = options.inputSource ?? "rpc";
		this.onPrepared = options.onPrepared;
	}

	async bindForTurn(context: RuntimeSnapshotAcquireContext): Promise<CodingAgentPromptRequestRuntime> {
		const resolvePromptResource =
			(await this.resolvePromptResource?.bindForTurn?.(context)) ?? this.resolvePromptResource;
		return new DefaultCodingAgentPromptRequestRuntime({
			now: this.now,
			resolvePromptResource,
			hookRuntime: this.hookRuntime,
			extensionEvents: this.extensionEvents?.bindForTurn?.(context) ?? this.extensionEvents,
			inputSource: this.inputSource,
			onPrepared: this.onPrepared,
		});
	}

	releaseTurnBinding(): Promise<void> | void {
		return this.extensionEvents?.releaseTurnBinding?.();
	}

	async prepare(
		request: PromptRequest,
		context: RuntimeInputRequestPreparationContext,
	): Promise<RuntimeInputRequestPreparationResult> {
		const intercepted = await this.intercept(request);
		if (intercepted.action === "handled") return intercepted;
		const input = await this.preparePrompt(intercepted.request, context);
		await this.onPrepared?.();
		return { action: "continue", input };
	}

	private async intercept(
		request: PromptRequest,
	): Promise<{ readonly action: "continue"; readonly request: PromptRequest } | { readonly action: "handled" }> {
		const intercepted = await this.extensionEvents?.interceptInput(
			request.text,
			request.images,
			request.metadata?.[CODING_AGENT_EXTENSION_INPUT_SOURCE_METADATA_KEY] === "extension"
				? "extension"
				: this.inputSource,
		);
		if (intercepted?.action === "handled") return { action: "handled" };
		return {
			action: "continue",
			request:
				intercepted?.action === "transform"
					? { ...request, text: intercepted.text, images: intercepted.images }
					: request,
		};
	}

	private async preparePrompt(
		request: PromptRequest,
		context: RuntimeInputRequestPreparationContext,
	): Promise<SessionInput> {
		const expansion = await this.expandPrompt(request, context);
		const inlineSkills = await this.expandUserOnlySkills(request, context);
		const hookContexts = await this.runPromptHooks(
			expansion.text,
			[expansion, ...inlineSkills].flatMap(promptResourceHookContributions),
			context.turnId,
			context.signal,
		);
		const timestamp = this.now();
		const pluginPromptContexts = parsePluginPromptContexts(request.metadata?.pluginPromptContexts);
		const content: Array<{ readonly type: "text"; readonly text: string } | ImageContent> = [
			{ type: "text", text: expansion.text },
			...(request.images ?? []),
		];
		const message: UserMessage = {
			role: "user",
			content,
			timestamp,
		};
		// 排队消费与空闲直发共用同一形态：上下文一律以 contextRecords 投递
		// （排队路径经 appendQueuedContext 落盘 context.appended），user 消息
		// 保持与队列条目 displayText 一致的纯文本（遗留优化）。
		const contextRecords = [
			...(request.context ?? []),
			...hookContexts.map((content) => hiddenContext("ecosystem_hook_context", content)),
			...this.buildContext(request, expansion, pluginPromptContexts),
			// No promptRef: the reference is already in the text, and history would show it twice.
			...inlineSkills.flatMap(({ skillInjection }) =>
				skillInjection ? [hiddenContext("skill_expansion", skillInjection)] : [],
			),
		];
		return {
			message,
			...(request.messageId ? { messageId: request.messageId } : {}),
			...(contextRecords.length > 0 ? { context: contextRecords } : {}),
		};
	}

	private async runPromptHooks(
		prompt: string,
		contributions: readonly EcosystemHookContributionSource[],
		turnId: string,
		signal: AbortSignal,
	): Promise<readonly string[]> {
		if (!this.hookRuntime) return [];
		const sessionStart = await this.hookRuntime.runPendingSessionStart(signal);
		if (sessionStart?.shouldStop || sessionStart?.shouldBlock) {
			throw new Error(
				sessionStart.stopReason ?? sessionStart.blockReason ?? "Session start blocked by ecosystem hook",
			);
		}
		const promptSubmit = await this.hookRuntime.runUserPromptSubmit(prompt, signal, contributions, turnId);
		if (promptSubmit.shouldStop || promptSubmit.shouldBlock) {
			throw new Error(promptSubmit.stopReason ?? promptSubmit.blockReason ?? "Prompt blocked by ecosystem hook");
		}
		return [...(sessionStart?.additionalContexts ?? []), ...promptSubmit.additionalContexts];
	}

	private async expandPrompt(
		request: PromptRequest,
		context: RuntimeInputRequestPreparationContext,
	): Promise<CodingAgentPromptResourceExpansion> {
		const refs = resolvePromptResourceRefs(request);
		if (refs.length === 0) return { text: request.text };
		if (/^\/skill:/.test(request.text)) {
			throw new Error("Prompt must not contain a Skill command when promptRef is provided");
		}
		if (refs.length === 1) {
			const promptRef = refs[0] as PromptResourceRef;
			return this.resolvePromptResource
				? this.resolvePromptResource(request.text, promptRef, context)
				: { text: request.text, promptRef };
		}
		const expansions: CodingAgentPromptResourceExpansion[] = [];
		for (const promptRef of refs) {
			expansions.push(
				this.resolvePromptResource
					? await this.resolvePromptResource(request.text, promptRef, context)
					: { text: request.text, promptRef },
			);
		}
		return mergePromptResourceExpansions(request.text, expansions);
	}

	/**
	 * Loads the user-only skills (swarm skills among them) the user referenced inline. Text a model or an
	 * extension wrote does not count: neither may invoke such a skill.
	 */
	private async expandUserOnlySkills(
		request: PromptRequest,
		context: RuntimeInputRequestPreparationContext,
	): Promise<readonly CodingAgentPromptResourceExpansion[]> {
		const resolve = this.resolvePromptResource;
		if (
			!resolve?.readUserOnlySkillNames ||
			request.metadata?.[CODING_AGENT_MODEL_AUTHORED_PROMPT_METADATA_KEY] === true ||
			request.metadata?.[CODING_AGENT_EXTENSION_INPUT_SOURCE_METADATA_KEY] === "extension"
		) {
			return [];
		}
		const structured = new Set(
			(request.promptRef ? [request.promptRef.name.trim()] : []).concat(
				(request.promptRefs ?? []).map((ref) => ref.name.trim()),
			),
		);
		const referenced = parseInlineSkillReferences(request.text).filter((name) => !structured.has(name));
		if (referenced.length === 0) return [];
		const userOnly = new Set(await resolve.readUserOnlySkillNames(context));
		return Promise.all(
			referenced
				.filter((name) => userOnly.has(name))
				.map((name) => resolve(request.text, { kind: "skill", name }, context)),
		);
	}

	private buildContext(
		request: PromptRequest,
		expansion: CodingAgentPromptResourceExpansion,
		pluginPromptContexts: readonly AgentPluginPromptContext[],
	): readonly SessionContextRecord[] {
		const records: SessionContextRecord[] = [];
		const pluginInstructions = Array.isArray(request.metadata?.pluginInstructions)
			? request.metadata.pluginInstructions.filter(isNonEmptyString)
			: [];
		for (const instruction of pluginInstructions) {
			records.push(hiddenContext("plugin_prompt_instruction", instruction.trim()));
		}
		if (pluginPromptContexts.length > 0) {
			records.push(
				hiddenContext("plugin_prompt_context", buildPluginPromptContextMessage(pluginPromptContexts), {
					contexts: pluginPromptContexts,
				}),
			);
		}

		if (request.metadata?.knowledgeMode === true) {
			records.push(hiddenContext("knowledge_mode_instruction", KNOWLEDGE_MODE_INSTRUCTION));
		}

		const settingsAssistInstruction =
			typeof request.metadata?.settingsAssistInstruction === "string"
				? request.metadata.settingsAssistInstruction.trim()
				: "";
		if (settingsAssistInstruction) {
			const tabId =
				typeof request.metadata?.settingsAssistTabId === "string"
					? request.metadata.settingsAssistTabId.trim()
					: "";
			records.push(
				hiddenContext("settings_assist_instruction", settingsAssistInstruction, tabId ? { tabId } : undefined),
			);
		}

		if (request.attachments !== undefined) {
			const hasAttachments = request.attachments.length > 0;
			records.push({
				...hiddenContext(
					hasAttachments ? PROMPT_ATTACHMENT_CONTEXT_TYPE : PROMPT_ATTACHMENT_REFERENCE_TYPE,
					hasAttachments ? buildPromptAttachmentContext(request.attachments) : "",
					{ attachments: request.attachments },
				),
				modelVisible: hasAttachments,
			});
		}

		const promptRef = expansion.promptRef ?? request.promptRef;
		if (promptRef && !expansion.skillInjection) {
			records.push({
				...hiddenContext(PROMPT_RESOURCE_REFERENCE_TYPE, "", { promptRef }),
				modelVisible: false,
			});
		}
		if (expansion.skillInjection) {
			records.push(
				hiddenContext("skill_expansion", expansion.skillInjection, promptRef ? { promptRef } : undefined),
			);
		}
		return records;
	}
}

interface CodingAgentPromptInputInterceptor {
	bindForTurn?(context: RuntimeSnapshotAcquireContext): CodingAgentPromptInputInterceptor;
	releaseTurnBinding?(): Promise<void> | void;
	interceptInput(text: string, images: ImageContent[] | undefined, source: InputSource): Promise<InputEventResult>;
}

function hiddenContext(type: string, content: string, metadata?: unknown): SessionContextRecord {
	return {
		type,
		content,
		modelVisible: true,
		display: false,
		...(metadata === undefined ? {} : { metadata }),
	};
}

function buildPromptAttachmentContext(attachments: readonly PromptAttachmentRef[]): string {
	const serialized = JSON.stringify(attachments).replaceAll("<", "\\u003c").replaceAll(">", "\\u003e");
	return [
		"<prompt_attachments>",
		serialized,
		"</prompt_attachments>",
		"These are absolute filesystem references attached by the user. Use the available tools to read them only when needed.",
	].join("\n");
}

function isNonEmptyString(value: unknown): value is string {
	return typeof value === "string" && value.trim().length > 0;
}

const KNOWLEDGE_MODE_INSTRUCTION =
	"用户已开启「知识检索」：本轮请优先查询本地知识库来回答。" +
	"先用 kb_list_available_tags 看有哪些标签，再用 kb_filter_by_tags 按相关标签筛页（all/any/none 交并补），" +
	"或读 indexes/ 下的导航地图定位，再用 read 打开命中的 wiki 页（用工具返回的绝对路径）、" +
	"顺正文里的 [[page-id]] 链接深入；必要时用 grep 全文检索。" +
	"标签只是捷径：若 kb_filter_by_tags 没命中、或命中的页其实答不上问题，不要就此打住——" +
	"换用别的标签重试、改走 indexes/ 地图、grep 全文、浏览 wiki/ 树并顺 [[page-id]] 链接深挖，" +
	"多条线索交叉印证后再下结论。" +
	"基于知识库内容作答并说明依据；只有在这些途径都查空后，才如实告知知识库无相关内容并退回常规回答。";

/**
 * 一次请求里要展开的资源：`promptRef` 优先（旧语义），否则按 `promptRefs` 顺序。
 * 名字统一 trim，空名字直接报错——它一定是调用方拼错了，静默跳过只会静默丢技能。
 */
function resolvePromptResourceRefs(request: PromptRequest): readonly PromptResourceRef[] {
	const raw = request.promptRef ? [request.promptRef] : (request.promptRefs ?? []);
	const refs: PromptResourceRef[] = [];
	for (const ref of raw) {
		const name = ref.name.trim();
		if (!name) throw new Error("Prompt resource name must not be empty");
		refs.push({ ...ref, name });
	}
	return refs;
}

/** 把展开结果里的 hook 贡献归一成一个数组，供 runUserPromptSubmit 一并投递。 */
function promptResourceHookContributions(
	expansion: CodingAgentPromptResourceExpansion,
): readonly EcosystemHookContributionSource[] {
	if (expansion.promptResourceHookContributions?.length) return expansion.promptResourceHookContributions;
	const single = expansion.promptResourceHookContribution ?? expansion.skillHookContribution;
	return single ? [single] : [];
}

/**
 * 多资源展开合并：文本取第一个（多个展开对同一段文本改写有歧义），
 * 技能正文按请求顺序拼接，hook 贡献聚合成数组，`promptRef` 取首个有值的
 * （history 投影与 metadata 仍按单资源读写，不扩大契约）。
 */
function mergePromptResourceExpansions(
	text: string,
	expansions: readonly CodingAgentPromptResourceExpansion[],
): CodingAgentPromptResourceExpansion {
	const injections = expansions
		.map((expansion) => expansion.skillInjection)
		.filter((injection): injection is string => typeof injection === "string" && injection.length > 0);
	const contributions = expansions.flatMap((expansion) => [...promptResourceHookContributions(expansion)]);
	const promptRef = expansions.find((expansion) => expansion.promptRef)?.promptRef;
	return {
		text: expansions[0]?.text ?? text,
		...(promptRef ? { promptRef } : {}),
		...(injections.length > 0 ? { skillInjection: injections.join("\n\n") } : {}),
		...(contributions.length > 0 ? { promptResourceHookContributions: contributions } : {}),
	};
}
