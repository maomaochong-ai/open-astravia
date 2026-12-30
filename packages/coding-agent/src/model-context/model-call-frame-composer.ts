import type { ContextCompositionSectionInput } from "@astravia/runtime-core";
import type {
	InstructionBlock,
	ModelCallFrame,
	ModelCallFrameComposer,
	ModelCallFrameCompositionContext,
	RuntimeSnapshotAcquireContext,
	RuntimeToolDefinition,
} from "@astravia/runtime-core/kernel";
import type { RuntimeToolProjectionPipeline } from "@astravia/runtime-tools";
import { filterAgentTools } from "../agent-configuration/resource-selection.js";
import {
	CODEMODE_TOOL_NAME,
	type CodemodeLevel,
	type CodemodeSandboxAssets,
	createCodemodeTool,
} from "../features/codemode/index.js";
import { createUnlistedToolStub } from "../features/tool-disclosure/activation-ledger.js";
import type {
	CodingAgentPluginMcpToolComposer,
	CodingAgentSystemPromptOptionsResolver,
	CodingAgentToolActivation,
} from "../runtime-contracts/index.js";

const TOOL_SEARCH_TOOL_NAME = "tool_search";

import {
	renderDeferredToolIndex,
	resolveToolDisclosure,
	TOOL_INDEX_INSTRUCTION_ID,
} from "../tool-policy/tool-disclosure.js";

import { createCodingAgentToolProjectionPipeline } from "../tool-policy/tool-projection-policy.js";
import type {
	AgentPluginRuntimeConfig,
	AgentPluginTurnHandlerLease,
	AgentPluginTurnHandlerLeaseProvider,
} from "./plugin-runtime.js";
import { compileSystemPromptDraft, type SystemPromptDiagnostics, type SystemPromptDraft } from "./prompt-document.js";
import { type BuildSystemPromptOptions, buildSystemPromptDraft } from "./system-prompt-policy.js";

export type CodingAgentSystemPromptOptions = Omit<BuildSystemPromptOptions, "selectedTools">;

export type {
	CodingAgentModelCallPromptContext,
	CodingAgentSystemPromptOptionsResolver,
} from "../runtime-contracts/index.js";

export interface CodingAgentModelCallFrameComposerOptions {
	readonly promptCacheKey?: string;
	readonly resolveSystemPromptOptions: CodingAgentSystemPromptOptionsResolver;
	readonly bindSystemPromptOptions?: (
		context: RuntimeSnapshotAcquireContext,
	) => Promise<CodingAgentSystemPromptOptionsResolver> | CodingAgentSystemPromptOptionsResolver;
	readonly readMcpPromptState?: () => CodingAgentMcpPromptState;
	readonly readAvailableTools?: () => ReadonlyMap<string, RuntimeToolDefinition>;
	readonly allowsTool?: (name: string) => boolean;
	readonly bindToolSelection?: () => (name: string) => boolean;
	readonly readActiveToolNamesOverride?: () => readonly string[] | undefined;
	/**
	 * 按需加载（ADR-0208）：为 true 时把非核心工具从本次请求的 tool 表里移出，改为索引里一行。
	 * 缺省 false —— 第三段接上设置开关之前，行为与今天完全一致。
	 */
	readonly deferNonCoreTools?: () => boolean;
	/** 本会话已加载的工具名；未提供时一律按「都没加载」。 */
	readonly readLoadedToolNames?: () => readonly string[];
	/** 把延后工具标记为已加载（模型在加载前直接叫出它时由替身调用）。 */
	readonly activateDeferredTool?: (toolName: string) => void;
	/** Experimental: how the `codemode` tool is offered. Read on every model call; absent means `off`. */
	readonly readCodemodeLevel?: () => CodemodeLevel;
	readonly codemodeSandboxAssets?: CodemodeSandboxAssets;
	readonly pluginMcpRuntime?: CodingAgentPluginMcpToolComposer;
	readonly readAgentMode?: () => string | undefined;
	readonly isMcpToolVisible?: (toolName: string) => boolean;
	readonly bindMcpToolVisibility?: () => (toolName: string) => boolean;
	readonly pluginRunOrchestrator?: CodingAgentModelCallPluginRunPort;
	readonly pluginToolRuntime?: CodingAgentModelCallPluginToolPort;
	readonly readAgentPlugins?: () => AgentPluginRuntimeConfig | undefined;
	readonly pluginHandlerLeaseProvider?: AgentPluginTurnHandlerLeaseProvider;
	/** 系统提示词额外公布、但不加入可执行 Tool Frame 的既有宿主工具名称。 */
	readonly systemPromptAdvertisedToolNames?: readonly string[];
	/** Product-owned projection of the final Tool surface; captured once per Turn. */
	readonly toolProjectionPipeline?: RuntimeToolProjectionPipeline;
	readonly wrapTools?: CodingAgentModelCallToolWrapper;
	readonly bindToolWrapper?: (context: RuntimeSnapshotAcquireContext) => {
		readonly wrapTools: CodingAgentModelCallToolWrapper;
		release(): Promise<void> | void;
	};
	readonly extensionEvents?: CodingAgentModelCallExtensionEvents;
	readonly extensionToolRuntime?: CodingAgentModelCallExtensionToolPort;
	readonly resolveExtensionToolActivation?: (context: ModelCallFrameCompositionContext) => CodingAgentToolActivation;
	readonly bindExtensionToolActivation?: (
		context: RuntimeSnapshotAcquireContext,
	) => (context: ModelCallFrameCompositionContext) => CodingAgentToolActivation;
	readonly onPromptDiagnostics?: (diagnostics: SystemPromptDiagnostics) => void;
	readonly reportActiveToolNames?: (activeToolNames: readonly string[]) => Promise<void> | void;
	readonly releaseTurnBinding?: () => Promise<void> | void;
}

export interface CodingAgentMcpPromptState {
	readonly tools: readonly {
		readonly name: string;
		readonly description: string;
	}[];
	readonly deferred: boolean;
}

export interface CodingAgentModelCallToolSurface {
	readonly frame: ModelCallFrame;
	readonly availableTools: ReadonlyMap<string, RuntimeToolDefinition>;
}

export interface CodingAgentModelCallExtensionEvents {
	recordSystemPrompt(systemPrompt: string): void;
}

export interface CodingAgentModelCallExtensionToolPort {
	bindForTurn?(context: RuntimeSnapshotAcquireContext): CodingAgentModelCallExtensionToolPort;
	releaseTurnBinding?(): Promise<void> | void;
	compose(
		context: ModelCallFrameCompositionContext,
		baseAvailableTools: ReadonlyMap<string, RuntimeToolDefinition>,
		activation: CodingAgentToolActivation,
	): CodingAgentModelCallToolSurface;
	contributePrompt?(
		draft: SystemPromptDraft,
		input: { readonly sessionId: string; readonly activeToolNames: readonly string[] },
	): SystemPromptDraft;
}

export interface CodingAgentModelCallPluginToolPort {
	bindForTurn?(context: RuntimeSnapshotAcquireContext): CodingAgentModelCallPluginToolPort;
	compose(
		context: ModelCallFrameCompositionContext,
		baseAvailableTools: ReadonlyMap<string, RuntimeToolDefinition>,
	): CodingAgentModelCallToolSurface;
}

export interface CodingAgentModelCallPluginRunPort {
	bindForTurn?(context: RuntimeSnapshotAcquireContext): CodingAgentModelCallPluginRunPort;
	compose(input: {
		readonly context: ModelCallFrameCompositionContext;
		readonly availableTools: ReadonlyMap<string, RuntimeToolDefinition>;
		readonly createDraft: (activeToolNames: readonly string[]) => SystemPromptDraft;
	}): Promise<{
		readonly draft: SystemPromptDraft;
		readonly tools: ReadonlyMap<string, RuntimeToolDefinition>;
	}>;
}

export type CodingAgentModelCallToolWrapper = (
	tools: ReadonlyMap<string, RuntimeToolDefinition>,
	context: ModelCallFrameCompositionContext,
) => ReadonlyMap<string, RuntimeToolDefinition>;

/**
 * 在 Coding Agent 产品边界内把调用级资源编译成最终系统提示词。
 *
 * Runtime Core 只看到最终 InstructionBlock；Legacy 的 Prompt block、Plugin 静态操作、
 * Skill、Mode 与 Persona 等产品语义继续由既有结构化 Prompt 编译器解释。
 */
export class CodingAgentModelCallFrameComposer implements ModelCallFrameComposer {
	private readonly options: CodingAgentModelCallFrameComposerOptions;

	constructor(options: CodingAgentModelCallFrameComposerOptions) {
		this.options = {
			...options,
			toolProjectionPipeline: options.toolProjectionPipeline ?? createCodingAgentToolProjectionPipeline(),
		};
	}

	async bindForTurn(context: RuntimeSnapshotAcquireContext): Promise<ModelCallFrameComposer> {
		const allowsTool = this.options.bindToolSelection?.() ?? this.options.allowsTool;
		context.signal.throwIfAborted();
		let toolProjectionPipeline: RuntimeToolProjectionPipeline | undefined;
		let pluginMcpRuntime: CodingAgentPluginMcpToolComposer | undefined;
		let extensionToolRuntime: CodingAgentModelCallExtensionToolPort | undefined;
		let boundToolWrapper:
			| { readonly wrapTools: CodingAgentModelCallToolWrapper; release(): Promise<void> | void }
			| undefined;
		let pluginHandlerLease: AgentPluginTurnHandlerLease | undefined;
		try {
			toolProjectionPipeline = await this.options.toolProjectionPipeline?.bindForTurn(context);
			const agentPlugins = this.options.readAgentPlugins?.();
			const pluginHandlerLeaseResult = this.options.pluginHandlerLeaseProvider?.bindForTurn(agentPlugins, {
				sessionId: context.sessionId,
				turnId: context.operationId,
				signal: context.signal,
			});
			const availableTools = this.options.readAvailableTools
				? new Map(this.options.readAvailableTools())
				: undefined;
			const activeToolNamesOverride = this.options.readActiveToolNamesOverride?.();
			const mcpPromptState = this.options.readMcpPromptState?.();
			const agentMode = this.options.readAgentMode?.();
			// 冻结可见集的候选名必须并入 MCP 受管工具（含 Session Plugin MCP）：它们不在
			// readAvailableTools 里（compose 阶段才由 pluginMcpRuntime 并入 frame），只按
			// availableTools 过滤会把全部 plugin MCP 工具冻结成不可见。
			const boundMcpToolVisibility = this.options.bindMcpToolVisibility?.() ?? this.options.isMcpToolVisible;
			const mcpToolCandidates = availableTools
				? new Set([...availableTools.keys(), ...(mcpPromptState?.tools.map(({ name }) => name) ?? [])])
				: undefined;
			pluginMcpRuntime = this.options.pluginMcpRuntime?.bindForTurn?.(context) ?? this.options.pluginMcpRuntime;
			extensionToolRuntime =
				this.options.extensionToolRuntime?.bindForTurn?.(context) ?? this.options.extensionToolRuntime;
			boundToolWrapper = this.options.bindToolWrapper?.(context);
			const pluginRunOrchestrator =
				this.options.pluginRunOrchestrator?.bindForTurn?.(context) ?? this.options.pluginRunOrchestrator;
			const pluginToolRuntime =
				this.options.pluginToolRuntime?.bindForTurn?.(context) ?? this.options.pluginToolRuntime;
			const resolveExtensionToolActivation =
				this.options.bindExtensionToolActivation?.(context) ?? this.options.resolveExtensionToolActivation;
			const resolveSystemPromptOptions =
				(await this.options.bindSystemPromptOptions?.(context)) ?? this.options.resolveSystemPromptOptions;
			pluginHandlerLease = await pluginHandlerLeaseResult;
			context.signal.throwIfAborted();
			return new CodingAgentModelCallFrameComposer({
				...this.options,
				allowsTool,
				bindToolSelection: undefined,
				pluginRunOrchestrator,
				pluginToolRuntime,
				pluginMcpRuntime,
				extensionToolRuntime,
				resolveExtensionToolActivation,
				resolveSystemPromptOptions,
				readAvailableTools: availableTools ? () => availableTools : undefined,
				readActiveToolNamesOverride: () => activeToolNamesOverride,
				deferNonCoreTools: this.options.deferNonCoreTools,
				readLoadedToolNames: this.options.readLoadedToolNames,
				readMcpPromptState: mcpPromptState ? () => mcpPromptState : undefined,
				readAgentMode: () => agentMode,
				isMcpToolVisible: mcpToolCandidates
					? (toolName) => mcpToolCandidates.has(toolName) && (boundMcpToolVisibility?.(toolName) ?? true)
					: boundMcpToolVisibility,
				wrapTools: boundToolWrapper?.wrapTools ?? this.options.wrapTools,
				toolProjectionPipeline,
				releaseTurnBinding: () =>
					releaseTurnBindings(
						pluginMcpRuntime,
						pluginHandlerLease,
						extensionToolRuntime,
						boundToolWrapper,
						toolProjectionPipeline,
					),
			});
		} catch (error) {
			await Promise.allSettled([
				pluginMcpRuntime?.releaseTurnBinding?.(),
				pluginHandlerLease?.release(),
				extensionToolRuntime?.releaseTurnBinding?.(),
				boundToolWrapper?.release(),
				toolProjectionPipeline?.releaseTurnBinding(),
			]);
			throw error;
		}
	}

	releaseTurnBinding(): Promise<void> | void {
		return this.options.releaseTurnBinding?.();
	}

	async compose(context: ModelCallFrameCompositionContext): Promise<ModelCallFrame> {
		const prepared = await this.prepare(context);
		const pluginFrame = await this.options.pluginRunOrchestrator?.compose({
			context: prepared.effectiveContext,
			availableTools: prepared.availableTools,
			createDraft: prepared.createDraft,
		});
		const draft = prepared.override
			? prepared.createDraft(prepared.activeToolNames)
			: (pluginFrame?.draft ?? prepared.createDraft(prepared.activeToolNames));
		const selectedTools = filterAgentTools(
			prepared.override
				? new Map(
						prepared.activeToolNames.flatMap((toolName) =>
							prepared.availableTools.get(toolName) ? [[toolName, prepared.availableTools.get(toolName)!]] : [],
						),
					)
				: (pluginFrame?.tools ?? prepared.effectiveContext.frame.tools),
			this.options.allowsTool,
		);
		const compiledPrompt = compileSystemPromptDraft(draft);
		this.options.onPromptDiagnostics?.(compiledPrompt.diagnostics);
		const systemPrompt = compiledPrompt.content;
		this.options.extensionEvents?.recordSystemPrompt(systemPrompt);
		const orderedTools = orderModelTools(selectedTools);
		const projectedTools =
			this.options.toolProjectionPipeline?.projectTools(orderedTools, prepared.effectiveContext) ?? orderedTools;
		const tools = this.options.wrapTools?.(projectedTools, prepared.effectiveContext) ?? projectedTools;
		const codemodeLevel = this.offeredCodemodeLevel(prepared.activation, prepared.override);
		let toolsWithCodemode = tools;
		if (codemodeLevel !== "off") {
			const callable = new Map([...tools].filter(([, tool]) => tool.presentsUi !== true));
			callable.delete(CODEMODE_TOOL_NAME);
			callable.delete(TOOL_SEARCH_TOOL_NAME);
			const codemode = createCodemodeTool({
				level: codemodeLevel,
				callable,
				assets: this.options.codemodeSandboxAssets,
			});
			const withCodemode = new Map([...tools, [CODEMODE_TOOL_NAME, codemode]]);
			// only 档：模型只看到 codemode 一个直接工具，其余工具全部在脚本里调用。
			toolsWithCodemode = orderModelTools(
				codemodeLevel === "only" ? new Map([[CODEMODE_TOOL_NAME, codemode]]) : withCodemode,
			);
		}
		// 按需加载：默认关闭，开启后非核心工具只留索引；加载后的工具仍不下发，
		// 避免 `tools` 字段变化打断 prompt 前缀缓存。
		const disclosed = this.options.deferNonCoreTools?.()
			? resolveToolDisclosure({
					tools: toolsWithCodemode,
					activated: new Set(this.options.readLoadedToolNames?.() ?? []),
				})
			: { listed: toolsWithCodemode, deferred: new Map<string, RuntimeToolDefinition>() };
		try {
			// 上报的是「本轮模型能看到什么」：延后工具不进这份名单，否则界面会把没下发的工具也算成激活。
			await this.options.reportActiveToolNames?.([...disclosed.listed.keys()]);
		} catch {
			// Session observation delivery is non-critical and cannot change the admitted model-call frame.
		}
		// 延后的工具仍然要进调用帧：它们不下发给模型，但模型叫得出名字时必须能执行。
		// 放进 `unlistedTools` 而不是直接丢掉，执行分派才会包含它们（见 ADR-0208 第一段）。
		//
		// 但“能执行”不等于“能直接跑”：模型只读过一行索引，参数很可能猜错。未加载的工具
		// 先走替身：把工具标记为已加载并回完整 schema，让模型按真实契约重试一次。
		const activateDeferredTool = this.options.activateDeferredTool;
		const loadedToolNames = new Set(this.options.readLoadedToolNames?.() ?? []);
		const unlistedTools =
			disclosed.deferred.size > 0
				? new Map(
						[...disclosed.deferred].map(([name, tool]) => [
							name,
							{
								...(!loadedToolNames.has(name) && activateDeferredTool
									? createUnlistedToolStub(tool, activateDeferredTool)
									: tool),
								unlisted: true as const,
							},
						]),
					)
				: undefined;
		const indexInstruction =
			disclosed.deferred.size > 0
				? [
						{
							id: TOOL_INDEX_INSTRUCTION_ID,
							content: renderDeferredToolIndex(disclosed.deferred),
							// 索引随本会话加载状态变化，属于易变段：不能与稳定前缀混在一起算缓存断点。
							priority: 600,
							cacheability: "volatile" as const,
						},
					]
				: [];
		return {
			instructions: [
				{
					id: "coding-agent.system-prompt",
					content: systemPrompt,
					priority: 0,
				},
				...indexInstruction,
			],
			tools: disclosed.listed,
			...(unlistedTools ? { unlistedTools } : {}),
			// 整段 Prompt 只落在这一个 InstructionBlock 里，因此编译期算出的切分点可以直接透传给 Provider。
			systemPromptStableLength: compiledPrompt.stableLength,
			promptCacheSystemPromptBlocks: compiledPrompt.promptCacheBlocks,
			...(this.options.promptCacheKey ? { promptCacheKey: this.options.promptCacheKey } : {}),
			contextCompositionSections: composeContextSections(draft, toolsWithCodemode),
		};
	}

	/**
	 * 初始化 ExtensionContext.getSystemPrompt() 的同步基线。
	 *
	 * Legacy input 事件发生在 before_agent_start 之前，因此这里只编译基础 Prompt，
	 * 不运行可能产生调用级副作用的 Plugin orchestrator。
	 */
	async previewSystemPrompt(context: ModelCallFrameCompositionContext): Promise<string> {
		const prepared = await this.prepare(context);
		const compiledPrompt = compileSystemPromptDraft(prepared.createDraft(prepared.activeToolNames));
		this.options.onPromptDiagnostics?.(compiledPrompt.diagnostics);
		const systemPrompt = compiledPrompt.content;
		this.options.extensionEvents?.recordSystemPrompt(systemPrompt);
		return systemPrompt;
	}

	/** The level this call offers codemode at; the prompt and the tool list read the same answer. */
	private offeredCodemodeLevel(
		activation: CodingAgentToolActivation,
		override: readonly string[] | undefined,
	): CodemodeLevel {
		const level = this.options.readCodemodeLevel?.() ?? "off";
		if (level === "off") return "off";
		// An explicit tool list is the caller's complete tool surface.
		if (activation.mode === "explicit" || override) return "off";
		if (this.options.allowsTool && !this.options.allowsTool(CODEMODE_TOOL_NAME)) return "off";
		return level;
	}

	private async prepare(context: ModelCallFrameCompositionContext): Promise<PreparedModelCallFrame> {
		context.signal.throwIfAborted();
		const baseAvailableTools = new Map(this.options.readAvailableTools?.() ?? context.frame.tools);
		for (const [name, tool] of context.frame.tools) {
			baseAvailableTools.set(name, tool);
		}
		const activation = this.options.resolveExtensionToolActivation?.(context) ?? { mode: "scope" };
		const extensionToolSurface = this.options.extensionToolRuntime?.compose(context, baseAvailableTools, activation);
		const extensionContext: ModelCallFrameCompositionContext = extensionToolSurface
			? { ...context, frame: extensionToolSurface.frame }
			: context;
		const extensionAvailableTools = extensionToolSurface?.availableTools ?? baseAvailableTools;
		const pluginMcpSurface = this.options.pluginMcpRuntime?.compose(extensionContext, extensionAvailableTools, {
			isToolVisible: this.options.isMcpToolVisible ?? (() => true),
		});
		const mcpContext: ModelCallFrameCompositionContext = pluginMcpSurface
			? { ...extensionContext, frame: pluginMcpSurface.frame }
			: extensionContext;
		const mcpAvailableTools = pluginMcpSurface?.availableTools ?? extensionAvailableTools;
		const pluginToolSurface = this.options.pluginToolRuntime?.compose(mcpContext, mcpAvailableTools);
		const pluginContext: ModelCallFrameCompositionContext = pluginToolSurface
			? { ...mcpContext, frame: pluginToolSurface.frame }
			: mcpContext;
		const availableTools = filterAgentTools(
			pluginToolSurface?.availableTools ?? mcpAvailableTools,
			this.options.allowsTool,
		);
		const reconciledContext = reconcileManagedMcpTools(
			pluginContext,
			availableTools,
			this.options.readMcpPromptState?.(),
			this.options.isMcpToolVisible,
		);
		const effectiveContext = {
			...reconciledContext,
			frame: {
				...reconciledContext.frame,
				tools: filterAgentTools(reconciledContext.frame.tools, this.options.allowsTool),
			},
		};
		const override = this.options.readActiveToolNamesOverride?.();
		const activeToolNames = override
			? override.filter((toolName) => availableTools.has(toolName))
			: [...effectiveContext.frame.tools.keys()];
		const promptOptions = await this.options.resolveSystemPromptOptions({
			...effectiveContext,
			activeToolNames,
		});
		context.signal.throwIfAborted();
		const mcpPromptState = this.options.readMcpPromptState?.();
		const offeredCodemode = this.offeredCodemodeLevel(activation, override);
		const createDraft = (selectedTools: readonly string[]): SystemPromptDraft => {
			const advertisedTools = [
				...new Set(
					[...selectedTools, ...(this.options.systemPromptAdvertisedToolNames ?? [])].filter(
						(name) => this.options.allowsTool?.(name) ?? true,
					),
				),
			];
			const draft = buildSystemPromptDraft({
				...promptOptions,
				selectedTools: orderModelToolNames(advertisedTools, availableTools),
				toolDescriptions: Object.fromEntries([...availableTools].map(([name, tool]) => [name, tool.description])),
				codemodePreferred: offeredCodemode === "prefer",
				codemodeScriptOnly: offeredCodemode === "only",
				...(mcpPromptState
					? {
							mcpTools: mcpPromptState.tools.map(({ name, description }) => ({ name, description })),
							mcpDeferred: mcpPromptState.deferred,
						}
					: {}),
			});
			appendFeatureInstructions(draft, effectiveContext.frame.instructions);
			return (
				this.options.extensionToolRuntime?.contributePrompt?.(draft, {
					sessionId: context.sessionId,
					activeToolNames: selectedTools,
				}) ?? draft
			);
		};
		return {
			effectiveContext,
			availableTools,
			activation,
			override,
			activeToolNames,
			createDraft,
		};
	}
}

function reconcileManagedMcpTools(
	context: ModelCallFrameCompositionContext,
	availableTools: ReadonlyMap<string, RuntimeToolDefinition>,
	promptState: CodingAgentMcpPromptState | undefined,
	isVisible: ((toolName: string) => boolean) | undefined,
): ModelCallFrameCompositionContext {
	if (!promptState || !isVisible) return context;
	const tools = new Map(context.frame.tools);
	let changed = false;
	for (const { name } of promptState.tools) {
		const visibleTool = isVisible(name) ? availableTools.get(name) : undefined;
		if (visibleTool) {
			if (tools.get(name) !== visibleTool) {
				tools.set(name, visibleTool);
				changed = true;
			}
		} else if (tools.delete(name)) {
			changed = true;
		}
	}
	if (!changed) return context;
	const orderedTools = new Map<string, RuntimeToolDefinition>();
	for (const [name, tool] of availableTools) {
		if (tools.has(name)) orderedTools.set(name, tool);
	}
	for (const [name, tool] of tools) {
		if (!orderedTools.has(name)) orderedTools.set(name, tool);
	}
	return { ...context, frame: { ...context.frame, tools: orderedTools } };
}

async function releaseTurnBindings(
	pluginMcpRuntime: CodingAgentPluginMcpToolComposer | undefined,
	pluginHandlerLease: AgentPluginTurnHandlerLease | undefined,
	extensionToolRuntime: CodingAgentModelCallExtensionToolPort | undefined,
	boundToolWrapper:
		| { readonly wrapTools: CodingAgentModelCallToolWrapper; release(): Promise<void> | void }
		| undefined,
	toolProjectionPipeline: RuntimeToolProjectionPipeline | undefined,
): Promise<void> {
	const results = await Promise.allSettled([
		pluginMcpRuntime?.releaseTurnBinding?.(),
		pluginHandlerLease?.release(),
		extensionToolRuntime?.releaseTurnBinding?.(),
		boundToolWrapper?.release(),
		toolProjectionPipeline?.releaseTurnBinding(),
	]);
	const errors = results
		.filter((result): result is PromiseRejectedResult => result.status === "rejected")
		.map(({ reason }) => reason);
	if (errors.length > 0) throw new AggregateError(errors, "Failed to release Plugin Turn resources");
}

function composeContextSections(
	draft: SystemPromptDraft,
	tools: ReadonlyMap<string, RuntimeToolDefinition>,
): readonly ContextCompositionSectionInput[] {
	const instructions = draft.blocks
		.filter((block) => block.enabled && block.content.length > 0)
		.sort((left, right) => left.priority - right.priority || left.id.localeCompare(right.id))
		.map(
			(block): ContextCompositionSectionInput => ({
				id: `instruction:${block.id}`,
				kind: "instruction",
				category: block.type,
				source: {
					owner:
						block.type === "skills" || block.type === "mcp" || block.source.kind === "plugin"
							? "extension"
							: "core",
					id: block.source.pluginId ?? block.id,
				},
				content: block.content,
			}),
		);
	const toolSchemas = [...tools.values()].map(
		(tool): ContextCompositionSectionInput => ({
			id: `tool:${tool.name}`,
			kind: "tool_schema",
			category: tool.contextCategory,
			source: tool.contextSource ?? { owner: "runtime", id: tool.name },
			content: JSON.stringify({
				name: tool.name,
				description: tool.description,
				inputSchema: tool.inputSchema,
			}),
		}),
	);
	return [...instructions, ...toolSchemas];
}

interface PreparedModelCallFrame {
	readonly effectiveContext: ModelCallFrameCompositionContext;
	readonly availableTools: ReadonlyMap<string, RuntimeToolDefinition>;
	readonly activation: CodingAgentToolActivation;
	readonly override: readonly string[] | undefined;
	readonly activeToolNames: readonly string[];
	readonly createDraft: (selectedTools: readonly string[]) => SystemPromptDraft;
}

function orderModelTools(
	tools: ReadonlyMap<string, RuntimeToolDefinition>,
): ReadonlyMap<string, RuntimeToolDefinition> {
	const entries = [...tools.entries()].map(([name, tool], sourceIndex) => ({ name, tool, sourceIndex }));
	entries.sort((left, right) => {
		const leftOrder = left.tool.modelOrder;
		const rightOrder = right.tool.modelOrder;
		if (leftOrder !== undefined && rightOrder !== undefined) return leftOrder - rightOrder;
		if (leftOrder !== undefined) return -1;
		if (rightOrder !== undefined) return 1;
		return left.sourceIndex - right.sourceIndex;
	});
	return new Map(entries.map(({ name, tool }) => [name, tool]));
}

function orderModelToolNames(
	names: readonly string[],
	availableTools: ReadonlyMap<string, RuntimeToolDefinition>,
): string[] {
	return [...names]
		.map((name, sourceIndex) => ({ name, sourceIndex, modelOrder: availableTools.get(name)?.modelOrder }))
		.sort((left, right) => {
			if (left.modelOrder !== undefined && right.modelOrder !== undefined) {
				return left.modelOrder - right.modelOrder;
			}
			if (left.modelOrder !== undefined) return -1;
			if (right.modelOrder !== undefined) return 1;
			return left.sourceIndex - right.sourceIndex;
		})
		.map(({ name }) => name);
}

function appendFeatureInstructions(draft: SystemPromptDraft, instructions: readonly InstructionBlock[]): void {
	const blockIds = new Set(draft.blocks.map(({ id }) => id));
	for (const instruction of instructions) {
		if (blockIds.has(instruction.id)) {
			throw new Error(`Duplicate Coding Agent system prompt block id: ${instruction.id}`);
		}
		blockIds.add(instruction.id);
		draft.blocks.push({
			id: instruction.id,
			type: "plugin",
			source: { kind: "plugin", pluginId: `feature:${instruction.id}` },
			content: instruction.content,
			priority: instruction.priority,
			enabled: instruction.content.length > 0,
			...(instruction.cacheability ? { cacheability: instruction.cacheability } : {}),
		});
	}
}
