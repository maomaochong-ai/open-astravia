import {
	AI_ERROR_CODES,
	type AssistantMessage,
	type AssistantMessageEvent,
	AssistantMessageEventStream,
	type Context,
	type Model,
} from "@astravia/ai";
import { describe, expect, it } from "vitest";
import type {
	ReplyReview,
	ReplyReviewDecision,
	RuntimeSnapshot,
	RuntimeToolDefinition,
	TurnEngineEvent,
} from "../../src/kernel/index.js";
import { StatelessAgentCoreTurnEngine } from "../../src/kernel/stateless-agent-core-turn-engine.js";

const ACCEPT: ReplyReviewDecision = { action: "accept" };
const reject = (options: Partial<Extract<ReplyReviewDecision, { action: "reject" }>> = {}): ReplyReviewDecision => ({
	action: "reject",
	feedback: "SECRET-FEEDBACK",
	onExhausted: "deliver",
	...options,
});

describe("reply review", () => {
	it("shows and stores only the accepted reply, while the model sees the rejected one and the feedback", async () => {
		const turn = start({
			replies: [text("BAD-DRAFT"), text("good reply")],
			review: async (_candidate, rejections) => (rejections === 0 ? reject() : ACCEPT),
		});
		const events = await turn.finish();

		expect(storedText(events)).toEqual(["good reply"]);
		expect(JSON.stringify(events)).not.toMatch(/BAD-DRAFT|SECRET-FEEDBACK/);
		expect(streamedText(events)).toBe("good reply");
		expect(events.at(-1)).toMatchObject({ type: "completed", stopReason: "stop" });

		const [first, second] = turn.requests;
		expect(second?.systemPrompt).toBe(first?.systemPrompt);
		expect(second?.messages.slice(0, first?.messages.length)).toEqual(first?.messages);
		expect(second?.messages.map(({ role }) => role)).toEqual(["user", "assistant", "user"]);
		expect(JSON.stringify(second?.messages)).toContain("BAD-DRAFT");
		expect(JSON.stringify(second?.messages)).toContain("SECRET-FEEDBACK");
	});

	it("emits nothing of the reply until the review accepts it", async () => {
		let accept: () => void = () => undefined;
		let reviewing: () => void = () => undefined;
		const reviewStarted = new Promise<void>((resolve) => {
			reviewing = resolve;
		});
		const turn = start({
			replies: [text("held back")],
			review: async () => {
				reviewing();
				await new Promise<void>((resolve) => {
					accept = resolve;
				});
				return ACCEPT;
			},
		});
		const finished = turn.finish();
		await reviewStarted;
		expect(JSON.stringify(turn.events)).not.toContain("held back");
		accept();
		expect(streamedText(await finished)).toBe("held back");
	});

	it("does not run the tools of a rejected reply, and keeps later requests free of the rejected attempt", async () => {
		const executed: unknown[] = [];
		const turn = start({
			replies: [toolCall("call-bad", "BAD-ARGUMENT"), toolCall("call-good", "fine"), text("done")],
			tools: [echoTool(executed)],
			review: async (candidate) => (JSON.stringify(candidate).includes("BAD-ARGUMENT") ? reject() : ACCEPT),
		});
		const events = await turn.finish();

		expect(executed).toEqual([{ value: "fine" }]);
		expect(JSON.stringify(events)).not.toMatch(/BAD-ARGUMENT|SECRET-FEEDBACK/);
		// Providers reject an unanswered tool call, so the withheld call carries a result.
		expect(turn.requests[1]?.messages.map(({ role }) => role)).toEqual(["user", "assistant", "toolResult", "user"]);
		expect(turn.requests[1]?.messages[2]).toMatchObject({ toolCallId: "call-bad", isError: true });
		expect(turn.requests[2]?.messages.map(({ role }) => role)).toEqual(["user", "assistant", "toolResult"]);
		expect(JSON.stringify(turn.requests[2])).not.toMatch(/BAD-ARGUMENT|SECRET-FEEDBACK/);
	});

	it("delivers the last reply once the default retries are used up", async () => {
		const turn = start({
			replies: ["one", "two", "three", "four", "five"].map(text),
			review: async () => reject(),
		});
		expect(storedText(await turn.finish())).toEqual(["four"]);
		expect(turn.requests).toHaveLength(4);
	});

	it("puts a non-retryable error in place of the reply when the hook asks for it", async () => {
		const turn = start({
			replies: [text("BAD-1"), text("BAD-2"), text("unused")],
			review: async () => reject({ maxRetries: 1, onExhausted: "fail" }),
		});
		await expect(turn.finish()).rejects.toMatchObject({
			failure: { code: AI_ERROR_CODES.RESPONSE_VALIDATION_FAILED, retryable: false },
		});
		expect(turn.requests).toHaveLength(2);
		expect(JSON.stringify(turn.events)).not.toMatch(/BAD-|SECRET-FEEDBACK/);
		expect(turn.events).toContainEqual(
			expect.objectContaining({
				type: "message",
				message: expect.objectContaining({ stopReason: "error", content: [] }),
			}),
		);
	});

	it("drops the unreviewed partial text when the provider fails, without asking for a review", async () => {
		let reviews = 0;
		const failed: AssistantMessage = {
			...assistant([{ type: "text", text: "UNREVIEWED" }], "error"),
			errorMessage: "connection lost",
		};
		const turn = start({
			replies: [failed],
			review: async () => {
				reviews += 1;
				return ACCEPT;
			},
		});
		await expect(turn.finish()).rejects.toThrow("connection lost");
		expect(reviews).toBe(0);
		expect(JSON.stringify(turn.events)).not.toContain("UNREVIEWED");
	});

	it("stores nothing when the user stops the turn while a reply is under review", async () => {
		const abort = new AbortController();
		const turn = start({
			replies: [text("UNREVIEWED"), text("unused")],
			signal: abort.signal,
			review: async () => {
				abort.abort();
				return reject();
			},
		});
		await expect(turn.finish()).rejects.toMatchObject({ name: "AbortError" });
		expect(turn.requests).toHaveLength(1);
		expect(JSON.stringify(turn.events)).not.toContain("UNREVIEWED");
	});

	it("keeps live streaming when no review is opened", async () => {
		const turn = start({ replies: [text("plain")], review: undefined });
		const deltas = (await turn.finish()).flatMap(streamDelta);
		expect(deltas).toEqual([..."plain"]);
	});
});

function start(options: {
	readonly replies: readonly AssistantMessage[];
	readonly review: ReplyReview | undefined;
	readonly tools?: readonly RuntimeToolDefinition[];
	readonly signal?: AbortSignal;
}) {
	const requests: Context[] = [];
	const events: TurnEngineEvent[] = [];
	const engine = new StatelessAgentCoreTurnEngine({
		model: model(),
		streamFn: (_model, context) => {
			requests.push(structuredClone(context));
			const reply = options.replies[requests.length - 1];
			if (!reply) throw new Error("Missing reply");
			return streamByCharacter(reply);
		},
	});
	const snapshot: RuntimeSnapshot = {
		id: "snapshot-1",
		instructions: [{ id: "base", content: "Base instruction", priority: 0 }],
		tools: new Map((options.tools ?? []).map((tool) => [tool.name, tool])),
		replyReviewer: { open: async () => options.review },
		contextProviders: [],
		contextStrategy: { prepare: async (input) => ({ messages: input.messages, estimatedTokens: 0 }) },
		toolPolicy: { authorize: async () => true },
		tokenBudget: 8_000,
		reservedOutputTokens: 1_000,
		observers: [],
	};
	return {
		requests,
		events,
		async finish() {
			for await (const event of engine.execute({
				sessionId: "session-1",
				turnId: "turn-1",
				snapshot,
				messages: [{ role: "user", content: "hello", timestamp: 1 }],
				signal: options.signal ?? new AbortController().signal,
			})) {
				events.push(structuredClone(event));
			}
			return events;
		},
	};
}

/** Streams text one character per delta, reusing one live partial the way real providers do. */
function streamByCharacter(message: AssistantMessage): AssistantMessageEventStream {
	const stream = new AssistantMessageEventStream();
	queueMicrotask(() => {
		const partial: AssistantMessage = { ...message, content: [] };
		stream.push({ type: "start", partial });
		message.content.forEach((block, contentIndex) => {
			if (block.type !== "text") {
				partial.content.push(block);
				return;
			}
			const live = { type: "text" as const, text: "" };
			partial.content.push(live);
			stream.push({ type: "text_start", contentIndex, partial });
			for (const delta of block.text) {
				live.text += delta;
				stream.push({ type: "text_delta", contentIndex, delta, partial });
			}
			stream.push({ type: "text_end", contentIndex, content: block.text, partial });
		});
		if (message.stopReason === "error") stream.push({ type: "error", reason: "error", error: message });
		else stream.push({ type: "done", reason: message.stopReason === "toolUse" ? "toolUse" : "stop", message });
	});
	return stream;
}

function streamDelta(event: TurnEngineEvent): string[] {
	if (event.type !== "observation" || event.observation.type !== "assistant.event") return [];
	const source: AssistantMessageEvent = event.observation.event;
	return source.type === "text_delta" ? [source.delta] : [];
}

function streamedText(events: readonly TurnEngineEvent[]): string {
	return events.flatMap(streamDelta).join("");
}

function storedText(events: readonly TurnEngineEvent[]): string[] {
	return events.flatMap((event) =>
		event.type === "message" && event.message.role === "assistant"
			? event.message.content.flatMap((block) => (block.type === "text" ? [block.text] : []))
			: [],
	);
}

function text(value: string): AssistantMessage {
	return assistant([{ type: "text", text: value }]);
}

function toolCall(id: string, value: string): AssistantMessage {
	return assistant([{ type: "toolCall", id, name: "echo", arguments: { value } }], "toolUse");
}

function echoTool(executed: unknown[]): RuntimeToolDefinition {
	return {
		name: "echo",
		label: "Echo",
		description: "Echo",
		inputSchema: { type: "object" },
		async execute({ input }) {
			executed.push(input);
			return { content: [{ type: "text", text: "echoed" }] };
		},
	};
}

function assistant(
	content: AssistantMessage["content"],
	stopReason: AssistantMessage["stopReason"] = "stop",
): AssistantMessage {
	return {
		role: "assistant",
		content,
		api: "openai-responses",
		provider: "openai",
		model: "recorded-model",
		usage: {
			input: 1,
			output: 1,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 2,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason,
		timestamp: 1,
	};
}

function model(): Model<"openai-responses"> {
	return {
		id: "recorded-model",
		name: "Recorded Model",
		api: "openai-responses",
		provider: "openai",
		baseUrl: "https://example.invalid",
		reasoning: false,
		input: ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 8_000,
		maxTokens: 1_000,
	};
}
