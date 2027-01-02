import { providerAuthenticationError } from "@astravia/ai";
import { runtimeFailureFromError } from "@astravia/runtime-core";
import type {
	ConsecutiveFailureCircuitBreaker,
	ContextPreparationInput,
	PreparedContext,
} from "@astravia/runtime-core/kernel";
import type {
	CodingAgentCompactionExtensionRuntime,
	CodingAgentContextRuntimeOptions,
	CodingAgentModelCallFailureRecovery,
	CodingAgentPinnedModelContext,
} from "../../runtime-contracts/index.js";
import {
	type CompactionSettings,
	estimateContextTokens,
	estimateTokens,
	getCompactThreshold,
	planCompactionKeepTokens,
	prepareCompaction,
	shouldCompact,
	shouldPrefire,
} from "../index.js";
import { computePrefireLeadPercent } from "../prefire.js";
import { resolveCompactionSummaryModel } from "../summary-model.js";
import { runCompactionHook } from "./compaction-hook-limit.js";
import type { CompactionPrefireCache } from "./compaction-prefire-cache.js";
import type { CodingAgentCompactionRecordFactoryOptions } from "./compaction-record-factory.js";
import { createCodingAgentCompactionRecord } from "./compaction-record-factory.js";
import {
	assemblePreparedMessages,
	isOverflowFromCurrentModel,
	projectCompactedHistory,
	removeAssistantMessage,
	toActiveCompactionSessionEntries,
} from "./conversation-compaction-projection.js";
import { isContextManagedExternally } from "./external-context-management.js";
import { hasImageRetryPlaceholder } from "./image-request-failure-recovery.js";
import { projectPinnedConversationDocument } from "./pinned-conversation-projection.js";
import { applyPinnedModelContext } from "./pinned-model-context-projection.js";

export interface CodingAgentAutomaticCompactionStrategyOptions {
	readonly resolveApiKey: CodingAgentContextRuntimeOptions["resolveApiKey"];
	readonly resolveSummaryModel?: CodingAgentContextRuntimeOptions["resolveSummaryModel"];
	readonly resolveModelForCall?: CodingAgentContextRuntimeOptions["resolveModelForCall"];
	readonly hookRuntime: CodingAgentContextRuntimeOptions["hookRuntime"];
	readonly memoryRollover: CodingAgentContextRuntimeOptions["memoryRollover"];
	readonly generateCompaction: NonNullable<CodingAgentContextRuntimeOptions["generateCompaction"]>;
	readonly failureRecovery: CodingAgentModelCallFailureRecovery;
	readonly circuitBreaker: ConsecutiveFailureCircuitBreaker;
	readonly prefire: CompactionPrefireCache;
	readonly recordFactory: CodingAgentCompactionRecordFactoryOptions;
	readonly recordEstimatedTokens: (tokens: number) => void;
}

/**
 * 同一轮内已经压缩过、上下文又没有实质增长时，不再重复压缩。
 *
 * 一次压缩就是一次完整的摘要模型调用；当保留段本身就超过阈值时，再压一次也降不下来，
 * 只会让这一轮反复变慢。增长口径与 prefire 的自适应预热保持一致。
 */
const NO_PROGRESS_GROWTH_PERCENT = 5;

/**
 * 回合开始时上下文已经越过窗口上限。
 *
 * 此时这一轮请求必被 provider 拒绝（实测 1,056,405 / 1,048,576 tokens），而 prefire 只是
 * 异步预热，来不及救场；有的渠道还会把这次拒绝当成整轮失败，用户看到的就是「上下文超限、
 * 任务未完成」。必须在这轮请求发出前先压缩。
 */
export function isContextOverWindowAtTurnStart(
	estimatedTokens: number,
	contextWindow: number,
	settings: CompactionSettings,
): boolean {
	if (!settings.enabled) return false;
	if (!Number.isFinite(contextWindow) || contextWindow <= 0) return false;
	return estimatedTokens > contextWindow;
}

/** Coding-specific automatic compaction policy used behind Runtime Core's ContextStrategy contract. */
export class CodingAgentAutomaticCompactionStrategy {
	/** 会话级：上一次模型调用的上下文估算（增速记忆，见调用处注释）。 */
	private lastEstimateTokens: number | undefined;
	/** 本轮最近一次自动压缩的轮次与压缩后的估算，用于抑制同轮无进展的重复压缩。 */
	private lastAutoCompaction: { readonly turnId: string; readonly estimateAfter: number } | undefined;
	/**
	 * 上一次自动压缩的保留预算与压缩后实际大小。
	 *
	 * 压缩完仍贴着阈值时，下一次据实测超出量等额收紧保留段——不靠猜，也不在
	 * 目标线附近反复振荡。
	 */
	private lastKeepPlan: { readonly keepTokens: number; readonly tokensAfter: number } | undefined;
	/** 上一轮预热用的保留预算：预热缓存按它切好了尾巴，预算变了就不该复用。 */
	private prefireKeepTokens: number | undefined;
	constructor(private readonly options: CodingAgentAutomaticCompactionStrategyOptions) {}

	async prepare(
		input: ContextPreparationInput,
		signal: AbortSignal,
		baseSettings: CompactionSettings,
		extensionRuntime: CodingAgentCompactionExtensionRuntime | undefined,
		pinnedContext?: CodingAgentPinnedModelContext,
	): Promise<PreparedContext> {
		signal.throwIfAborted();
		const reason = input.reason ?? "turn_start";
		const model = input.modelBinding?.model;
		const contextWindow = model?.contextWindow ?? input.tokenBudget;
		const settings =
			this.options.memoryRollover?.adjustCompactionSettings(baseSettings, contextWindow) ?? baseSettings;
		// 保留段按窗口缩放，并把上一次压缩的实测结果反馈进来：压完仍贴着阈值时收紧。
		// 逐条消息的 token 求和只在真的要压缩/预热时才算：每次模型调用都扫一遍全历史
		// 在长会话里是持续的 CPU 开销，而大多数调用既不压缩也不预热。
		let compactionSettingsCache: CompactionSettings | undefined;
		const resolveCompactionSettings = (): CompactionSettings => {
			if (compactionSettingsCache) return compactionSettingsCache;
			const plannedKeepTokens = planCompactionKeepTokens({
				contextWindow,
				settings,
				previousKeepTokens: this.lastKeepPlan?.keepTokens,
				previousTokensAfterCompaction: this.lastKeepPlan?.tokensAfter,
			});
			/*
			 * 计划值来自比例与下限推导，可能大于真实消息内容——此时切点只能退回整段历史，
			 * 压缩一次也压不出去（阈值越过了却什么都没发生）。用户自己配置的保留量一旦
			 * 超过全部内容，那是「整段都留着」的明确意图，保持原样。
			 */
			const contentTokens = input.messages.reduce((total, message) => total + estimateTokens(message), 0);
			const keepTokens =
				settings.keepRecentTokens < contentTokens
					? Math.min(plannedKeepTokens, Math.max(1, Math.floor(contentTokens / 2)))
					: plannedKeepTokens;
			compactionSettingsCache =
				keepTokens === settings.keepRecentTokens ? settings : { ...settings, keepRecentTokens: keepTokens };
			return compactionSettingsCache;
		};
		if (reason === "assistant_error" && input.triggeringAssistantMessage) {
			const recovery = await this.options.failureRecovery.recover(
				{
					messages: input.messages,
					assistantMessage: input.triggeringAssistantMessage,
					recoveryAttempt: input.recoveryAttempt ?? 0,
				},
				signal,
			);
			if (recovery) {
				const recoveredTokens = estimateContextTokens(recovery.messages).tokens;
				this.options.recordEstimatedTokens(recoveredTokens);
				return { messages: recovery.messages, estimatedTokens: recoveredTokens, retry: true };
			}
		}
		const canRecoverOverflow =
			(input.recoveryAttempt ?? 0) === 0 ||
			((input.recoveryAttempt ?? 0) === 1 && hasImageRetryPlaceholder(input.messages));
		const overflow =
			(reason === "assistant_error" || reason === "assistant_result") &&
			canRecoverOverflow &&
			model !== undefined &&
			isOverflowFromCurrentModel(input.triggeringAssistantMessage, model, contextWindow);
		const callMessages = overflow
			? removeAssistantMessage(input.messages, input.triggeringAssistantMessage)
			: [...input.messages];
		const measuredMessages = reason === "turn_start" ? [...input.historyMessages] : callMessages;
		const estimate = estimateContextTokens(measuredMessages);
		const assembledTokens = estimateContextTokens(callMessages).tokens;
		this.options.recordEstimatedTokens(assembledTokens);
		// 会话级增速记忆：本策略实例随会话存活，最近两次估算之差即最近一轮的
		// 上下文增量——prefire 预热窗口据此自适应（增速快则更早预热）。
		const growthTokens =
			this.lastEstimateTokens !== undefined && estimate.tokens > this.lastEstimateTokens
				? estimate.tokens - this.lastEstimateTokens
				: undefined;
		this.lastEstimateTokens = estimate.tokens;
		// 回合开始不按「阈值」压缩（那交给 prefire，免得每轮都跑一次摘要），但已越过窗口时
		// 没有余地：继续发请求只会拿到一次溢出错误，压完再发才是唯一能成功的第一步。
		if (reason === "turn_start" && !isContextOverWindowAtTurnStart(estimate.tokens, contextWindow, settings)) {
			return unchanged(callMessages, assembledTokens);
		}
		if (!model || !input.document || contextWindow <= 0 || !settings.enabled) {
			return unchanged(callMessages, assembledTokens);
		}

		// 投影是 O(entries) 的拷贝；没到压缩阈值时不用白做一次。
		const document = input.document;
		let projectedEntries: ReturnType<typeof toActiveCompactionSessionEntries> | undefined;
		const entries = () => {
			projectedEntries ??= toActiveCompactionSessionEntries(
				projectPinnedConversationDocument(input.compactionSourceDocument ?? document, pinnedContext),
			);
			return projectedEntries;
		};

		if (reason === "assistant_error" && !overflow) return unchanged(callMessages, assembledTokens);
		// Overflow still compacts: the session must survive when the external manager fails.
		if (!overflow && isContextManagedExternally(this.options.resolveModelForCall?.(model) ?? model)) {
			return unchanged(callMessages, assembledTokens);
		}
		if (!overflow && !shouldCompact(estimate.tokens, contextWindow, settings)) {
			if (
				shouldPrefire(
					estimate.tokens,
					contextWindow,
					settings,
					computePrefireLeadPercent(growthTokens, contextWindow),
				)
			) {
				// 预热设置必须在启动异步解析前取快照：解析期间下一次 prepare 可能已更新 lastKeepPlan。
				const prefireSettings = resolveCompactionSettings();
				void resolveCompactionSummaryModel(model, this.options.resolveSummaryModel).then((resolved) => {
					// 换绑后主模型 credential 不跨 provider；prefire 内部按需 resolveApiKey 兜底。
					const credential = resolved.swapped ? undefined : input.modelBinding?.credential;
					try {
						this.options.prefire.start(entries(), prefireSettings, resolved.model, credential);
						this.prefireKeepTokens = prefireSettings.keepRecentTokens;
					} catch {
						// 预热只是提前干活，失败不影响本轮结果；不接住会变成 unhandledRejection。
					}
				});
			}
			return unchanged(callMessages, assembledTokens);
		}
		const compactionReason = overflow ? "overflow" : "threshold";
		const compactionSettings = resolveCompactionSettings();
		const keepTokens = compactionSettings.keepRecentTokens;
		// 上一轮压缩没有把上下文压到阈值以下（保留段本身就很长）时，同轮内再压一次毫无收益。
		// overflow 不参与抑制：那是 provider 报出的硬上限，必须走压缩 + 重试恢复。
		if (
			!overflow &&
			this.lastAutoCompaction?.turnId === input.turnId &&
			estimate.tokens < this.lastAutoCompaction.estimateAfter + (contextWindow * NO_PROGRESS_GROWTH_PERCENT) / 100
		) {
			await input.reportObservation({
				type: "compaction.end",
				success: false,
				reason: compactionReason,
				errorMessage: "compaction.skipped.noProgress",
				source: "agent",
			});
			return unchanged(callMessages, assembledTokens);
		}
		await input.reportObservation({
			type: "compaction.start",
			reason: compactionReason,
			contextTokens: estimate.tokens,
			contextWindow,
			thresholdTokens: getCompactThreshold(contextWindow, settings),
			source: "agent",
		});
		if (!this.options.circuitBreaker.canAttempt()) {
			await input.reportObservation({
				type: "compaction.end",
				success: false,
				reason: compactionReason,
				errorMessage: "Compaction circuit breaker is open after repeated failures",
				source: "agent",
			});
			return unchanged(callMessages, assembledTokens);
		}

		try {
			// 摘要模型分级：宿主注入解析时换绑到轻量模型；换绑后主模型的
			// modelBinding.credential 不能跨 provider 使用，改走 resolveApiKey。
			const summaryModel = await resolveCompactionSummaryModel(model, this.options.resolveSummaryModel);
			const boundCredential = summaryModel.swapped ? undefined : input.modelBinding?.credential;
			const apiKey = boundCredential
				? await boundCredential.resolve()
				: await this.options.resolveApiKey(summaryModel.model);
			if (!apiKey) {
				await input.reportObservation({
					type: "compaction.end",
					success: false,
					reason: compactionReason,
					errorMessage: "compaction.skipped.noApiKey",
					failure: runtimeFailureFromError(
						providerAuthenticationError(
							summaryModel.model,
							`No credentials configured for ${summaryModel.model.provider}/${summaryModel.model.id}`,
						),
					),
					source: "agent",
				});
				return unchanged(callMessages, assembledTokens);
			}
			const preparation = prepareCompaction(entries(), compactionSettings);
			if (
				!preparation ||
				(preparation.messagesToSummarize.length === 0 && preparation.turnPrefixMessages.length === 0)
			) {
				await input.reportObservation({
					type: "compaction.end",
					success: false,
					reason: compactionReason,
					errorMessage: "compaction.skipped.noEligiblePrefix",
					source: "agent",
				});
				return unchanged(callMessages, assembledTokens);
			}
			const preHookOutcome = await runCompactionHook(
				(hookSignal) => this.options.hookRuntime.runPreCompact("auto", hookSignal),
				signal,
			);
			if (preHookOutcome?.shouldStop || preHookOutcome?.shouldBlock) {
				await input.reportObservation({
					type: "compaction.end",
					success: false,
					reason: compactionReason,
					errorMessage: "compaction.skipped.blockedByHook",
					source: "agent",
				});
				return unchanged(callMessages, assembledTokens);
			}
			await this.options.memoryRollover?.beforeCompaction({ preparation, model, apiKey, signal });

			const extensionResult = await extensionRuntime?.beforeCompaction({
				preparation,
				branchEntries: entries(),
				signal,
			});
			if (extensionResult?.cancel) {
				await input.reportObservation({
					type: "compaction.end",
					success: false,
					reason: compactionReason,
					errorMessage: "compaction.skipped.cancelledByExtension",
					source: "agent",
				});
				return unchanged(callMessages, assembledTokens);
			}
			// 预热缓存按当时的保留预算切好了尾巴；本次预算与预热时不同就不能复用，否则
			// 保留段又会被拉回别的尺寸，反馈失效。
			const prefired =
				extensionResult?.compaction || this.prefireKeepTokens !== keepTokens
					? undefined
					: this.options.prefire.take(entries());
			// 摘要生成期间的流式增量：prefire 命中或扩展接管时无增量（后台预热不重发）。
			const result =
				extensionResult?.compaction ??
				prefired ??
				(await this.options.generateCompaction(preparation, summaryModel.model, apiKey, undefined, signal, {
					onSummaryDelta: (text) => input.reportObservation({ type: "compaction.delta", text, source: "agent" }),
				}));
			signal.throwIfAborted();
			const record = createCodingAgentCompactionRecord(
				result,
				compactionReason,
				extensionResult?.compaction !== undefined,
				this.options.recordFactory,
			);
			const compactedHistory = projectCompactedHistory(
				input.document,
				input.sessionId,
				input.turnId,
				record,
				pinnedContext,
			);
			const messages = applyPinnedModelContext(
				assemblePreparedMessages(
					compactedHistory,
					input,
					reason,
					compactionReason,
					input.triggeringAssistantMessage,
				),
				pinnedContext,
			);
			const compactedEstimate = estimateContextTokens(messages).tokens;
			this.options.recordEstimatedTokens(compactedEstimate);
			this.lastAutoCompaction = { turnId: input.turnId, estimateAfter: compactedEstimate };
			this.lastKeepPlan = { keepTokens: compactionSettings.keepRecentTokens, tokensAfter: compactedEstimate };
			return { messages, estimatedTokens: compactedEstimate, compaction: record };
		} catch (error) {
			this.options.circuitBreaker.recordFailure();
			await input.reportObservation({
				type: "compaction.end",
				success: false,
				reason: compactionReason,
				errorMessage: error instanceof Error ? error.message : String(error),
				failure: runtimeFailureFromError(error, { origin: "provider", code: "COMPACTION_FAILED" }),
				source: "agent",
			});
			return unchanged(callMessages, assembledTokens);
		}
	}
}

function unchanged(messages: PreparedContext["messages"], estimatedTokens: number): PreparedContext {
	return { messages, estimatedTokens };
}
