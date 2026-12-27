import type { AssistantMessage } from "@astravia/ai";
import {
	type EcosystemHookAdapter,
	type EcosystemHookEvent,
	EcosystemHookRuntime,
	emptyHookDispatchOutcome,
	type HookDispatchOutcome,
} from "@astravia/ecosystem-adapter/hooks";
import { describe, expect, it } from "vitest";
import { CodingAgentReplyReviewHookReviewer } from "../../src/extensions/runtime/reply-review-hook-reviewer.js";

const context = { sessionId: "session-1", turnId: "turn-1", signal: new AbortController().signal };

describe("CodingAgentReplyReviewHookReviewer", () => {
	it("opens no review, and starts no hook turn, when no hook handles the event", async () => {
		const events: EcosystemHookEvent[] = [];
		const runtime = createRuntime([
			adapter(
				events,
				() => ({}),
				(event) => event.eventName !== "AssistantMessagePreCommit",
			),
		]);

		await expect(new CodingAgentReplyReviewHookReviewer(runtime).open(context)).resolves.toBeUndefined();
		await expect(runtime.runStop("done")).resolves.toEqual([]);
		expect(events).toEqual([]);
	});

	it("gives hooks the reply text and pending tool calls, without thinking", async () => {
		const events: EcosystemHookEvent[] = [];
		const review = await new CodingAgentReplyReviewHookReviewer(createRuntime([adapter(events, () => ({}))])).open(
			context,
		);

		await expect(review?.(candidate(), 2)).resolves.toEqual({ action: "accept" });
		expect(events).toMatchObject([
			{
				eventName: "AssistantMessagePreCommit",
				assistantMessage: "answer",
				toolCalls: [{ toolUseId: "call-1", toolName: "bash", toolInput: { command: "ls" } }],
				rejectionCount: 2,
			},
		]);
		expect(JSON.stringify(events)).not.toContain("private thought");
	});

	it("joins the feedback of every rejecting hook and applies the strictest limits", async () => {
		const review = await new CodingAgentReplyReviewHookReviewer(
			createRuntime([
				adapter([], () => ({ replyRejection: { feedback: "format", maxRetries: 5, onExhausted: "deliver" } })),
				adapter([], () => ({})),
				adapter([], () => ({ replyRejection: { feedback: "safety", maxRetries: 1, onExhausted: "fail" } })),
			]),
		).open(context);

		await expect(review?.(candidate(), 0)).resolves.toEqual({
			action: "reject",
			feedback: "format\n\nsafety",
			maxRetries: 1,
			onExhausted: "fail",
		});
	});

	it("accepts the reply when a hook adapter breaks", async () => {
		const review = await new CodingAgentReplyReviewHookReviewer(
			createRuntime([
				adapter([], () => {
					throw new Error("hook crashed");
				}),
			]),
		).open(context);
		await expect(review?.(candidate(), 0)).resolves.toEqual({ action: "accept" });
	});
});

function createRuntime(adapters: readonly EcosystemHookAdapter[]): EcosystemHookRuntime {
	return new EcosystemHookRuntime({
		host: {
			cwd: "/workspace",
			getSessionId: () => "session-1",
			getTranscriptPath: () => null,
			getModelId: () => "test-model",
			abortCurrentRun: () => undefined,
		},
		initialSessionStartSource: "startup",
		loadAdapters: async () => adapters,
	});
}

function adapter(
	events: EcosystemHookEvent[],
	respond: () => Partial<HookDispatchOutcome>,
	supports: EcosystemHookAdapter["supports"] = () => true,
): EcosystemHookAdapter {
	return {
		id: "test",
		supports,
		dispatch: async (event) => {
			events.push(event);
			return { ...emptyHookDispatchOutcome(), ...respond() };
		},
	};
}

function candidate(): AssistantMessage {
	return {
		role: "assistant",
		content: [
			{ type: "thinking", thinking: "private thought" },
			{ type: "text", text: "answer" },
			{ type: "toolCall", id: "call-1", name: "bash", arguments: { command: "ls" } },
		],
		api: "openai-responses",
		provider: "openai",
		model: "test-model",
		usage: {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 0,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "toolUse",
		timestamp: 1,
	};
}
