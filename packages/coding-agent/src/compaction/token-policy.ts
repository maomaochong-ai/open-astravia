import type { AgentMessage } from "@astravia/agent-core";
import { type AssistantMessage, measuresPromptContext, type Usage } from "@astravia/ai";
import { memoizeMessageMeasure } from "../model-context/message-measure.js";
import { COMPACTION_SUMMARY_PREFIX } from "../model-context/message-types.js";
import type { CompactionHistoryEntry, CompactionSettings } from "./contracts.js";

export function calculateContextTokens(usage: Usage): number {
	return usage.totalTokens || usage.input + usage.output + usage.cacheRead + usage.cacheWrite;
}

/** Gateways may attach placeholder usage to a call; such usage says nothing about the context size. */
function getAssistantUsage(message: AgentMessage): Usage | undefined {
	if (message.role !== "assistant" || !("usage" in message)) return undefined;
	const assistantMessage = message as AssistantMessage;
	if (assistantMessage.stopReason === "aborted" || assistantMessage.stopReason === "error") return undefined;
	return measuresPromptContext(assistantMessage) ? assistantMessage.usage : undefined;
}

export function getLastAssistantUsage(entries: readonly CompactionHistoryEntry[]): Usage | undefined {
	for (let index = entries.length - 1; index >= 0; index--) {
		const entry = entries[index];
		if (entry.type !== "message") continue;
		const usage = getAssistantUsage(entry.message);
		if (usage) return usage;
	}
	return undefined;
}

export interface ContextUsageEstimate {
	readonly tokens: number;
	readonly usageTokens: number;
	readonly trailingTokens: number;
	readonly lastUsageIndex: number | null;
}

/**
 * Usage measured before the latest compaction covers the whole pre-compaction context, even when
 * the reporting assistant message survived in the kept tail, so it cannot describe the context now.
 */
function getLastAssistantUsageInfo(
	messages: readonly AgentMessage[],
): { readonly usage: Usage; readonly index: number } | undefined {
	const compactedAt = latestCompactionSummaryTimestamp(messages);
	for (let index = messages.length - 1; index >= 0; index--) {
		const message = messages[index];
		const usage = getAssistantUsage(message);
		if (!usage) continue;
		return compactedAt !== undefined && message.timestamp < compactedAt ? undefined : { usage, index };
	}
	return undefined;
}

function latestCompactionSummaryTimestamp(messages: readonly AgentMessage[]): number | undefined {
	let latest: number | undefined;
	for (const message of messages) {
		if (isCompactionSummary(message) && (latest === undefined || message.timestamp > latest)) {
			latest = message.timestamp;
		}
	}
	return latest;
}

function isCompactionSummary(message: AgentMessage): boolean {
	if (message.role === "compactionSummary") return true;
	if (message.role !== "user") return false;
	const first = typeof message.content === "string" ? message.content : message.content[0];
	const text = typeof first === "string" ? first : first?.type === "text" ? first.text : undefined;
	return text?.startsWith(COMPACTION_SUMMARY_PREFIX) === true;
}

/**
 * Estimate the tokens a provider will see on the next request.
 *
 * The last assistant usage is the authoritative anchor: `usage.totalTokens` counts the entire
 * provider prompt (system prompt, tool schemas, cached prefix and messages) plus the completion,
 * so adding a literal per-message estimate of that same prefix would count it twice and inflate
 * every long session past the compaction threshold. Without an anchor (a session with no
 * completed assistant turn yet) the estimate falls back to literal text counting.
 */
export function estimateContextTokens(messages: readonly AgentMessage[]): ContextUsageEstimate {
	const usageInfo = getLastAssistantUsageInfo(messages);
	if (!usageInfo) {
		const tokens = messages.reduce((total, message) => total + estimateTokens(message), 0);
		return { tokens, usageTokens: 0, trailingTokens: tokens, lastUsageIndex: null };
	}

	const usageTokens = calculateContextTokens(usageInfo.usage);
	let trailingTokens = 0;
	for (let index = usageInfo.index + 1; index < messages.length; index++) {
		trailingTokens += estimateTokens(messages[index]);
	}
	return {
		tokens: usageTokens + trailingTokens,
		usageTokens,
		trailingTokens,
		lastUsageIndex: usageInfo.index,
	};
}

export function getCompactThreshold(contextWindow: number, settings: CompactionSettings): number {
	const fixedThreshold = contextWindow - settings.reserveTokens;
	const percentThreshold = contextWindow * (1 - settings.minFreePercent / 100);
	return Math.max(fixedThreshold, percentThreshold);
}

export function shouldCompact(contextTokens: number, contextWindow: number, settings: CompactionSettings): boolean {
	if (!settings.enabled) return false;
	return contextTokens > getCompactThreshold(contextWindow, settings);
}

/**
 * 压缩后必须空出来的可增长空间（占上下文窗口比例）。
 *
 * 少了这块余量，压缩完的上下文仍贴着阈值：再聊一两条消息就又越线，于是每轮
 * 都压一次、每次都停在阈值附近——用户看到的就是「压缩比例一直在阈值左右徘徊」。
 */
export const COMPACTION_HEADROOM_PERCENT = 15;

/**
 * 保留段上限（占上下文窗口比例）。
 *
 * `keepRecentTokens` 是绝对值，对 32k / 64k 这类小窗口来说 20k 已经吃掉阈值的一半以上，
 * 压缩后必然贴着阈值。保留段随窗口缩放，长窗口维持配置值不变。
 */
export const KEEP_RECENT_WINDOW_CAP_PERCENT = 20;

/** 保留段下限：再往下削就只剩系统提示与摘要，压缩换不回任何上下文空间。 */
export const COMPACTION_KEEP_TOKENS_FLOOR = 2_000;

/**
 * 下限最多能占窗口的百分比。
 *
 * 下限是「别把尾巴削得没用」的绝对值，但它对 1k / 2k 窗口等于「整窗都留」：
 * 阈值越过了，切点却只能退回整段历史，压缩一次也压不动——用户看到的是
 * 「上下文一直涨、压缩从不发生」，直到 provider 报溢出。占窗口过大时退回
 * 纯比例口径，让这类小窗口至少还能压缩。
 */
export const KEEP_FLOOR_MAX_WINDOW_PERCENT = 30;

export interface CompactionKeepPlanInput {
	readonly contextWindow: number;
	readonly settings: CompactionSettings;
	/** 上一次压缩使用的保留预算；无历史时留空。 */
	readonly previousKeepTokens?: number;
	/** 上一次压缩后估算出的上下文大小（消息口径）；无历史时留空。 */
	readonly previousTokensAfterCompaction?: number;
}

/**
 * 决定这次压缩保留多少尾部 token。
 *
 * 两步：先按窗口算出「压缩后应落在哪」的目标线，再把上一次的实测结果反馈进来——
 * 上次压完仍高于目标线时，按超出量等额收回保留预算。等额而不是按比例收缩，是为了
 * 一步收敛：比例控制会在目标线附近来回振荡，正是要消掉的行为。
 */
export function planCompactionKeepTokens(input: CompactionKeepPlanInput): number {
	const { contextWindow, settings } = input;
	if (!Number.isFinite(contextWindow) || contextWindow <= 0)
		// 同样尊重显式的 0：窗口长度拿不到时退回配置值，而不是借下限把 0 抬成一段。
		return settings.keepRecentTokens <= 0
			? Math.max(0, settings.keepRecentTokens)
			: Math.max(COMPACTION_KEEP_TOKENS_FLOOR, settings.keepRecentTokens);

	const threshold = getCompactThreshold(contextWindow, settings);
	const target = threshold - (contextWindow * COMPACTION_HEADROOM_PERCENT) / 100;
	const windowCap = (contextWindow * KEEP_RECENT_WINDOW_CAP_PERCENT) / 100;
	const base = Math.min(settings.keepRecentTokens, windowCap, Math.max(threshold, 0));

	const previousKeep = input.previousKeepTokens;
	const previousAfter = input.previousTokensAfterCompaction;
	const budget =
		previousKeep === undefined || previousAfter === undefined || previousAfter <= target
			? base
			: previousKeep - (previousAfter - target);

	// 下限只在「配置要求留一段」时生效。`keepRecentTokens: 0` 是明确的「压缩后只留最近一步」，
	// 抬回 2000 会直接改写这个语义，压缩也就不再压到目标线。
	const keepFloor =
		settings.keepRecentTokens <= 0
			? 0
			: (COMPACTION_KEEP_TOKENS_FLOOR * 100) / contextWindow <= KEEP_FLOOR_MAX_WINDOW_PERCENT
				? COMPACTION_KEEP_TOKENS_FLOOR
				: 0;
	return Math.max(keepFloor, Math.floor(Math.min(base, budget)));
}

/**
 * Conservatively estimate text tokens by script: ASCII follows chars/4, CJK and other
 * wide scripts (U+2E80 and up) count one token per code unit, and remaining non-ASCII
 * text counts half a token. Plain chars/4 undercounts Chinese by 3-4x, which lets a
 * single tool batch jump past the compaction threshold straight into a provider overflow.
 */
export function estimateTextTokens(text: string): number {
	let ascii = 0;
	let wide = 0;
	let other = 0;
	for (let index = 0; index < text.length; index++) {
		const code = text.charCodeAt(index);
		if (code < 0x80) ascii += 1;
		else if (code >= 0x2e80) wide += 1;
		else other += 1;
	}
	return ascii / 4 + wide + other / 2;
}

const IMAGE_TOKENS = 1200;

/** Conservatively estimate a message's tokens; see estimateTextTokens for the text policy. */
export const estimateTokens: (message: AgentMessage) => number = memoizeMessageMeasure(measureTokens);

function measureTokens(message: AgentMessage): number {
	let tokens = 0;
	switch (message.role) {
		case "user": {
			const content = (message as { content: string | Array<{ type: string; text?: string }> }).content;
			if (typeof content === "string") {
				tokens = estimateTextTokens(content);
			} else {
				for (const block of content) {
					if (block.type === "text" && block.text) tokens += estimateTextTokens(block.text);
				}
			}
			return Math.ceil(tokens);
		}
		case "assistant":
			for (const block of message.content) {
				if (block.type === "text") tokens += estimateTextTokens(block.text);
				else if (block.type === "thinking") tokens += estimateTextTokens(block.thinking);
				else if (block.type === "toolCall")
					tokens += estimateTextTokens(block.name) + estimateTextTokens(JSON.stringify(block.arguments));
			}
			return Math.ceil(tokens);
		case "custom":
		case "toolResult":
			if (typeof message.content === "string") tokens = estimateTextTokens(message.content);
			else {
				for (const block of message.content) {
					if (block.type === "text" && block.text) tokens += estimateTextTokens(block.text);
					if (block.type === "image") tokens += IMAGE_TOKENS;
				}
			}
			return Math.ceil(tokens);
		case "bashExecution":
			return Math.ceil(estimateTextTokens(message.command) + estimateTextTokens(message.output));
		case "branchSummary":
		case "compactionSummary":
			return Math.ceil(estimateTextTokens(message.summary));
	}
	return 0;
}
