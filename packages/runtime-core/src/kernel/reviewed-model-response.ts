import {
	AI_ERROR_CODES,
	type AIErrorDetails,
	type AssistantMessage,
	type LanguageModelStreamEvent,
	type Message,
	type ModelStreamResponse,
} from "@astravia/ai";
import type { ReplyReview } from "./contracts.js";

export const DEFAULT_MAX_REPLY_RETRIES = 3;

const REJECTED_REPLY_NOTICE =
	"Your previous reply was withheld by an automatic check and the user has not seen it. Write the reply again in full. Do not mention the check, the withheld reply or this message.";
const WITHHELD_TOOL_RESULT = "Not executed: the reply containing this tool call was withheld by an automatic check.";

export interface ReviewedModelResponseOptions {
	readonly first: ModelStreamResponse;
	readonly review: ReplyReview;
	/** Asks the model again. `transcript` holds every withheld reply and its feedback, for this request only. */
	readonly retry: (transcript: readonly Message[]) => Promise<ModelStreamResponse>;
	readonly signal: AbortSignal;
}

interface SettledReply {
	readonly events: readonly LanguageModelStreamEvent[];
	readonly message: AssistantMessage;
}

/**
 * Holds a model response back until it passes review, then replays it as if it had just streamed.
 *
 * Callers see one ordinary model call. Withheld replies, their feedback and any partial output of a
 * failed or cancelled attempt never leave this function, so nothing downstream can show or store them.
 */
export function createReviewedModelResponse(options: ReviewedModelResponseOptions): ModelStreamResponse {
	const settled = settleReply(options);
	return {
		events: replay(settled),
		result: settled.then(({ message }) => message),
	};
}

async function* replay(settled: Promise<SettledReply>): AsyncIterable<LanguageModelStreamEvent> {
	yield* (await settled).events;
}

async function settleReply(options: ReviewedModelResponseOptions): Promise<SettledReply> {
	const transcript: Message[] = [];
	let response = options.first;
	for (let rejections = 0; ; rejections += 1) {
		const reply = await collectReply(response, options.signal);
		if (reply.message.stopReason === "error" || reply.message.stopReason === "aborted") return reply;

		const decision = await options.review(reply.message, rejections);
		options.signal.throwIfAborted();
		if (decision.action === "accept") return reply;
		if (rejections >= (decision.maxRetries ?? DEFAULT_MAX_REPLY_RETRIES)) {
			return decision.onExhausted === "fail" ? withheldReply(reply.message, rejections) : reply;
		}
		transcript.push(...rejectionMessages(reply.message, decision.feedback));
		response = await options.retry(transcript);
	}
}

async function collectReply(response: ModelStreamResponse, signal: AbortSignal): Promise<SettledReply> {
	// The result may reject before the event loop below gets to await it.
	void response.result.catch(() => undefined);
	const events: LanguageModelStreamEvent[] = [];
	for await (const event of response.events) {
		signal.throwIfAborted();
		if (event.type === "error") {
			// The partial text was never reviewed; only the failure itself may be shown.
			const error = { ...event.error, content: [] };
			return { events: [{ ...event, error }], message: error };
		}
		appendCoalesced(events, event);
	}
	const message = await response.result;
	signal.throwIfAborted();
	return { events, message };
}

/** Nobody watches a held-back reply arrive, so consecutive deltas of one block are kept as a single delta. */
function appendCoalesced(events: LanguageModelStreamEvent[], event: LanguageModelStreamEvent): void {
	const last = events.at(-1);
	if (
		(event.type === "text_delta" || event.type === "thinking_delta" || event.type === "toolcall_delta") &&
		last?.type === event.type &&
		last.contentIndex === event.contentIndex
	) {
		events[events.length - 1] = { ...event, delta: last.delta + event.delta };
		return;
	}
	events.push(event);
}

/** Providers reject a tool call without a result, so every withheld call is answered before the feedback. */
function rejectionMessages(candidate: AssistantMessage, feedback: string): Message[] {
	const timestamp = Date.now();
	return [
		...(candidate.content.length > 0 ? [candidate] : []),
		...candidate.content
			.filter((block) => block.type === "toolCall")
			.map(
				(call): Message => ({
					role: "toolResult",
					toolCallId: call.id,
					toolName: call.name,
					content: [{ type: "text", text: WITHHELD_TOOL_RESULT }],
					isError: true,
					timestamp,
				}),
			),
		{
			role: "user",
			content: [{ type: "text", text: `${REJECTED_REPLY_NOTICE}\n\n${feedback}` }],
			timestamp,
		},
	];
}

function withheldReply(candidate: AssistantMessage, retries: number): SettledReply {
	const message = `The reply was withheld because it still did not pass a plugin check after ${retries} ${retries === 1 ? "retry" : "retries"}.`;
	const failure: AIErrorDetails = {
		code: AI_ERROR_CODES.RESPONSE_VALIDATION_FAILED,
		message,
		retryable: false,
		provider: candidate.provider,
		modelId: candidate.model,
	};
	const error: AssistantMessage = {
		...candidate,
		content: [],
		stopReason: "error",
		errorMessage: message,
		failure,
	};
	return { events: [{ type: "error", reason: "error", error, failure }], message: error };
}
