export interface UsageCost {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	total: number;
}

/**
 * Cache token detail that the provider reported for one completed model call.
 *
 * This describes observability, not whether the request hit a cache. A reported
 * zero is a real miss; `unavailable` means that no hit-rate conclusion can be
 * drawn from the normalized zero values.
 */
export type CacheUsageReporting = "unavailable" | "read-only" | "read-write";

export type PromptCachePrefixStatus = "initial" | "extended" | "changed" | "unknown";

export type PromptCacheChangedSegment = "stable-system" | "volatile-system" | "tools" | "messages";

export type PromptCacheDefinitionChangeKind = "added" | "removed" | "changed" | "reordered";

export interface PromptCacheSystemPromptBlockFingerprint {
	id: string;
	hash: string;
	charCount: number;
	cacheability: "stable" | "volatile";
}

export interface PromptCacheToolFingerprint {
	name: string;
	hash: string;
}

export interface PromptCacheDefinitionChange {
	id: string;
	change: PromptCacheDefinitionChangeKind;
}

/**
 * Privacy-safe fingerprints for the provider-facing prompt prefix.
 *
 * The hashes are intentionally computed from the normalized request shape and
 * never contain prompt text. They explain why a cache prefix changed without
 * turning usage records into raw prompt snapshots.
 */
export interface PromptCacheDiagnostics {
	/** Hash of stable system prefix + tools + all messages except the current tail message. */
	cachePrefixHash: string;
	/** Hash of the system prompt portion declared stable by the caller. */
	stableSystemPromptHash: string;
	/** Hash of the system prompt portion after the stable boundary. */
	volatileSystemPromptHash: string;
	/** Hash of provider-neutral tool definitions, preserving model order. */
	toolsHash: string;
	/** Hash of the message history before the current user/tool tail. */
	historyPrefixHash: string;
	/** Hash of every provider-neutral message in this request. */
	requestMessagesHash?: string;
	/** Message count covered by `requestMessagesHash`. */
	requestMessageCount?: number;
	/** Whether stable cache segments and prior messages remain compatible with the previous request. */
	prefixStatus?: PromptCachePrefixStatus;
	/** Segments that changed relative to the previous diagnosed request. */
	changedSegments?: PromptCacheChangedSegment[];
	/** Per-block fingerprints; no prompt text is retained. */
	systemPromptBlocks?: PromptCacheSystemPromptBlockFingerprint[];
	/** Per-tool fingerprints; schemas and descriptions are not retained. */
	toolDefinitions?: PromptCacheToolFingerprint[];
	/** Exact system-prompt block changes when both requests expose block layout. */
	changedSystemPromptBlocks?: PromptCacheDefinitionChange[];
	/** Exact tool definition changes when both requests expose tool fingerprints. */
	changedTools?: PromptCacheDefinitionChange[];
	stableSystemPromptLength: number;
	volatileSystemPromptLength: number;
	historyPrefixMessages: number;
	toolCount: number;
}

export interface Usage {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	totalTokens: number;
	/** Missing on historical records and treated as `unavailable`. */
	cacheUsageReporting?: CacheUsageReporting;
	/** Optional privacy-safe request-prefix diagnostics for this model call. */
	promptCache?: PromptCacheDiagnostics;
	cost: UsageCost;
}

export interface PromptCacheUsageLike {
	input: number;
	cacheRead: number;
	cacheWrite: number;
	cacheUsageReporting?: CacheUsageReporting;
}

export interface PromptCacheMetrics {
	/** All prompt tokens under Astravia's disjoint input/read/write accounting. */
	promptTokens: number;
	/** Whether cache reads are observable for this usage record. */
	readObserved: boolean;
	/** Whether cache writes are observable for this usage record. */
	writeObserved: boolean;
	/** Cache-read share of prompt tokens, or null when reads are unavailable. */
	tokenHitRate: number | null;
	/** Cache-write share of prompt tokens, or null when writes are unavailable. */
	writeRate: number | null;
}

export interface PromptCacheUsageSummary {
	calls: number;
	readObservedCalls: number;
	writeObservedCalls: number;
	hitCalls: number;
	promptTokens: number;
	readObservedPromptTokens: number;
	writeObservedPromptTokens: number;
	cacheReadTokens: number;
	cacheWriteTokens: number;
	tokenHitRate: number | null;
	requestHitRate: number | null;
	readCallCoverage: number | null;
	readTokenCoverage: number | null;
	writeRate: number | null;
	writeCallCoverage: number | null;
}

/**
 * Calculates provider-neutral prompt-cache metrics from Astravia usage semantics.
 * `input`, `cacheRead`, and `cacheWrite` are disjoint, so all three form the
 * prompt-token denominator. Output tokens never participate in cache rates.
 */
export function calculatePromptCacheMetrics(usage: PromptCacheUsageLike): PromptCacheMetrics {
	const promptTokens = usage.input + usage.cacheRead + usage.cacheWrite;
	const readObserved = usage.cacheUsageReporting === "read-only" || usage.cacheUsageReporting === "read-write";
	const writeObserved = usage.cacheUsageReporting === "read-write";
	return {
		promptTokens,
		readObserved,
		writeObserved,
		tokenHitRate: readObserved && promptTokens > 0 ? usage.cacheRead / promptTokens : null,
		writeRate: writeObserved && promptTokens > 0 ? usage.cacheWrite / promptTokens : null,
	};
}

export interface MeteredCallLike {
	readonly usage: PromptCacheUsageLike & { readonly output: number };
	readonly content: readonly unknown[];
}

/**
 * 判断一次已完成调用上报的用量是否真的计量了本次提示词。
 *
 * 部分网关会在同一回合的后续工具调用上附带占位用量：提示词 token 为零，或回复明明有内容
 * 却报告零输出（常见的是只报一个缓存命中 token）。这种用量不能代表上下文规模，调用方应
 * 沿用上一次有效计量或估算值，避免上下文圆环骤降与自动压缩时机被带偏。
 */
export function measuresPromptContext(call: MeteredCallLike): boolean {
	if (calculatePromptCacheMetrics(call.usage).promptTokens <= 0) return false;
	return call.usage.output > 0 || call.content.length === 0;
}

/** Aggregates completed calls without treating unavailable cache detail as misses. */
export function aggregatePromptCacheUsage(usages: Iterable<PromptCacheUsageLike>): PromptCacheUsageSummary {
	let calls = 0;
	let readObservedCalls = 0;
	let writeObservedCalls = 0;
	let hitCalls = 0;
	let promptTokens = 0;
	let readObservedPromptTokens = 0;
	let writeObservedPromptTokens = 0;
	let cacheReadTokens = 0;
	let cacheWriteTokens = 0;

	for (const usage of usages) {
		const metrics = calculatePromptCacheMetrics(usage);
		calls += 1;
		promptTokens += metrics.promptTokens;
		if (metrics.readObserved) {
			readObservedCalls += 1;
			readObservedPromptTokens += metrics.promptTokens;
			cacheReadTokens += usage.cacheRead;
			if (usage.cacheRead > 0) hitCalls += 1;
		}
		if (metrics.writeObserved) {
			writeObservedCalls += 1;
			writeObservedPromptTokens += metrics.promptTokens;
			cacheWriteTokens += usage.cacheWrite;
		}
	}

	return {
		calls,
		readObservedCalls,
		writeObservedCalls,
		hitCalls,
		promptTokens,
		readObservedPromptTokens,
		writeObservedPromptTokens,
		cacheReadTokens,
		cacheWriteTokens,
		tokenHitRate: ratio(cacheReadTokens, readObservedPromptTokens),
		requestHitRate: ratio(hitCalls, readObservedCalls),
		readCallCoverage: ratio(readObservedCalls, calls),
		readTokenCoverage: ratio(readObservedPromptTokens, promptTokens),
		writeRate: ratio(cacheWriteTokens, writeObservedPromptTokens),
		writeCallCoverage: ratio(writeObservedCalls, calls),
	};
}

function ratio(numerator: number, denominator: number): number | null {
	return denominator > 0 ? numerator / denominator : null;
}
