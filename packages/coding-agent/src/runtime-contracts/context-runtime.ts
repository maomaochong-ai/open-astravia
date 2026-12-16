import type { AgentMessage } from "@astravia/agent-core";
import type { Api, AssistantMessage, Message, Model } from "@astravia/ai";
import type { EcosystemHookRuntime } from "@astravia/ecosystem-adapter/hooks";
import type {
	ContextCompositionReport,
	RuntimeDocumentParticipant,
	RuntimeObservationPublisher,
} from "@astravia/runtime-core";
import type {
	ContextCompositionPublisher,
	ContextStrategy,
	ContextSummaryStrategy,
	ManualContextCompactionRuntime,
	ManualContextCompactionStrategy,
	ModelCallContextTransformer,
	RuntimeSnapshotAcquireContext,
	SessionContextRecord,
	TurnObserver,
} from "@astravia/runtime-core/kernel";
import type {
	CompactionPreparation,
	CompactionResult,
	CompactionSettings,
	CompactionSummaryGenerationOptions,
} from "../compaction/index.js";
import type { CompactionWorkStateSnapshot } from "../compaction/work-state-recovery.js";
import type { CodingAgentMemoryCompactionPolicy } from "../memory/index.js";
import type { CodingAgentCompactionEntry, CodingAgentSessionEntry } from "../sessions/index.js";

export type ContextHookRuntime = Pick<EcosystemHookRuntime, "markSessionStart" | "runPostCompact" | "runPreCompact">;

export interface CodingAgentModelCallFailureRecoveryInput {
	readonly messages: readonly Message[];
	readonly assistantMessage: AssistantMessage;
	readonly recoveryAttempt: number;
}

export interface CodingAgentModelCallFailureRecoveryResult {
	readonly messages: readonly Message[];
}

export interface CodingAgentModelCallFailureRecovery {
	recover(
		input: CodingAgentModelCallFailureRecoveryInput,
		signal: AbortSignal,
	): Promise<CodingAgentModelCallFailureRecoveryResult | undefined>;
}

export type CodingAgentPinnedConversationProjection = {
	readonly entryId: string;
	readonly kind: "omit-entry" | "omit-assistant-text";
};

/** Immutable, host-provided prefix captured with the Turn generation. */
export interface CodingAgentPinnedModelContext {
	readonly id: string;
	readonly records: readonly SessionContextRecord[];
	/** Model-only projections for content already represented by the prefix; storage is unchanged. */
	readonly conversationProjections?: readonly CodingAgentPinnedConversationProjection[];
}

export type CodingAgentPinnedModelContextBinder = (
	context: RuntimeSnapshotAcquireContext,
) => CodingAgentPinnedModelContext | undefined | Promise<CodingAgentPinnedModelContext | undefined>;

export interface CodingAgentContextRuntimeOptions {
	readonly hookRuntime: ContextHookRuntime;
	readonly resolveApiKey: (model: Model<Api>) => Promise<string | undefined> | string | undefined;
	/**
	 * 压缩摘要模型分级（可选）：宿主注入「主模型 → 摘要模型」解析，摘要生成
	 * 换绑到轻量模型；未注入/返回 undefined 跟随主模型。换绑后 credential 按
	 * 摘要模型自己的 provider 解析（见 summary-model.ts）。
	 */
	readonly resolveSummaryModel?: (primary: Model<Api>) => Model<Api> | undefined | Promise<Model<Api> | undefined>;
	readonly resolveSettings?: () => CompactionSettings;
	/**
	 * G4 召回指针：本会话是否注入了 recallReader（recall 工具可用）。true 时压缩摘要尾部
	 * 追加 RECALL_POINTER。由 composition 按 sessionOptions.recallReader 是否存在决定。
	 */
	readonly recallAvailable?: boolean;
	/** The model a call is actually sent to; compaction decisions follow it rather than the Session's snapshot. */
	readonly resolveModelForCall?: (model: Model<Api>) => Model<Api>;
	readonly generateCompaction?: (
		preparation: CompactionPreparation,
		model: Model<Api>,
		apiKey: string,
		customInstructions: string | undefined,
		signal: AbortSignal,
		generationOptions?: CompactionSummaryGenerationOptions,
	) => Promise<CompactionResult>;
	readonly extensionRuntime?: CodingAgentCompactionExtensionRuntime;
	readonly memoryRollover?: CodingAgentMemoryCompactionPolicy;
	readonly transformAgentContext?: (
		messages: readonly AgentMessage[],
		signal: AbortSignal,
	) => Promise<readonly AgentMessage[]>;
	readonly bindTransformAgentContext?: (context: RuntimeSnapshotAcquireContext) => {
		transform(messages: readonly AgentMessage[], signal: AbortSignal): Promise<readonly AgentMessage[]>;
		release(): Promise<void> | void;
	};
	readonly bindPinnedModelContext?: CodingAgentPinnedModelContextBinder;
	readonly failureRecovery?: CodingAgentModelCallFailureRecovery;
	readonly now?: () => number;
	readonly readCompactionWorkState?: () => CompactionWorkStateSnapshot;
	/** Receives privacy-safe Context/Compaction diagnostics; failures are isolated by the publisher. */
	readonly observationPublisher?: RuntimeObservationPublisher;
}

export interface CodingAgentContextUsage {
	readonly tokens: number;
	readonly contextWindow: number;
	readonly percent: number;
	/**
	 * 自动压缩的触发线（token）。它取 `max(窗口 - 预留, 窗口 × (1 - 最小空闲比例))`，与
	 * `shouldCompact` 同一个口径；宿主用它让环形指示的「变红」与真正压缩的时刻一致，
	 * 否则大窗口模型会在红色区间里停留很久却什么都不发生。
	 */
	readonly thresholdTokens: number;
	readonly composition?: ContextCompositionReport;
}

export type CodingAgentBoundContextRuntime = Omit<ContextStrategy, "bindForTurn" | "releaseTurnBinding"> &
	Omit<ContextSummaryStrategy, "bindForTurn" | "releaseTurnBinding"> &
	Omit<ManualContextCompactionStrategy, "bindForTurn" | "releaseTurnBinding"> &
	Omit<ModelCallContextTransformer, "bindForTurn" | "releaseTurnBinding"> & {
		releaseTurnBinding?(): Promise<void> | void;
	};

/** Session-local Coding Agent context capability consumed through Runtime Core ports. */
export type CodingAgentContextRuntime = Omit<ContextStrategy, "bindForTurn" | "releaseTurnBinding"> &
	Omit<ContextSummaryStrategy, "bindForTurn" | "releaseTurnBinding"> &
	Omit<ManualContextCompactionRuntime, "bindForTurn" | "releaseTurnBinding"> &
	Omit<ModelCallContextTransformer, "bindForTurn" | "releaseTurnBinding"> &
	TurnObserver &
	ContextCompositionPublisher &
	RuntimeDocumentParticipant & {
		readonly id: string;
		bindForTurn?(
			context: RuntimeSnapshotAcquireContext,
		): Promise<CodingAgentBoundContextRuntime> | CodingAgentBoundContextRuntime;
		releaseTurnBinding?(): Promise<void> | void;
		readUsage(contextWindow: number): CodingAgentContextUsage;
		dispose(): void;
	};

export type CodingAgentContextRuntimeFactory = (options: CodingAgentContextRuntimeOptions) => CodingAgentContextRuntime;

export interface CodingAgentCompactionExtensionRuntime {
	bindForTurn?(
		context: RuntimeSnapshotAcquireContext,
	): CodingAgentCompactionExtensionRuntime | Promise<CodingAgentCompactionExtensionRuntime>;
	releaseTurnBinding?(): Promise<void> | void;
	beforeCompaction(input: {
		readonly preparation: CompactionPreparation;
		readonly branchEntries: readonly CodingAgentSessionEntry[];
		readonly customInstructions?: string;
		readonly signal: AbortSignal;
	}): Promise<
		| {
				readonly cancel?: boolean;
				readonly compaction?: CompactionResult;
		  }
		| undefined
	>;
	afterCompaction(input: {
		readonly compactionEntry: CodingAgentCompactionEntry;
		readonly fromExtension: boolean;
	}): Promise<void>;
}

export interface CodingAgentCompactionRuntimeOptions {
	readonly resolveSettings?: () => CompactionSettings;
	readonly generateCompaction?: (
		preparation: CompactionPreparation,
		model: Model<Api>,
		apiKey: string,
		customInstructions: string | undefined,
		signal: AbortSignal,
		generationOptions?: CompactionSummaryGenerationOptions,
	) => Promise<CompactionResult>;
}
