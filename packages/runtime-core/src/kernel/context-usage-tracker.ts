import { measuresPromptContext } from "@astravia/ai";
import type { ContextCompositionReport } from "../context-composition/contracts.js";
import { type ConversationDocument, conversationEntriesAppendLineage } from "../conversation/index.js";
import type { RuntimeDocumentParticipant } from "../runtime-host/runtime-document-participant.js";
import type { ContextCompositionPublisher, StoredSessionEvent, TurnObserver } from "./contracts.js";

export interface RuntimeContextUsage {
	readonly tokens: number;
	readonly contextWindow: number;
	readonly percent: number;
	readonly composition?: ContextCompositionReport;
}

export interface RuntimeContextUsageTrackerOptions {
	readonly estimateDocumentTokens: (document: ConversationDocument) => number;
}

/** Tracks the best available context usage without owning a product's projection or tokenization policy. */
export class RuntimeContextUsageTracker
	implements RuntimeDocumentParticipant, TurnObserver, ContextCompositionPublisher
{
	readonly id = "runtime.context-usage";
	private tokens = 0;
	private composition: ContextCompositionReport | undefined;
	private compactionId: string | undefined;
	private latestEntries: ConversationDocument["entries"] | undefined;
	private latestEntryCompactionId: string | undefined;

	constructor(private readonly options: RuntimeContextUsageTrackerOptions) {}

	initialize(document: ConversationDocument): void {
		this.compactionId = this.resolveLatestCompactionId(document);
		this.refreshDocument(document);
	}

	onDocumentChanged(document: ConversationDocument): void {
		const compactionId = this.resolveLatestCompactionId(document);
		// The report breaks down the context of the last model call; a compaction replaced that context.
		if (compactionId !== this.compactionId) this.composition = undefined;
		this.compactionId = compactionId;
		this.refreshDocument(document);
	}

	recordEstimatedTokens(tokens: number): void {
		this.tokens = normalizeTokenCount(tokens);
	}

	async observe(event: StoredSessionEvent, _signal?: AbortSignal): Promise<void> {
		if (event.type !== "message.appended" || event.message.role !== "assistant") return;
		if (event.message.stopReason === "aborted" || event.message.stopReason === "error") return;
		// 占位用量不计量上下文，沿用当前估算值。
		if (!measuresPromptContext(event.message)) return;
		const usage = event.message.usage;
		this.tokens = normalizeTokenCount(
			usage.totalTokens || usage.input + usage.output + usage.cacheRead + usage.cacheWrite,
		);
	}

	publishContextComposition(report: ContextCompositionReport): void {
		this.composition = report;
		if (report.phase === "completed" && report.providerReportedInputTokens !== undefined) {
			this.tokens = normalizeTokenCount(report.providerReportedInputTokens ?? this.tokens);
		}
	}

	readUsage(contextWindow: number): RuntimeContextUsage {
		const normalizedWindow = normalizeContextWindow(contextWindow);
		return Object.freeze({
			tokens: this.tokens,
			contextWindow: normalizedWindow,
			percent: normalizedWindow > 0 ? (this.tokens / normalizedWindow) * 100 : 0,
			...(this.composition ? { composition: this.composition } : {}),
		});
	}

	private refreshDocument(document: ConversationDocument): void {
		this.tokens = normalizeTokenCount(this.options.estimateDocumentTokens(document));
	}

	private resolveLatestCompactionId(document: ConversationDocument): string | undefined {
		if (this.latestEntries === document.entries) return this.latestEntryCompactionId;
		const previous = this.latestEntries;
		const lineage = previous ? conversationEntriesAppendLineage(document.entries) : undefined;
		let compactionId: string | undefined;
		let start = 0;
		if (lineage && lineage.parent === previous && lineage.start === previous.length) {
			compactionId = this.latestEntryCompactionId;
			start = lineage.start;
		}
		for (let index = document.entries.length - 1; index >= start; index -= 1) {
			const entry = document.entries[index];
			if (entry?.type === "compaction") {
				compactionId = entry.id;
				break;
			}
		}
		this.latestEntries = document.entries;
		this.latestEntryCompactionId = compactionId;
		return compactionId;
	}
}

function normalizeTokenCount(value: number): number {
	if (!Number.isFinite(value) || value < 0)
		throw new Error("Context token count must be a non-negative finite number");
	return value;
}

function normalizeContextWindow(value: number): number {
	if (!Number.isFinite(value) || value < 0) throw new Error("Context window must be a non-negative finite number");
	return value;
}
