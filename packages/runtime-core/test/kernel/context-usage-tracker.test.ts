import type { AssistantMessage } from "@astravia/ai";
import { describe, expect, it } from "vitest";
import {
	applyStoredEventToConversationDocument,
	createEmptyConversationDocument,
} from "../../src/conversation/index.js";
import { RuntimeContextUsageTracker, type StoredSessionEvent } from "../../src/kernel/index.js";

describe("RuntimeContextUsageTracker", () => {
	it("uses the injected document estimator for initialization and document changes", () => {
		let estimate = 12;
		const tracker = new RuntimeContextUsageTracker({ estimateDocumentTokens: () => estimate });
		const document = createEmptyConversationDocument({ sessionId: "session-1", createdAt: 0 });

		tracker.initialize(document);
		expect(tracker.readUsage(100)).toEqual({ tokens: 12, contextWindow: 100, percent: 12 });
		estimate = 25;
		tracker.onDocumentChanged(document);
		expect(tracker.readUsage(100).tokens).toBe(25);
	});

	it("prefers completed provider usage and retains the privacy-safe composition report", async () => {
		const tracker = new RuntimeContextUsageTracker({ estimateDocumentTokens: () => 0 });
		await tracker.observe(
			{
				type: "message.appended",
				sessionId: "session-1",
				turnId: "turn-1",
				message: assistantMessage(30),
				timestamp: 1,
			},
			new AbortController().signal,
		);
		expect(tracker.readUsage(100).tokens).toBe(30);

		const report = {
			version: 1 as const,
			callId: "call-1",
			snapshotId: "snapshot-1",
			phase: "completed" as const,
			createdAt: 2,
			model: { provider: "test", modelId: "model", contextWindow: 100 },
			estimate: { tokens: 20, knownTokens: 20, coverage: "complete" as const },
			providerReportedInputTokens: 42,
			sections: [],
		};
		tracker.publishContextComposition(report);
		expect(tracker.readUsage(100)).toEqual({ tokens: 42, contextWindow: 100, percent: 42, composition: report });
	});

	it.each([0, 563])("keeps the known usage when a call reports no prompt tokens and %i output", async (output) => {
		const tracker = new RuntimeContextUsageTracker({ estimateDocumentTokens: () => 0 });
		tracker.recordEstimatedTokens(80);
		const message = assistantMessage(0);

		await tracker.observe({
			type: "message.appended",
			sessionId: "session-1",
			turnId: "turn-1",
			message: { ...message, usage: { ...message.usage, output, totalTokens: output } },
			timestamp: 1,
		});

		expect(tracker.readUsage(100).tokens).toBe(80);
	});

	it("keeps the known usage when a gateway attaches a placeholder one-token prompt with content", async () => {
		const tracker = new RuntimeContextUsageTracker({ estimateDocumentTokens: () => 0 });
		tracker.recordEstimatedTokens(80);
		const message = assistantMessage(0);

		await tracker.observe({
			type: "message.appended",
			sessionId: "session-1",
			turnId: "turn-1",
			message: {
				...message,
				content: [{ type: "toolCall", id: "call-2", name: "read", arguments: {} }],
				usage: { ...message.usage, input: 0, output: 0, cacheRead: 1, totalTokens: 1 },
			},
			timestamp: 1,
		});

		expect(tracker.readUsage(100).tokens).toBe(80);
	});

	it("drops the composition report once a compaction lands in the document", () => {
		const tracker = new RuntimeContextUsageTracker({ estimateDocumentTokens: () => 0 });
		let document = createEmptyConversationDocument({ sessionId: "session-1", createdAt: 0 });
		document = applyStoredEventToConversationDocument(document, userAppended("before", 1), 1);
		tracker.initialize(document);
		tracker.publishContextComposition(compositionReport());

		document = applyStoredEventToConversationDocument(document, userAppended("more", 2), 2);
		tracker.onDocumentChanged(document);
		expect(tracker.readUsage(100).composition).toEqual(compositionReport());

		document = applyStoredEventToConversationDocument(
			document,
			{
				type: "context.compacted",
				sessionId: "session-1",
				turnId: "manual-compaction",
				record: {
					summary: "summary",
					summaryMessage: { role: "user", content: "summary", timestamp: 3 },
					firstKeptEntryId: "event-2",
					tokensBefore: 42,
					reason: "manual",
				},
				timestamp: 3,
			},
			3,
		);
		tracker.onDocumentChanged(document);

		expect(tracker.readUsage(100)).not.toHaveProperty("composition");
	});

	it("rejects invalid token counts at the boundary", () => {
		const tracker = new RuntimeContextUsageTracker({ estimateDocumentTokens: () => -1 });
		expect(() =>
			tracker.initialize(createEmptyConversationDocument({ sessionId: "session-1", createdAt: 0 })),
		).toThrow("token count");
		expect(() => tracker.recordEstimatedTokens(Number.NaN)).toThrow("token count");
		expect(() => tracker.readUsage(-1)).toThrow("Context window");
	});
});

function assistantMessage(totalTokens: number): AssistantMessage {
	return {
		role: "assistant",
		content: [],
		api: "openai-responses",
		provider: "test",
		model: "model",
		usage: {
			input: totalTokens,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "stop",
		timestamp: 1,
	};
}

function userAppended(text: string, timestamp: number): StoredSessionEvent {
	return {
		type: "message.appended",
		sessionId: "session-1",
		turnId: "turn-1",
		message: { role: "user", content: text, timestamp },
		timestamp,
	};
}

function compositionReport() {
	return {
		version: 1 as const,
		callId: "call-1",
		snapshotId: "snapshot-1",
		phase: "completed" as const,
		createdAt: 2,
		model: { provider: "test", modelId: "model", contextWindow: 100 },
		estimate: { tokens: 20, knownTokens: 20, coverage: "complete" as const },
		sections: [],
	};
}
