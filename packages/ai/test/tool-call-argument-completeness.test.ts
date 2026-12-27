import { describe, expect, it } from "vitest";
import type {
	Api,
	AssistantMessage,
	Context,
	LanguageModelStreamEvent,
	Model,
	ModelStreamResponse,
} from "../src/index.js";
import { AI_ERROR_CODES, type AIError } from "../src/protocol/index.js";
import { anthropicAdapter } from "../src/providers/anthropic/adapter.js";
import { openAICompletionsAdapter } from "../src/providers/openai-completions/adapter.js";
import { openAIResponsesAdapter } from "../src/providers/openai-responses/adapter.js";
import { createProviderTestTransport, type SseRecord, sseResponse } from "../src/testing/provider-test-transport.js";
import { parseToolArgumentsStrict } from "../src/utils/json-parse.js";

const context: Context = {
	systemPrompt: "Be concise.",
	messages: [{ role: "user", content: "Write a file", timestamp: 1 }],
};

function createModel<TApi extends Api>(api: TApi, provider: string, baseUrl: string): Model<TApi> {
	return {
		id: "test-model",
		name: "Test Model",
		api,
		provider,
		baseUrl,
		reasoning: false,
		input: ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 128_000,
		maxTokens: 4_096,
	};
}

const anthropicModel = createModel("anthropic-messages", "anthropic", "https://api.anthropic.com");
const openAIChatModel = createModel("openai-completions", "openai", "https://api.openai.com/v1");
const openAIResponsesModel = createModel("openai-responses", "openai", "https://api.openai.com/v1");

function anthropicSse(records: readonly SseRecord[]): Response {
	return sseResponse(records);
}

async function collectNative(response: ModelStreamResponse): Promise<{
	events: LanguageModelStreamEvent[];
	result: AssistantMessage;
}> {
	const events: LanguageModelStreamEvent[] = [];
	for await (const event of response.events) events.push(event);
	const result = await response.result;
	return { events, result };
}

async function expectNativeFailure(
	responsePromise: Promise<ModelStreamResponse>,
	expectedCode: string,
	assertions?: (error: AIError, events: LanguageModelStreamEvent[]) => void,
): Promise<void> {
	const response = await responsePromise;
	const settled = response.result.then(
		(value) => ({ ok: true as const, value }),
		(error: unknown) => ({ ok: false as const, error }),
	);
	const events: LanguageModelStreamEvent[] = [];
	try {
		for await (const event of response.events) events.push(event);
	} catch {
		// LanguageModelStream rejects the iterator after emitting the terminal error event.
	}
	const outcome = await settled;
	expect(outcome.ok).toBe(false);
	if (outcome.ok) return;
	const aiError = outcome.error as AIError;
	expect(aiError.code).toBe(expectedCode);
	expect(events.filter((event) => event.type === "error")).toHaveLength(1);
	expect(events.at(-1)?.type).toBe("error");
	assertions?.(aiError, events);
}

const ANTHROPIC_MESSAGE_START: SseRecord = {
	event: "message_start",
	data: {
		type: "message_start",
		message: {
			id: "msg_1",
			type: "message",
			role: "assistant",
			model: "test-model",
			content: [],
			stop_reason: null,
			stop_sequence: null,
			usage: { input_tokens: 10, output_tokens: 1 },
		},
	},
};

function anthropicToolRecords(partialJson: string, stopReason: string): SseRecord[] {
	return [
		ANTHROPIC_MESSAGE_START,
		{
			event: "content_block_start",
			data: {
				type: "content_block_start",
				index: 0,
				content_block: { type: "tool_use", id: "call-1", name: "write", input: {} },
			},
		},
		{
			event: "content_block_delta",
			data: {
				type: "content_block_delta",
				index: 0,
				delta: { type: "input_json_delta", partial_json: partialJson },
			},
		},
		{ event: "content_block_stop", data: { type: "content_block_stop", index: 0 } },
		{
			event: "message_delta",
			data: {
				type: "message_delta",
				delta: { stop_reason: stopReason },
				usage: { output_tokens: 20 },
			},
		},
		{ event: "message_stop", data: { type: "message_stop" } },
	];
}

describe("tool call argument completeness", () => {
	it("P1: Anthropic allows malformed JSON on the last block when stop_reason is max_tokens", async () => {
		const transport = createProviderTestTransport([
			anthropicSse(anthropicToolRecords('{"path":"a.ts","content":"hal', "max_tokens")),
		]);
		const response = await anthropicAdapter.stream({
			model: anthropicModel,
			context,
			options: { apiKey: "test", fetch: transport.fetch },
		});
		const { events, result } = await collectNative(response);

		expect(result.stopReason).toBe("length");
		expect(result.content.at(-1)).toEqual({
			type: "toolCall",
			id: "call-1",
			name: "write",
			arguments: { path: "a.ts", content: "hal" },
		});
		expect(events.slice(-2).map((event) => event.type)).toEqual(["toolcall_end", "done"]);
	});

	it("P2: Anthropic rejects malformed JSON when stop_reason is tool_use", async () => {
		const transport = createProviderTestTransport([
			anthropicSse(anthropicToolRecords('{"path":"a.ts","content":"hal', "tool_use")),
		]);
		await expectNativeFailure(
			anthropicAdapter.stream({
				model: anthropicModel,
				context,
				options: { apiKey: "test", fetch: transport.fetch },
			}),
			AI_ERROR_CODES.STREAM_PROTOCOL_FAILED,
			(error) => {
				expect(error.metadata?.reason).toBe("malformed_tool_call_arguments");
			},
		);
	});

	it("P3: Anthropic rejects malformed JSON on an earlier block even under max_tokens", async () => {
		const transport = createProviderTestTransport([
			anthropicSse([
				ANTHROPIC_MESSAGE_START,
				{
					event: "content_block_start",
					data: {
						type: "content_block_start",
						index: 0,
						content_block: { type: "tool_use", id: "call-1", name: "write", input: {} },
					},
				},
				{
					event: "content_block_delta",
					data: {
						type: "content_block_delta",
						index: 0,
						delta: { type: "input_json_delta", partial_json: '{"path":"a.ts","content":"hal' },
					},
				},
				{ event: "content_block_stop", data: { type: "content_block_stop", index: 0 } },
				{
					event: "content_block_start",
					data: {
						type: "content_block_start",
						index: 1,
						content_block: { type: "tool_use", id: "call-2", name: "write", input: {} },
					},
				},
				{
					event: "content_block_delta",
					data: {
						type: "content_block_delta",
						index: 1,
						delta: { type: "input_json_delta", partial_json: '{"path":"b.ts","content":"ok"}' },
					},
				},
				{ event: "content_block_stop", data: { type: "content_block_stop", index: 1 } },
				{
					event: "message_delta",
					data: {
						type: "message_delta",
						delta: { stop_reason: "max_tokens" },
						usage: { output_tokens: 20 },
					},
				},
				{ event: "message_stop", data: { type: "message_stop" } },
			]),
		]);
		await expectNativeFailure(
			anthropicAdapter.stream({
				model: anthropicModel,
				context,
				options: { apiKey: "test", fetch: transport.fetch },
			}),
			AI_ERROR_CODES.STREAM_PROTOCOL_FAILED,
		);
	});

	it("P4: OpenAI Chat rejects incomplete tool call arguments when stream ends without finish_reason", async () => {
		const transport = createProviderTestTransport([
			sseResponse([
				{
					data: {
						id: "chatcmpl-1",
						choices: [
							{
								index: 0,
								delta: {
									tool_calls: [
										{
											index: 0,
											id: "call-1",
											type: "function",
											function: { name: "search", arguments: '{"query":' },
										},
									],
								},
								finish_reason: null,
							},
						],
					},
				},
				{ data: "[DONE]" },
			]),
		]);
		await expectNativeFailure(
			openAICompletionsAdapter.stream({
				model: openAIChatModel,
				context,
				options: { apiKey: "test", fetch: transport.fetch },
			}),
			AI_ERROR_CODES.STREAM_PROTOCOL_FAILED,
			(error) => {
				expect(error.retryable).toBe(true);
				expect(error.metadata?.reason).toBe("truncated_provider_stream");
			},
		);
	});

	it("P5: OpenAI Chat allows incomplete last tool call when finish_reason is length", async () => {
		const transport = createProviderTestTransport([
			sseResponse([
				{
					data: {
						id: "chatcmpl-1",
						choices: [
							{
								index: 0,
								delta: {
									tool_calls: [
										{
											index: 0,
											id: "call-1",
											type: "function",
											function: { name: "search", arguments: '{"query":' },
										},
									],
								},
								finish_reason: null,
							},
						],
					},
				},
				{
					data: {
						id: "chatcmpl-1",
						choices: [{ index: 0, delta: {}, finish_reason: "length" }],
					},
				},
				{ data: "[DONE]" },
			]),
		]);
		const response = await openAICompletionsAdapter.stream({
			model: openAIChatModel,
			context,
			options: { apiKey: "test", fetch: transport.fetch },
		});
		const { result } = await collectNative(response);
		expect(result.stopReason).toBe("length");
		expect(result.content.at(-1)?.type).toBe("toolCall");
	});

	it("P6: OpenAI Responses rejects malformed function_call arguments when response completes", async () => {
		const transport = createProviderTestTransport([
			sseResponse([
				{
					event: "response.output_item.added",
					data: {
						type: "response.output_item.added",
						output_index: 0,
						item: { type: "function_call", id: "fc_1", call_id: "call_1", name: "write", arguments: "" },
					},
				},
				{
					event: "response.function_call_arguments.delta",
					data: {
						type: "response.function_call_arguments.delta",
						output_index: 0,
						item_id: "fc_1",
						delta: '{"path":"a.ts","content":"hal',
					},
				},
				{
					event: "response.output_item.done",
					data: {
						type: "response.output_item.done",
						output_index: 0,
						item: {
							type: "function_call",
							id: "fc_1",
							call_id: "call_1",
							name: "write",
							arguments: '{"path":"a.ts","content":"hal',
						},
					},
				},
				{
					event: "response.completed",
					data: {
						type: "response.completed",
						response: {
							id: "resp_1",
							status: "completed",
							usage: { input_tokens: 1, output_tokens: 2, total_tokens: 3 },
						},
					},
				},
			]),
		]);
		await expectNativeFailure(
			openAIResponsesAdapter.stream({
				model: openAIResponsesModel,
				context,
				options: { apiKey: "test", fetch: transport.fetch },
			}),
			AI_ERROR_CODES.STREAM_PROTOCOL_FAILED,
		);
	});

	it("P7: Anthropic stop_reason refusal fails with non-retryable AI_INVALID_REQUEST", async () => {
		const transport = createProviderTestTransport([
			anthropicSse([
				ANTHROPIC_MESSAGE_START,
				{
					event: "message_delta",
					data: { type: "message_delta", delta: { stop_reason: "refusal" }, usage: { output_tokens: 1 } },
				},
				{ event: "message_stop", data: { type: "message_stop" } },
			]),
		]);
		await expectNativeFailure(
			anthropicAdapter.stream({
				model: anthropicModel,
				context,
				options: { apiKey: "test", fetch: transport.fetch },
			}),
			AI_ERROR_CODES.INVALID_REQUEST,
			(error) => {
				expect(error.providerCode).toBe("refusal");
				expect(error.retryable).toBe(false);
			},
		);
	});

	it("P8: Anthropic stop_reason pause_turn fails with AI_UNSUPPORTED_CAPABILITY", async () => {
		const transport = createProviderTestTransport([
			anthropicSse([
				ANTHROPIC_MESSAGE_START,
				{
					event: "message_delta",
					data: { type: "message_delta", delta: { stop_reason: "pause_turn" }, usage: { output_tokens: 1 } },
				},
				{ event: "message_stop", data: { type: "message_stop" } },
			]),
		]);
		await expectNativeFailure(
			anthropicAdapter.stream({
				model: anthropicModel,
				context,
				options: { apiKey: "test", fetch: transport.fetch },
			}),
			AI_ERROR_CODES.UNSUPPORTED_CAPABILITY,
			(error) => {
				expect(error.providerCode).toBe("pause_turn");
				expect(error.retryable).toBe(false);
			},
		);
	});

	it("P9: Anthropic stop_reason model_context_window_exceeded maps to length", async () => {
		const transport = createProviderTestTransport([
			anthropicSse([
				ANTHROPIC_MESSAGE_START,
				{
					event: "content_block_start",
					data: { type: "content_block_start", index: 0, content_block: { type: "text", text: "partial" } },
				},
				{ event: "content_block_stop", data: { type: "content_block_stop", index: 0 } },
				{
					event: "message_delta",
					data: {
						type: "message_delta",
						delta: { stop_reason: "model_context_window_exceeded" },
						usage: { output_tokens: 10 },
					},
				},
				{ event: "message_stop", data: { type: "message_stop" } },
			]),
		]);
		const response = await anthropicAdapter.stream({
			model: anthropicModel,
			context,
			options: { apiKey: "test", fetch: transport.fetch },
		});
		const { result } = await collectNative(response);
		expect(result.stopReason).toBe("length");
	});
});

describe("parseToolArgumentsStrict", () => {
	it("accepts empty strings and complete JSON objects and rejects partial or non-object JSON", () => {
		expect(parseToolArgumentsStrict("")).toEqual({ ok: true, value: {} });
		expect(parseToolArgumentsStrict(undefined)).toEqual({ ok: true, value: {} });
		expect(parseToolArgumentsStrict('{"a":1}')).toEqual({ ok: true, value: { a: 1 } });
		expect(parseToolArgumentsStrict('{"a":')).toEqual({ ok: false });
		expect(parseToolArgumentsStrict("[1]")).toEqual({ ok: false });
		expect(parseToolArgumentsStrict("null")).toEqual({ ok: false });
	});
});
