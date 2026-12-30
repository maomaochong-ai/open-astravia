import type { Message } from "@astravia/ai";
import {
	type ContextCompactionEligibility,
	type ContextCompositionReport,
	RuntimeContextUsageTracker,
} from "@astravia/runtime-core";
import {
	type ConversationDocument,
	type ConversationDocumentEntry,
	conversationDocumentAppendedBranchEntries,
	conversationDocumentModelMessage,
	selectConversationDocumentEntries,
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
import {
	isRuntimeMessage,
	toCompactionSessionEntries,
	toCompactionSessionEntry,
} from "./conversation-compaction-projection.js";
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
	private autoCompactionEnabledOverride: boolean | undefined;
	private modelProjectionCache:
		| {
				readonly document: ConversationDocument;
				readonly messages: readonly Message[];
				readonly estimatedTokens: number;
		  }
		| undefined;
	/**
	 * 压缩资格只由「分支转换后的条目类型/数量/id + activeLeafId + 压缩设置」决定。
	 * `refreshContextState` 在每个非 assistant 事件后都会问一次；长会话下全量转换 +
	 * `prepareCompaction` 是 O(历史)，故沿追加分支增量维护摘要，只在异常 id 时回退全量。
	 */
	private eligibilityProjection: CompactionEligibilityProjection | undefined;
	private fallbackEligibilityCache:
		| {
				readonly projection: CompactionEligibilityProjection;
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
			estimateDocumentTokens: (document) => this.estimateDocumentTokens(document),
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
			onManualCompactionCommitted: (record, _input, signal, document) =>
				this.commitLifecycle.onManualCommitted(record, signal, document, extensionRuntime),
			prepare: (input, signal) =>
				this.automaticCompaction.prepare(input, signal, settings, extensionRuntime, pinnedContext),
			onCompactionCommitted: async (record, _input, signal, document) =>
				this.commitLifecycle.onAutomaticCommitted(record, signal, document, extensionRuntime),
			onCompactionContinuationCommitted: (record, _input, result, signal) =>
				this.commitLifecycle.onContinuationCommitted(record, signal, result.seedDocument, extensionRuntime),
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
		return this.commitLifecycle.onAutomaticCommitted(record, signal, document, this.extensionRuntime);
	}

	async onCompactionContinuationCommitted(
		record: ContextCompactionRecord,
		_input: ContextPreparationInput,
		result: ConversationContinuationResult,
		signal: AbortSignal,
	) {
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
		await this.commitLifecycle.onManualCommitted(record, signal, document, this.extensionRuntime);
	}

	readAutoCompactionEnabled(): boolean {
		return this.readSettings().enabled;
	}

	readCompactionEligibility(document: ConversationDocument): ContextCompactionEligibility {
		const settings = this.readSettings();
		const projection = this.resolveEligibilityProjection(document);
		if (!projection.hasHistory) return { status: "ineligible", reason: "no_history" };
		if (projection.lastType === "compaction") return { status: "ineligible", reason: "already_compacted" };
		if (projection.allIdsTruthy) return { status: "eligible" };
		const settingsKey = `${settings.enabled}:${settings.reserveTokens}:${settings.minFreePercent}:${settings.keepRecentTokens}`;
		const cached = this.fallbackEligibilityCache;
		if (cached && cached.projection === projection && cached.settings === settingsKey) return { ...cached.value };
		const value = computeCompactionEligibility(document, settings);
		this.fallbackEligibilityCache = { projection, settings: settingsKey, value };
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
		});
		this.usage.recordEstimatedTokens(projected.estimatedTokens);
		return projected.messages;
	}

	private estimateDocumentTokens(document: ConversationDocument): number {
		const cached = this.modelProjectionCache;
		if (cached && cached.document === document) return cached.estimatedTokens;
		let messages: readonly Message[] | undefined;
		if (cached) {
			const appended = conversationDocumentAppendedBranchEntries(
				document,
				cached.document.entries,
				cached.document.activeLeafId,
			);
			if (appended && !appended.some((entry) => entry.type === "compaction")) {
				const extra: Message[] = [];
				for (const entry of appended) {
					const message = conversationDocumentModelMessage(entry);
					if (message) extra.push(message);
				}
				if (extra.length === 0) {
					this.modelProjectionCache = {
						document,
						messages: cached.messages,
						estimatedTokens: cached.estimatedTokens,
					};
					return cached.estimatedTokens;
				}
				messages = [...cached.messages, ...extra];
			}
		}
		if (!messages) messages = selectConversationDocumentModelMessages(document);
		const estimatedTokens = estimateContextTokens(messages.filter(isRuntimeMessage)).tokens;
		this.modelProjectionCache = { document, messages, estimatedTokens };
		return estimatedTokens;
	}

	private resolveEligibilityProjection(document: ConversationDocument): CompactionEligibilityProjection {
		const previous = this.eligibilityProjection;
		if (previous && previous.entries === document.entries && previous.activeLeafId === document.activeLeafId) {
			return previous;
		}
		if (previous) {
			const appended = conversationDocumentAppendedBranchEntries(document, previous.entries, previous.activeLeafId);
			if (appended) {
				let hasHistory = previous.hasHistory;
				let lastType = previous.lastType;
				let allIdsTruthy = previous.allIdsTruthy;
				for (const entry of appended) {
					const converted = toCompactionSessionEntry(entry);
					if (!converted) continue;
					if (converted.type === "message" || converted.type === "custom_message") hasHistory = true;
					lastType = converted.type;
					if (!converted.id) allIdsTruthy = false;
				}
				return this.storeEligibilityProjection(document, { hasHistory, lastType, allIdsTruthy });
			}
		}
		let hasHistory = false;
		let lastType: CompactionSessionEntryType | undefined;
		let allIdsTruthy = true;
		for (const entry of selectConversationDocumentEntries(document)) {
			const converted = toCompactionSessionEntry(entry);
			if (!converted) continue;
			if (converted.type === "message" || converted.type === "custom_message") hasHistory = true;
			lastType = converted.type;
			if (!converted.id) allIdsTruthy = false;
		}
		return this.storeEligibilityProjection(document, { hasHistory, lastType, allIdsTruthy });
	}

	private storeEligibilityProjection(
		document: ConversationDocument,
		state: Omit<CompactionEligibilityProjection, "entries" | "activeLeafId">,
	): CompactionEligibilityProjection {
		const projection: CompactionEligibilityProjection = {
			entries: document.entries,
			activeLeafId: document.activeLeafId,
			...state,
		};
		this.eligibilityProjection = projection;
		return projection;
	}

	private readSettings(): CompactionSettings {
		const settings = this.resolveSettings();
		return this.autoCompactionEnabledOverride === undefined
			? settings
			: { ...settings, enabled: this.autoCompactionEnabledOverride };
	}
}

type CompactionSessionEntryType = NonNullable<ReturnType<typeof toCompactionSessionEntry>>["type"];

interface CompactionEligibilityProjection {
	readonly entries: readonly ConversationDocumentEntry[];
	readonly activeLeafId: string | null;
	readonly hasHistory: boolean;
	readonly lastType: CompactionSessionEntryType | undefined;
	readonly allIdsTruthy: boolean;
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
