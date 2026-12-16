import type { Message } from "@astravia/ai";
import {
	type ContextCompactionEligibility,
	type ContextCompositionReport,
	RuntimeContextUsageTracker,
} from "@astravia/runtime-core";
import {
	type ConversationDocument,
	type ConversationDocumentEntry,
	selectConversationDocumentModelMessages,
} from "@astravia/runtime-core/conversation";
import {
	ConsecutiveFailureCircuitBreaker,
	type ContextCompactionRecord,
	type ContextCompositionPublisher,
	type ContextPreparationInput,
	type ContextStrategy,
	type ContextSummaryInput,
	type ContextSummaryResult,
	type ContextSummaryStrategy,
	type ConversationContinuationResult,
	type ManualContextCompactionInput,
	type ManualContextCompactionRuntime,
	type ModelCallContextTransformationInput,
	type ModelCallContextTransformer,
	type PreparedContext,
	type RuntimeSnapshotAcquireContext,
	type StoredSessionEvent,
	type TurnObserver,
} from "@astravia/runtime-core/kernel";
import type {
	CodingAgentBoundContextRuntime,
	CodingAgentCompactionExtensionRuntime,
	CodingAgentContextRuntime as CodingAgentContextRuntimeContract,
	CodingAgentContextRuntimeOptions,
	CodingAgentContextUsage,
	CodingAgentPinnedModelContext,
} from "../../runtime-contracts/index.js";
import {
	type CompactionSettings,
	compact,
	DEFAULT_COMPACTION_SETTINGS,
	estimateContextTokens,
	getCompactThreshold,
	prepareCompaction,
} from "../index.js";
import { CodingAgentAutomaticCompactionStrategy } from "./automatic-compaction-strategy.js";
import { CodingAgentCompactionCommitLifecycle } from "./compaction-commit-lifecycle.js";
import { CompactionPrefireCache } from "./compaction-prefire-cache.js";
import { CodingAgentContextSummaryStrategy } from "./context-summary-strategy.js";
import { isRuntimeMessage, toCompactionSessionEntries } from "./conversation-compaction-projection.js";
import { CodingAgentImageRequestFailureRecovery } from "./image-request-failure-recovery.js";
import { CodingAgentManualCompactionStrategy } from "./manual-compaction-strategy.js";
import { projectModelCallContext } from "./model-call-context-projection.js";
import { requireCodingAgentPinnedModelContext } from "./pinned-model-context-projection.js";

/**
 * Session-local facade that binds one immutable Turn generation and delegates Coding compaction responsibilities.
 * Runtime Core remains the owner of cancellation, persistence, continuation transactions and Session controls.
 */
export class DefaultCodingAgentContextRuntime
	implements
		CodingAgentContextRuntimeContract,
		ContextStrategy,
		ContextSummaryStrategy,
		ManualContextCompactionRuntime,
		ModelCallContextTransformer,
		TurnObserver,
		ContextCompositionPublisher
{
	readonly id = "coding-agent.context-runtime";
	private readonly resolveSettings: () => CompactionSettings;
	private readonly extensionRuntime: CodingAgentCompactionExtensionRuntime | undefined;
	private readonly now: () => number;
	private readonly usage: RuntimeContextUsageTracker;
	private readonly prefire: CompactionPrefireCache;
	private readonly automaticCompaction: CodingAgentAutomaticCompactionStrategy;
	private readonly manualCompaction: CodingAgentManualCompactionStrategy;
	private readonly contextSummary: CodingAgentContextSummaryStrategy;
	private readonly commitLifecycle: CodingAgentCompactionCommitLifecycle;
	private pressureFloor = 0;
	private autoCompactionEnabledOverride: boolean | undefined;
	/**
	 * 压缩资格只由「分支条目 + activeLeafId + 压缩设置」决定，与触发刷新的事件无关。
	 * `refreshContextState` 在每个非 assistant 事件后都会问一次，而回答它需要把整条
	 * 分支投影成 session entries 并跑一次 `prepareCompaction`（O(历史)）。长会话下这个
	 * 重复计算会占满主进程，故按内容版本缓存；非条目事件不会使缓存失效。
	 */
	private eligibilityCache:
		| {
				readonly entries: readonly ConversationDocumentEntry[];
				readonly revision: number;
				readonly activeLeafId: string | null;
				readonly settings: string;
				readonly value: ContextCompactionEligibility;
		  }
		| undefined;

	constructor(private readonly options: CodingAgentContextRuntimeOptions) {
		this.resolveSettings = options.resolveSettings ?? (() => DEFAULT_COMPACTION_SETTINGS);
		this.extensionRuntime = options.extensionRuntime;
		this.now = options.now ?? Date.now;
		const baseGenerateCompaction: NonNullable<CodingAgentContextRuntimeOptions["generateCompaction"]> =
			options.generateCompaction ??
			((preparation, model, apiKey, customInstructions, signal, generationOptions) =>
				compact(preparation, model, apiKey, customInstructions, signal, generationOptions));
		// 宿主侧策略统一在入口注入，自动/手动/预燃三个策略一次覆盖：
		// - recallAvailable：本会话 recall 工具是否可用 → compact() 决定是否追加 RECALL_POINTER；
		// - summaryLanguage：摘要跟随界面语言而非会话语言（人要在中文界面里读它）。
		// 取 preparation.settings（本次压缩已冻结的快照），而不是另读一次设置，避免同一次压缩用两套值。
		const generateCompaction: NonNullable<CodingAgentContextRuntimeOptions["generateCompaction"]> = (
			preparation,
			model,
			apiKey,
			customInstructions,
			signal,
			generationOptions,
		) =>
			baseGenerateCompaction(preparation, model, apiKey, customInstructions, signal, {
				...generationOptions,
				recallAvailable: options.recallAvailable,
				summaryLanguage: preparation.settings.summaryLanguage,
			});
		const circuitBreaker = new ConsecutiveFailureCircuitBreaker({ now: this.now });
		this.usage = new RuntimeContextUsageTracker({
			estimateDocumentTokens: (document) =>
				estimateContextTokens(selectConversationDocumentModelMessages(document).filter(isRuntimeMessage)).tokens,
		});
		this.prefire = new CompactionPrefireCache({
			resolveApiKey: options.resolveApiKey,
			generateCompaction,
			canAttempt: () => circuitBreaker.canAttempt(),
			observations: options.observationPublisher,
		});
		const recordFactory = {
			now: this.now,
			readCompactionWorkState: options.readCompactionWorkState,
		};
		this.automaticCompaction = new CodingAgentAutomaticCompactionStrategy({
			resolveApiKey: options.resolveApiKey,
			resolveModelForCall: options.resolveModelForCall,
			hookRuntime: options.hookRuntime,
			memoryRollover: options.memoryRollover,
			generateCompaction,
			failureRecovery: options.failureRecovery ?? new CodingAgentImageRequestFailureRecovery(),
			circuitBreaker,
			prefire: this.prefire,
			recordFactory,
			recordEstimatedTokens: (tokens) => this.usage.recordEstimatedTokens(tokens),
		});
		this.manualCompaction = new CodingAgentManualCompactionStrategy({
			resolveApiKey: options.resolveApiKey,
			hookRuntime: options.hookRuntime,
			generateCompaction,
			readSettings: () => this.readSettings(),
			recordFactory,
		});
		this.contextSummary = new CodingAgentContextSummaryStrategy({
			resolveApiKey: options.resolveApiKey,
			generateCompaction,
		});
		this.commitLifecycle = new CodingAgentCompactionCommitLifecycle({
			hookRuntime: options.hookRuntime,
			memoryRollover: options.memoryRollover,
			circuitBreaker,
		});
	}

	initialize(document: ConversationDocument): void {
		this.usage.initialize(document);
	}

	onDocumentChanged(document: ConversationDocument): void {
		this.usage.onDocumentChanged(document);
	}

	async bindForTurn(context: RuntimeSnapshotAcquireContext): Promise<CodingAgentBoundContextRuntime> {
		context.signal.throwIfAborted();
		const settings = Object.freeze({ ...this.readSettings() });
		const projectionTimeBoundary = this.now();
		const pinnedSource = this.options.bindPinnedModelContext?.(context);
		const pinnedCapture =
			pinnedSource && "then" in pinnedSource
				? pinnedSource.then(requireCodingAgentPinnedModelContext)
				: requireCodingAgentPinnedModelContext(pinnedSource);
		// Every contributor captures before the first await; failures settle before releasing acquired resources.
		const [pinnedResult, extensionResult, transformResult] = await Promise.allSettled([
			pinnedCapture,
			(async () => (await this.extensionRuntime?.bindForTurn?.(context)) ?? this.extensionRuntime)(),
			(async () => this.options.bindTransformAgentContext?.(context))(),
		]);
		const pinnedContext = pinnedResult.status === "fulfilled" ? pinnedResult.value : undefined;
		const extensionRuntime = extensionResult.status === "fulfilled" ? extensionResult.value : undefined;
		const transformBinding = transformResult.status === "fulfilled" ? transformResult.value : undefined;
		let released = false;
		const release = async () => {
			if (released) return;
			released = true;
			const results = await Promise.allSettled([
				Promise.resolve().then(() => extensionRuntime?.releaseTurnBinding?.()),
				Promise.resolve().then(() => transformBinding?.release()),
			]);
			const errors = results
				.filter((result): result is PromiseRejectedResult => result.status === "rejected")
				.map(({ reason }) => reason);
			if (errors.length > 0) throw new AggregateError(errors, "Failed to release Turn-bound context resources");
		};
		try {
			const failures = [pinnedResult, extensionResult, transformResult]
				.filter((result): result is PromiseRejectedResult => result.status === "rejected")
				.map(({ reason }) => reason);
			if (failures.length > 0)
				throw failures.length === 1 ? failures[0] : new AggregateError(failures, "Failed to bind Turn context");
			context.signal.throwIfAborted();
		} catch (error) {
			try {
				await release();
			} catch (cleanupError) {
				throw new AggregateError([error, cleanupError], "Failed to bind and release Turn context");
			}
			throw error;
		}
		return {
			summarizeContext: (input, signal) => this.contextSummary.summarize(input, signal, settings),
			compactManual: (input, signal) =>
				this.manualCompaction.compact(input, signal, extensionRuntime, pinnedContext, settings),
			onManualCompactionCommitted: (record, _input, signal, document) => {
				this.beginContextEpoch();
				return this.commitLifecycle.onManualCommitted(record, signal, document, extensionRuntime);
			},
			prepare: (input, signal) =>
				this.automaticCompaction.prepare(input, signal, settings, extensionRuntime, pinnedContext),
			onCompactionCommitted: async (record, _input, signal, document) => {
				this.beginContextEpoch();
				return this.commitLifecycle.onAutomaticCommitted(record, signal, document, extensionRuntime);
			},
			onCompactionContinuationCommitted: (record, _input, result, signal) => {
				this.beginContextEpoch();
				return this.commitLifecycle.onContinuationCommitted(record, signal, result.seedDocument, extensionRuntime);
			},
			onCompactionContinuationFailed: async () => this.commitLifecycle.onContinuationFailed(),
			transform: (input, signal) =>
				this.transformWith(
					input,
					signal,
					transformBinding?.transform ?? this.options.transformAgentContext,
					projectionTimeBoundary,
					pinnedContext,
				),
			releaseTurnBinding: release,
		};
	}

	summarizeContext(input: ContextSummaryInput, signal: AbortSignal): Promise<ContextSummaryResult> {
		return this.contextSummary.summarize(input, signal, this.readSettings());
	}

	prepare(input: ContextPreparationInput, signal: AbortSignal): Promise<PreparedContext> {
		return this.automaticCompaction.prepare(input, signal, this.readSettings(), this.extensionRuntime);
	}

	async onCompactionCommitted(
		record: ContextCompactionRecord,
		_input: ContextPreparationInput,
		signal: AbortSignal,
		document?: ConversationDocument,
	) {
		this.beginContextEpoch();
		return this.commitLifecycle.onAutomaticCommitted(record, signal, document, this.extensionRuntime);
	}

	async onCompactionContinuationCommitted(
		record: ContextCompactionRecord,
		_input: ContextPreparationInput,
		result: ConversationContinuationResult,
		signal: AbortSignal,
	) {
		this.beginContextEpoch();
		return this.commitLifecycle.onContinuationCommitted(record, signal, result.seedDocument, this.extensionRuntime);
	}

	async onCompactionContinuationFailed(): Promise<void> {
		this.commitLifecycle.onContinuationFailed();
	}

	compactManual(input: ManualContextCompactionInput, signal: AbortSignal): Promise<ContextCompactionRecord> {
		return this.manualCompaction.compact(input, signal, this.extensionRuntime);
	}

	async onManualCompactionCommitted(
		record: ContextCompactionRecord,
		_input: ManualContextCompactionInput,
		signal: AbortSignal,
		document?: ConversationDocument,
	): Promise<void> {
		this.beginContextEpoch();
		await this.commitLifecycle.onManualCommitted(record, signal, document, this.extensionRuntime);
	}

	readAutoCompactionEnabled(): boolean {
		return this.readSettings().enabled;
	}

	readCompactionEligibility(document: ConversationDocument): ContextCompactionEligibility {
		const settings = this.readSettings();
		const settingsKey = `${settings.enabled}:${settings.reserveTokens}:${settings.minFreePercent}:${settings.keepRecentTokens}`;
		const cached = this.eligibilityCache;
		if (
			cached &&
			cached.entries === document.entries &&
			cached.revision === document.revision &&
			cached.activeLeafId === document.activeLeafId &&
			cached.settings === settingsKey
		) {
			return { ...cached.value };
		}
		const value = computeCompactionEligibility(document, settings);
		this.eligibilityCache = {
			entries: document.entries,
			revision: document.revision,
			activeLeafId: document.activeLeafId,
			settings: settingsKey,
			value,
		};
		return { ...value };
	}

	setAutoCompactionEnabled(enabled: boolean): void {
		this.autoCompactionEnabledOverride = enabled;
	}

	transform(input: ModelCallContextTransformationInput, signal: AbortSignal): Promise<readonly Message[]> {
		return this.transformWith(input, signal, this.options.transformAgentContext);
	}

	async observe(event: StoredSessionEvent, signal: AbortSignal): Promise<void> {
		await this.usage.observe(event, signal);
	}

	readUsage(contextWindow: number): CodingAgentContextUsage {
		return {
			...this.usage.readUsage(contextWindow),
			thresholdTokens: getCompactThreshold(contextWindow, this.readSettings()),
		};
	}

	publishContextComposition(report: ContextCompositionReport): void {
		this.usage.publishContextComposition(report);
	}

	dispose(): void {
		this.prefire.dispose();
	}

	private async transformWith(
		input: ModelCallContextTransformationInput,
		signal: AbortSignal,
		transformAgentContext: CodingAgentContextRuntimeOptions["transformAgentContext"],
		timeBoundary?: number,
		pinnedContext?: CodingAgentPinnedModelContext,
	): Promise<readonly Message[]> {
		const projected = await projectModelCallContext(input, transformAgentContext, signal, {
			timeBoundary,
			pinnedContext,
			pressureFloor: this.pressureFloor,
			resolveModelForCall: this.options.resolveModelForCall,
		});
		this.pressureFloor = projected.pressureFloor;
		this.usage.recordEstimatedTokens(projected.estimatedTokens);
		return projected.messages;
	}

	/**
	 * A committed compaction rewrites the prefix, so the next model call must re-observe pressure
	 * instead of inheriting the floor of the epoch it just replaced. Resetting at the commit rather
	 * than after observing a smaller context keeps the floor latched across the first
	 * post-compaction call, which is the call that would otherwise revert the reduction and break
	 * the prefix once more.
	 */
	private beginContextEpoch(): void {
		this.pressureFloor = 0;
	}

	private readSettings(): CompactionSettings {
		const settings = this.resolveSettings();
		return this.autoCompactionEnabledOverride === undefined
			? settings
			: { ...settings, enabled: this.autoCompactionEnabledOverride };
	}
}

export function createDefaultCodingAgentContextRuntime(
	options: CodingAgentContextRuntimeOptions,
): CodingAgentContextRuntimeContract {
	return new DefaultCodingAgentContextRuntime(options);
}

/**
 * 纯计算：把分支投影成 session entries 并判断能否压缩。调用方负责按文档版本缓存。
 */
function computeCompactionEligibility(
	document: ConversationDocument,
	settings: CompactionSettings,
): ContextCompactionEligibility {
	const entries = toCompactionSessionEntries(document);
	if (!entries.some((entry) => entry.type === "message" || entry.type === "custom_message")) {
		return { status: "ineligible", reason: "no_history" };
	}
	if (entries.at(-1)?.type === "compaction") {
		return { status: "ineligible", reason: "already_compacted" };
	}
	return prepareCompaction(entries, settings)
		? { status: "eligible" }
		: { status: "ineligible", reason: "insufficient_history" };
}
