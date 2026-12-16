import { describe, expect, it } from "vitest";
import type { Context, Model, ModelStreamResponse } from "../src/index.js";
import type { AIError } from "../src/protocol/index.js";
import { openAIResponsesAdapter } from "../src/providers/openai-responses/adapter.js";
import {
	createControlledSseResponse,
	createProviderTestTransport,
	type SseRecord,
	sseResponse,
} from "../src/testing/provider-test-transport.js";

const model: Model<"openai-responses"> = {
	id: "relay-reasoner",
	name: "Relay Reasoner",
	api: "openai-responses",
	provider: "relay",
	baseUrl: "https://relay.test/v1",
	reasoning: false,
	input: ["text"],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	contextWindow: 200_000,
	maxTokens: 8_192,
};

const context: Context = { messages: [{ role: "user", content: "Hello", timestamp: 1 }] };

const messageStarted: SseRecord = {
	event: "response.output_item.added",
	data: {
		type: "response.output_item.added",
		output_index: 0,
		item: { type: "message", id: "msg_1", role: "assistant", status: "in_progress", content: [] },
	},
};

describe("OpenAI Responses transient failures", () => {
	it("retries a stream whose connection Chromium reports closed mid-body", async () => {
		const body = createControlledSseResponse();
		body.emit(messageStarted);
		const transport = createProviderTestTransport([
			() => {
				setTimeout(() => body.fail(new Error("net::ERR_CONNECTION_CLOSED")), 0);
				return body.response;
			},
		]);

		await expect(failureOf(transport.fetch)).resolves.toMatchObject({
			code: "AI_TRANSPORT_FAILED",
			message: "net::ERR_CONNECTION_CLOSED",
			retryable: true,
		});
	});

	it("retries a stream that closes before its terminal response event", async () => {
		const transport = createProviderTestTransport([sseResponse([messageStarted])]);

		await expect(failureOf(transport.fetch)).resolves.toMatchObject({
			code: "AI_STREAM_PROTOCOL_FAILED",
			message: "Stream ended without a terminal response event",
			retryable: true,
		});
	});

	it.each([
		["Upstream HTTP/2 stream failed", null],
		["Concurrency limit exceeded for user, please retry later", null],
		["The server had an error while processing your request", "server_error"],
	])("retries the in-stream error event %j", async (message, code) => {
		const transport = createProviderTestTransport([
			sseResponse([messageStarted, { event: "error", data: { type: "error", message, code, param: null } }]),
		]);

		await expect(failureOf(transport.fetch)).resolves.toMatchObject({
			code: "AI_TRANSPORT_FAILED",
			message,
			retryable: true,
		});
	});

	it("keeps an in-stream invalid request error non-retryable", async () => {
		const transport = createProviderTestTransport([
			sseResponse([
				messageStarted,
				{
					event: "error",
					data: {
						type: "error",
						message: "Invalid value for 'tools'",
						code: "invalid_request_error",
						param: null,
					},
				},
			]),
		]);

		await expect(failureOf(transport.fetch)).resolves.toMatchObject({ retryable: false });
	});
});

async function failureOf(fetch: NonNullable<Parameters<typeof openAIResponsesAdapter.stream>[0]["options"]>["fetch"]) {
	const response: ModelStreamResponse = await openAIResponsesAdapter.stream({
		model,
		context,
		options: { apiKey: "test", fetch },
	});
	const settled = Promise.all([drain(response.events), response.result]);
	return settled.then(
		() => {
			throw new Error("Expected the model call to fail");
		},
		(error: AIError) => error,
	);
}

async function drain(events: AsyncIterable<unknown>): Promise<void> {
	for await (const _event of events) {
	}
}
