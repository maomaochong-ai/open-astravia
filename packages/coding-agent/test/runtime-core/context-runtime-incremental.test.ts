import type { Api, AssistantMessage, Message, Model } from "@astravia/ai";
import type { HookDispatchOutcome } from "@astravia/ecosystem-adapter/hooks";
import {
	applyConversationDocumentCommand,
	applyStoredEventToConversationDocument,
	type ConversationDocument,
	createEmptyConversationDocument,
} from "@astravia/runtime-core/conversation";
import { describe, expect, it } from "vitest";
import type { CompactionSettings } from "../../src/compaction/index.js";
import {
	DefaultCodingAgentContextRuntime as CodingAgentContextRuntime,
	type CodingAgentContextRuntimeOptions,
} from "../../src/compaction/runtime/index.js";

describe("DefaultCodingAgentContextRuntime incremental projections", () => {
	it("matches a cold runtime across appends, non-message entries, branch switches and rewrites", () => {
		const runtime = createRuntime();
		const initial = emptyDocument();
		runtime.initialize(initial);
		expect(runtime.readUsage(MODEL.contextWindow).tokens).toBe(coldTokens(initial));

		const first = appendUser(initial, "first request", "entry-1");
		assertMatchesCold(runtime, first);

		const second = appendAssistant(first, "first answer", "entry-2");
		assertMatchesCold(runtime, second);

		const third = appendUser(second, "follow up", "entry-3");
		assertMatchesCold(runtime, third);

		const unrelated = applyConversationDocumentCommand(third, {
			type: "custom.append",
			entryId: "state-entry",
			customType: "test_state",
			data: { value: 1 },
			timestamp: new Date(90_000).toISOString(),
		}).document;
		assertMatchesCold(runtime, unrelated);

		const switched = applyConversationDocumentCommand(unrelated, {
			type: "active_leaf.set",
			entryId: "entry-1",
		}).document;
		assertMatchesCold(runtime, switched);

		const branched = appendUser(switched, "new branch", "entry-4");
		assertMatchesCold(runtime, branched);

		const rewritten = applyConversationDocumentCommand(branched, {
			type: "message.delete",
			entryId: "entry-2",
		}).document;
		assertMatchesCold(runtime, rewritten);
	});

	it("matches a cold runtime for compaction eligibility after appends, compaction and branch switches", () => {
		const runtime = createRuntime();
		const initial = emptyDocument();
		expect(runtime.readCompactionEligibility(initial)).toEqual(createRuntime().readCompactionEligibility(initial));

		const first = appendUser(initial, "request", "entry-1");
		const second = appendAssistant(first, "answer", "entry-2");
		expect(runtime.readCompactionEligibility(second)).toEqual(createRuntime().readCompactionEligibility(second));
		expect(runtime.readCompactionEligibility(second)).toEqual({ status: "eligible" });

		const compacted = applyStoredEventToConversationDocument(
			second,
			{
				type: "context.compacted",
				sessionId: "session-1",
				turnId: "turn-1",
				record: {
					summary: "summary",
					summaryMessage: { role: "user", content: "summary", timestamp: 80_000 },
					firstKeptEntryId: "entry-2",
					tokensBefore: 80,
					reason: "threshold",
				},
				timestamp: 80_000,
			},
			second.journalVersion + 1,
			{ id: "compaction-1", parentId: second.activeLeafId, timestamp: new Date(80_000).toISOString() },
		);
		expect(runtime.readCompactionEligibility(compacted)).toEqual(
			createRuntime().readCompactionEligibility(compacted),
		);
		expect(runtime.readCompactionEligibility(compacted)).toEqual({
			status: "ineligible",
			reason: "already_compacted",
		});

		const switched = applyConversationDocumentCommand(compacted, {
			type: "active_leaf.set",
			entryId: "entry-2",
		}).document;
		expect(runtime.readCompactionEligibility(switched)).toEqual(createRuntime().readCompactionEligibility(switched));
		expect(runtime.readCompactionEligibility(switched)).toEqual({ status: "eligible" });
	});
});

function assertMatchesCold(runtime: CodingAgentContextRuntime, document: ConversationDocument): void {
	runtime.onDocumentChanged(document);
	const expected = coldTokens(document);
	expect(runtime.readUsage(MODEL.contextWindow).tokens).toBe(expected);
	expect(runtime.readUsage(MODEL.contextWindow)).toMatchObject(coldUsage(document));
	expect(runtime.readCompactionEligibility(document)).toEqual(createRuntime().readCompactionEligibility(document));
}

function coldTokens(document: ConversationDocument): number {
	return coldUsage(document).tokens;
}

function coldUsage(document: ConversationDocument) {
	const runtime = createRuntime();
	runtime.initialize(document);
	return runtime.readUsage(MODEL.contextWindow);
}

function createRuntime(): CodingAgentContextRuntime {
	const settings: CompactionSettings = {
		enabled: true,
		reserveTokens: 20,
		minFreePercent: 20,
		keepRecentTokens: 1,
	};
	return new CodingAgentContextRuntime({
		hookRuntime: {
			runPreCompact: async () => emptyHookOutcome(),
			runPostCompact: async () => emptyHookOutcome(),
			markSessionStart: () => undefined,
		} satisfies CodingAgentContextRuntimeOptions["hookRuntime"],
		resolveApiKey: () => "key",
		resolveSettings: () => settings,
	});
}

function emptyHookOutcome(): HookDispatchOutcome {
	return {
		shouldStop: false,
		shouldBlock: false,
		additionalContexts: [],
		continuationFragments: [],
		runs: [],
	};
}

function emptyDocument(): ConversationDocument {
	return createEmptyConversationDocument({ sessionId: "session-1", createdAt: 0 });
}

function appendUser(document: ConversationDocument, text: string, entryId: string): ConversationDocument {
	const sequence = document.journalVersion + 1;
	return applyStoredEventToConversationDocument(
		document,
		{
			type: "message.appended",
			sessionId: "session-1",
			turnId: `turn-${sequence}`,
			message: { role: "user", content: text, timestamp: sequence * 1000 },
			timestamp: sequence * 1000,
		},
		sequence,
		{ id: entryId, parentId: document.activeLeafId, timestamp: new Date(sequence * 1000).toISOString() },
	);
}

function appendAssistant(document: ConversationDocument, text: string, entryId: string): ConversationDocument {
	const sequence = document.journalVersion + 1;
	const message: AssistantMessage = {
		role: "assistant",
		content: [{ type: "text", text }],
		api: MODEL.api,
		provider: MODEL.provider,
		model: MODEL.id,
		usage: {
			input: 30,
			output: 1,
			cacheRead: 2,
			cacheWrite: 0,
			totalTokens: 33,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "stop",
		timestamp: sequence * 1000,
	};
	return applyStoredEventToConversationDocument(
		document,
		{
			type: "message.appended",
			sessionId: "session-1",
			turnId: `turn-${sequence}`,
			message: message satisfies Message,
			timestamp: sequence * 1000,
		},
		sequence,
		{ id: entryId, parentId: document.activeLeafId, timestamp: new Date(sequence * 1000).toISOString() },
	);
}

const MODEL: Model<Api> = {
	id: "model",
	name: "Model",
	api: "openai-responses",
	provider: "test",
	baseUrl: "https://example.test",
	reasoning: true,
	input: ["text"],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	contextWindow: 100,
	maxTokens: 20,
};
