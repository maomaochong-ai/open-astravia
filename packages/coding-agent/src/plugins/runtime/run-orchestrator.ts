import type { Message, UserMessage } from "@astravia/ai";
import type {
	ContinuationPolicy,
	ContinuationPolicyContext,
	ModelCallFrameCompositionContext,
	RuntimeSnapshotAcquireContext,
	RuntimeToolDefinition,
} from "@astravia/runtime-core/kernel";
import type {
	AgentPluginContinuationContribution,
	AgentPluginContinuationResult,
	AgentPluginRuntimeConfig,
	AgentPluginRuntimeEffect,
	AgentPluginSystemPromptInvocation,
	AgentPluginSystemPromptProviderContribution,
	AgentPluginToolInvocation,
	SystemPromptDraft,
	SystemPromptOperation,
} from "../../model-context/index.js";
import { applySystemPromptOperations, renderSystemPromptDraft } from "../../model-context/index.js";
import type { CodingAgentPluginRuntimeSource } from "../../runtime-contracts/index.js";
import { validatePluginContinuationHandlerResult, validatePluginRuntimeEffects } from "./runtime-effect-schema.js";

const DEFAULT_PLUGIN_PROVIDER_TIMEOUT_MS = 3_000;
const DEFAULT_MAX_PLUGIN_CONTINUATIONS_PER_TURN = 8;

export type { CodingAgentPluginRuntimeSource } from "../../runtime-contracts/index.js";

export interface CodingAgentPluginProviderFailure {
	readonly kind: "system-prompt" | "continuation";
	readonly pluginId: string;
	readonly providerId: string;
	readonly error: unknown;
}

export interface CodingAgentPluginRunOrchestratorOptions extends CodingAgentPluginRuntimeSource {
	readonly session: {
		readonly id: string;
		readonly cwd: string;
		readonly scenario: string;
	};
	readonly now?: () => number;
	readonly maxContinuationsPerTurn?: number;
	readonly onProviderFailure?: (failure: CodingAgentPluginProviderFailure) => void;
}

export interface CodingAgentPluginFrameCompositionInput {
	readonly context: ModelCallFrameCompositionContext;
	readonly availableTools: ReadonlyMap<string, RuntimeToolDefinition>;
	readonly createDraft: (activeToolNames: readonly string[]) => SystemPromptDraft;
}

export interface CodingAgentPluginFrameComposition {
	readonly draft: SystemPromptDraft;
	readonly tools: ReadonlyMap<string, RuntimeToolDefinition>;
}

interface AppliedPromptEffects {
	readonly pluginId: string;
	readonly operations: readonly SystemPromptOperation[];
}

interface AppliedToolEffect {
	readonly toolName: string;
	readonly enabled: boolean;
}

/** 同一来源产生的 effects。刷新某个 Provider 时只替换它自己的一层，其余来源和重放顺序不变。 */
interface EffectLayer {
	readonly promptEffects: AppliedPromptEffects[];
	readonly toolEffects: AppliedToolEffect[];
	readonly requestedContinuations: RequestedContinuation[];
}

interface PendingEffects {
	readonly pluginId: string;
	readonly effects: readonly AgentPluginRuntimeEffect[];
}

interface RequestedContinuation {
	readonly pluginId: string;
	readonly result: AgentPluginContinuationResult;
}

interface PluginTurnState {
	readonly turnId: string;
	readonly agentPlugins: AgentPluginRuntimeConfig | undefined;
	readonly runIndex: number;
	/** 上一个 Turn 的续跑策略留给本 Turn 的 effects，最先重放。 */
	readonly carriedEffects: EffectLayer;
	/** 每个系统提示词 Provider 一层，按求值顺序重放。 */
	readonly providerEffects: Map<string, EffectLayer>;
	/** 本 Turn 工具 handler 提交的 effects，最后重放，因此能覆盖 Provider。 */
	readonly toolHandlerEffects: EffectLayer;
	userInputRevision: number;
	continuationCount: number;
	lastActiveToolNames: readonly string[];
	lastAvailableToolNames: readonly string[];
}

/**
 * Session 独占的 Plugin Run 编排器。
 *
 * Provider 默认在一个 Turn 内只执行一次；它产出的 Prompt/Tool effect 会在同一 Turn
 * 的后续模型调用上重放。声明 `refresh: "user-input"` 的 Provider 在用户中途追加要求后
 * 重新求值。系统提示词排在对话历史之前，内容一变 Provider 侧缓存的历史就要重算，因此
 * 不对工具续跑刷新，也不默认开启。Continuation Provider 的 effect 延迟到下一个 Turn，
 * 与既有“next agent run”语义一致。
 */
export class CodingAgentPluginRunOrchestrator implements ContinuationPolicy {
	private readonly now: () => number;
	private readonly maxContinuationsPerTurn: number;
	private readonly seenContinuationKeys = new Set<string>();
	private readonly pendingNextTurnEffects: PendingEffects[] = [];
	private activeTurn: PluginTurnState | undefined;
	private readonly admittedAgentPlugins = new Map<string, AgentPluginRuntimeConfig | undefined>();
	private nextRunIndex = 0;

	constructor(private readonly options: CodingAgentPluginRunOrchestratorOptions) {
		this.now = options.now ?? Date.now;
		this.maxContinuationsPerTurn = options.maxContinuationsPerTurn ?? DEFAULT_MAX_PLUGIN_CONTINUATIONS_PER_TURN;
	}

	readActiveToolNames(): readonly string[] | undefined {
		return this.activeTurn ? [...this.activeTurn.lastActiveToolNames] : undefined;
	}

	bindForTurn(context: RuntimeSnapshotAcquireContext): CodingAgentPluginRunOrchestrator {
		context.signal.throwIfAborted();
		this.admittedAgentPlugins.set(context.operationId, this.options.readAgentPlugins());
		return this;
	}

	readSession(): CodingAgentPluginRunOrchestratorOptions["session"] {
		return this.options.session;
	}

	createToolHandlerContext(input: {
		readonly turnId: string;
		readonly messages: readonly Message[];
		readonly modelBinding: ModelCallFrameCompositionContext["modelBinding"];
		readonly includeMessages: boolean;
	}): Pick<AgentPluginToolInvocation, "session" | "model" | "conversation" | "runtime"> {
		const state = this.requireActiveTurn(input.turnId);
		return {
			session: this.options.session,
			model: toPluginModel(input),
			conversation: toPluginConversation(input.messages, input.includeMessages),
			runtime: {
				activeToolNames: [...state.lastActiveToolNames],
				availableToolNames: [...state.lastAvailableToolNames],
				runIndex: state.runIndex + 1,
			},
		};
	}

	commitToolEffects(turnId: string, pluginId: string, effects: readonly AgentPluginRuntimeEffect[]): void {
		applyEffects(this.requireActiveTurn(turnId).toolHandlerEffects, pluginId, effects);
	}

	async compose(input: CodingAgentPluginFrameCompositionInput): Promise<CodingAgentPluginFrameComposition> {
		input.context.signal.throwIfAborted();
		let state = this.activeTurn;
		if (!state || state.turnId !== input.context.turnId) {
			state = this.createTurnState(input.context.turnId);
			this.activeTurn = state;
			for (const pending of this.pendingNextTurnEffects.splice(0)) {
				applyEffects(state.carriedEffects, pending.pluginId, pending.effects);
			}
			await this.invokeSystemPromptProviders(state, input, readSystemPromptProviders(state));
		} else if (state.userInputRevision !== (input.context.userInputRevision ?? 0)) {
			await this.invokeSystemPromptProviders(
				state,
				input,
				readSystemPromptProviders(state).filter(({ refresh }) => refresh === "user-input"),
			);
		}
		state.userInputRevision = input.context.userInputRevision ?? 0;

		const activeToolNames = replayToolEffects(
			[...input.context.frame.tools.keys()],
			readLayers(state).flatMap(({ toolEffects }) => toolEffects),
			input.availableTools,
		);
		state.lastActiveToolNames = activeToolNames;
		state.lastAvailableToolNames = [...input.availableTools.keys()];
		return {
			draft: replayPromptEffects(
				input.createDraft(activeToolNames),
				readLayers(state).flatMap(({ promptEffects }) => promptEffects),
			),
			tools: new Map(
				activeToolNames.flatMap((name) => {
					const tool = input.availableTools.get(name);
					return tool ? [[name, tool] as const] : [];
				}),
			),
		};
	}

	async collect(context: ContinuationPolicyContext): Promise<readonly UserMessage[]> {
		const state = this.activeTurn;
		if (!state || state.turnId !== context.turnId) return [];
		if (context.signal.aborted || state.continuationCount >= this.maxContinuationsPerTurn) return [];

		const requested = this.takeRequestedContinuation(state);
		if (requested) {
			state.continuationCount += 1;
			return [this.toContinuationMessage(requested)];
		}

		const invoke = this.options.invokeContinuation;
		if (!invoke) return [];
		const contributions = sortContributions(state.agentPlugins?.continuationContributions ?? []);
		for (const contribution of contributions) {
			if (context.signal.aborted) return [];
			try {
				const rawResult = await invokeWithTimeout(
					(providerSignal) =>
						invoke(this.createContinuationInvocation(state, contribution, context), providerSignal),
					context.signal,
					contribution.timeoutMs ?? DEFAULT_PLUGIN_PROVIDER_TIMEOUT_MS,
				);
				const result = validatePluginContinuationHandlerResult(rawResult);
				const text = result.value?.text.trim();
				if (!text) {
					this.queueNextTurnEffects(contribution.pluginId, result.effects);
					continue;
				}
				const idempotencyKey = result.value?.idempotencyKey;
				if (
					idempotencyKey &&
					!this.markContinuationKey(`${contribution.pluginId}:${contribution.id}:${idempotencyKey}`)
				) {
					continue;
				}
				this.queueNextTurnEffects(contribution.pluginId, result.effects);
				state.continuationCount += 1;
				return [this.toContinuationMessage(text)];
			} catch (error) {
				this.reportFailure("continuation", contribution.pluginId, contribution.id, error);
			}
		}
		return [];
	}

	private createTurnState(turnId: string): PluginTurnState {
		const hasAdmittedPlugins = this.admittedAgentPlugins.has(turnId);
		const state: PluginTurnState = {
			turnId,
			agentPlugins: hasAdmittedPlugins ? this.admittedAgentPlugins.get(turnId) : this.options.readAgentPlugins(),
			runIndex: this.nextRunIndex,
			carriedEffects: createEffectLayer(),
			providerEffects: new Map(),
			toolHandlerEffects: createEffectLayer(),
			userInputRevision: 0,
			continuationCount: 0,
			lastActiveToolNames: [],
			lastAvailableToolNames: [],
		};
		this.admittedAgentPlugins.delete(turnId);
		this.nextRunIndex += 1;
		return state;
	}

	private requireActiveTurn(turnId: string): PluginTurnState {
		const state = this.activeTurn;
		if (!state || state.turnId !== turnId) {
			throw new Error(`Plugin tool execution does not belong to the active turn: ${turnId}`);
		}
		return state;
	}

	private async invokeSystemPromptProviders(
		state: PluginTurnState,
		input: CodingAgentPluginFrameCompositionInput,
		providers: readonly AgentPluginSystemPromptProviderContribution[],
	): Promise<void> {
		const invoke = this.options.invokeSystemPrompt;
		if (!invoke) return;
		const baseActiveToolNames = [...input.context.frame.tools.keys()];
		const baseDraft = input.createDraft(baseActiveToolNames);
		for (const provider of providers) {
			// 先清掉旧结果再求值：刷新失败时宁可没有，也不能继续给模型已经作废的内容。
			const layer = createEffectLayer();
			state.providerEffects.set(`${provider.pluginId}\0${provider.id}`, layer);
			try {
				const layers = readLayers(state);
				const activeToolNames = replayToolEffects(
					baseActiveToolNames,
					layers.flatMap(({ toolEffects }) => toolEffects),
					input.availableTools,
				);
				const currentDraft = replayPromptEffects(
					input.createDraft(activeToolNames),
					layers.flatMap(({ promptEffects }) => promptEffects),
				);
				const rawEffects = await invokeWithTimeout(
					(providerSignal) =>
						invoke(
							this.createSystemPromptInvocation(
								state,
								provider,
								input.context,
								baseDraft,
								currentDraft,
								activeToolNames,
								[...input.availableTools.keys()],
							),
							providerSignal,
						),
					input.context.signal,
					provider.timeoutMs ?? DEFAULT_PLUGIN_PROVIDER_TIMEOUT_MS,
				);
				applyEffects(layer, provider.pluginId, validatePluginRuntimeEffects(rawEffects));
			} catch (error) {
				this.reportFailure("system-prompt", provider.pluginId, provider.id, error);
			}
		}
	}

	private createSystemPromptInvocation(
		state: PluginTurnState,
		provider: AgentPluginSystemPromptProviderContribution,
		context: ModelCallFrameCompositionContext,
		baseDraft: SystemPromptDraft,
		currentDraft: SystemPromptDraft,
		activeToolNames: readonly string[],
		availableToolNames: readonly string[],
	): AgentPluginSystemPromptInvocation {
		const contextMode = provider.context?.systemPrompt ?? "none";
		const conversationMode = provider.context?.conversation ?? "summary";
		return {
			pluginId: provider.pluginId,
			providerId: provider.id,
			handlerId: provider.handlerId,
			activationId: provider.activationId,
			session: this.options.session,
			model: toPluginModel(context),
			conversation: toPluginConversation(context.messages, conversationMode === "messages"),
			runtime: {
				activeToolNames: [...activeToolNames],
				availableToolNames: [...availableToolNames],
				runIndex: state.runIndex,
			},
			trigger: { kind: "agent-run", timestamp: this.now() },
			systemPrompt:
				contextMode === "none"
					? undefined
					: {
							base: promptView(baseDraft, contextMode),
							current: promptView(currentDraft, contextMode),
						},
		};
	}

	private createContinuationInvocation(
		state: PluginTurnState,
		contribution: AgentPluginContinuationContribution,
		context: ContinuationPolicyContext,
	) {
		return {
			pluginId: contribution.pluginId,
			providerId: contribution.id,
			handlerId: contribution.handlerId,
			activationId: contribution.activationId,
			session: this.options.session,
			model: toPluginModel(context),
			conversation: toPluginConversation(context.messages, contribution.context?.conversation === "messages"),
			runtime: {
				activeToolNames: [...state.lastActiveToolNames],
				availableToolNames: [...state.lastAvailableToolNames],
				runIndex: state.runIndex + 1,
			},
			trigger: { kind: "continuation" as const, timestamp: this.now() },
		};
	}

	private queueNextTurnEffects(pluginId: string, effects: readonly AgentPluginRuntimeEffect[]): void {
		if (effects.length > 0) {
			this.pendingNextTurnEffects.push({ pluginId, effects: [...effects] });
		}
	}

	private takeRequestedContinuation(state: PluginTurnState): string | undefined {
		for (;;) {
			const requested = readLayers(state)
				.find(({ requestedContinuations }) => requestedContinuations.length > 0)
				?.requestedContinuations.shift();
			if (!requested) return undefined;
			const text = requested.result.text.trim();
			if (!text) continue;
			const idempotencyKey = requested.result.idempotencyKey;
			if (idempotencyKey && !this.markContinuationKey(`${requested.pluginId}:action:${idempotencyKey}`)) {
				continue;
			}
			return text;
		}
	}

	private markContinuationKey(key: string): boolean {
		if (this.seenContinuationKeys.has(key)) return false;
		this.seenContinuationKeys.add(key);
		return true;
	}

	private toContinuationMessage(text: string): UserMessage {
		return {
			role: "user",
			content: [{ type: "text", text }],
			timestamp: this.now(),
		};
	}

	private reportFailure(
		kind: CodingAgentPluginProviderFailure["kind"],
		pluginId: string,
		providerId: string,
		error: unknown,
	): void {
		const failure = { kind, pluginId, providerId, error };
		if (this.options.onProviderFailure) {
			this.options.onProviderFailure(failure);
			return;
		}
		console.warn(`[plugin-agent] ${kind} provider failed: ${pluginId}/${providerId}`, error);
	}
}

function createEffectLayer(): EffectLayer {
	return { promptEffects: [], toolEffects: [], requestedContinuations: [] };
}

function readLayers(state: PluginTurnState): readonly EffectLayer[] {
	return [state.carriedEffects, ...state.providerEffects.values(), state.toolHandlerEffects];
}

function readSystemPromptProviders(state: PluginTurnState): readonly AgentPluginSystemPromptProviderContribution[] {
	return sortContributions(state.agentPlugins?.systemPromptProviderContributions ?? []);
}

function applyEffects(layer: EffectLayer, pluginId: string, effects: readonly AgentPluginRuntimeEffect[]): void {
	const promptOperations: SystemPromptOperation[] = [];
	for (const effect of effects) {
		if (effect.type === "setToolEnabled") {
			layer.toolEffects.push({ toolName: effect.toolName, enabled: effect.enabled });
		} else if (effect.type === "requestContinuation") {
			layer.requestedContinuations.push({ pluginId, result: effect.result });
		} else {
			promptOperations.push(effect);
		}
	}
	if (promptOperations.length > 0) layer.promptEffects.push({ pluginId, operations: promptOperations });
}

function replayPromptEffects(draft: SystemPromptDraft, effects: readonly AppliedPromptEffects[]): SystemPromptDraft {
	let current = draft;
	for (const contribution of effects) {
		current = applySystemPromptOperations(current, contribution.pluginId, contribution.operations);
	}
	return current;
}

function replayToolEffects(
	baseToolNames: readonly string[],
	effects: readonly AppliedToolEffect[],
	availableTools: ReadonlyMap<string, RuntimeToolDefinition>,
): readonly string[] {
	const active = new Set(baseToolNames.filter((name) => availableTools.has(name)));
	for (const effect of effects) {
		if (effect.enabled && availableTools.has(effect.toolName)) active.add(effect.toolName);
		else if (!effect.enabled) active.delete(effect.toolName);
	}
	return [...active];
}

function promptView(
	draft: SystemPromptDraft,
	mode: "blocks" | "rendered" | "full",
): { blocks?: SystemPromptDraft["blocks"]; rendered?: string } {
	return {
		blocks: mode === "blocks" || mode === "full" ? cloneDraft(draft).blocks : undefined,
		rendered: mode === "rendered" || mode === "full" ? renderSystemPromptDraft(cloneDraft(draft)) : undefined,
	};
}

function cloneDraft(draft: SystemPromptDraft): SystemPromptDraft {
	return {
		blocks: draft.blocks.map((block) => ({ ...block, source: { ...block.source } })),
		metadata: { ...draft.metadata },
	};
}

function toPluginModel(
	context: Pick<ModelCallFrameCompositionContext, "modelBinding"> | Pick<ContinuationPolicyContext, "modelBinding">,
): AgentPluginSystemPromptInvocation["model"] {
	const model = context.modelBinding?.model;
	if (!model) throw new Error("Plugin provider requires a bound model");
	return {
		provider: model.provider,
		id: model.id,
		api: model.api,
		input: [...(model.input ?? [])],
		contextWindow: model.contextWindow,
		maxTokens: model.maxTokens,
	};
}

function toPluginConversation(
	messages: readonly Message[],
	includeMessages: boolean,
): AgentPluginSystemPromptInvocation["conversation"] {
	return {
		messages: includeMessages
			? messages.map((message) => ({
					role: message.role,
					text: extractMessageText(message),
					timestamp: message.timestamp,
					toolName: message.role === "toolResult" ? message.toolName : undefined,
				}))
			: [],
		messageCount: messages.length,
	};
}

function extractMessageText(message: Message): string {
	if (typeof message.content === "string") return message.content;
	return message.content
		.map((item) => {
			if ("text" in item && typeof item.text === "string") return item.text;
			if ("thinking" in item && typeof item.thinking === "string") return item.thinking;
			return "";
		})
		.filter(Boolean)
		.join("\n");
}

function sortContributions<T extends { readonly pluginId: string; readonly id: string }>(
	contributions: readonly T[],
): readonly T[] {
	return [...contributions].sort(
		(left, right) => left.pluginId.localeCompare(right.pluginId) || left.id.localeCompare(right.id),
	);
}

async function invokeWithTimeout<T>(
	invoke: (signal: AbortSignal) => Promise<T>,
	signal: AbortSignal,
	timeoutMs: number,
): Promise<T> {
	if (timeoutMs <= 0) return invoke(signal);
	const controller = new AbortController();
	const onAbort = (): void => controller.abort(signal.reason);
	if (signal.aborted) controller.abort(signal.reason);
	else signal.addEventListener("abort", onAbort, { once: true });
	let timeout: ReturnType<typeof setTimeout> | undefined;
	try {
		const timeoutPromise = new Promise<never>((_resolve, reject) => {
			timeout = setTimeout(() => {
				controller.abort();
				reject(new Error(`Plugin provider timed out after ${timeoutMs}ms`));
			}, timeoutMs);
		});
		return await Promise.race([invoke(controller.signal), timeoutPromise]);
	} finally {
		if (timeout) clearTimeout(timeout);
		signal.removeEventListener("abort", onAbort);
	}
}
