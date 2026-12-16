import { describe, expect, it } from "vitest";
import type { Context, Model, ModelStreamResponse } from "../src/index.js";
import { openAICodexResponsesAdapter } from "../src/providers/openai-codex/adapter.js";
import { openAIResponsesAdapter } from "../src/providers/openai-responses/adapter.js";
import {
	createControlledSseResponse,
	createProviderTestTransport,
	type SseRecord,
} from "../src/testing/provider-test-transport.js";

const baseModel: Omit<Model<"openai-codex-responses">, "api" | "provider"> = {
	id: "relay-reasoner",
	name: "Relay Reasoner",
	baseUrl: "https://relay.test/v1",
	reasoning: false,
	input: ["text"],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	contextWindow: 200_000,
	maxTokens: 8_192,
};

const model: Model<"openai-responses"> = { ...baseModel, api: "openai-responses", provider: "relay" };

const codexModel: Model<"openai-codex-responses"> = {
	...baseModel,
	api: "openai-codex-responses",
	provider: "openai-codex",
};

const context: Context = { messages: [{ role: "user", content: "Hello", timestamp: 1 }] };

const completedReply: readonly SseRecord[] = [
	record({
		type: "response.output_item.added",
		output_index: 0,
		item: { type: "message", id: "msg_1", role: "assistant", status: "in_progress", content: [] },
	}),
	record({
		type: "response.output_item.done",
		output_index: 0,
		item: {
			type: "message",
			id: "msg_1",
			role: "assistant",
			status: "completed",
			content: [{ type: "output_text", text: "Done.", annotations: [] }],
		},
	}),
	record({
		type: "response.completed",
		response: { status: "completed", output: [], usage: { input_tokens: 3, output_tokens: 2, total_tokens: 5 } },
	}),
];

const finishedMessage = { stopReason: "stop", content: [{ type: "text", text: "Done." }], usage: { totalTokens: 5 } };

describe("OpenAI Responses terminal event", () => {
	it("finishes on response.completed while the relay keeps the connection open, then releases it", async () => {
		const body = createControlledSseResponse();
		for (const event of completedReply) body.emit(event);
		const transport = createProviderTestTransport([body.response]);

		await expect(callResponses(transport.fetch)).resolves.toMatchObject(finishedMessage);
		expect(transport.requests[0]?.signal.aborted).toBe(true);
	});

	it("keeps a completed reply when the connection drops afterwards", async () => {
		const body = createControlledSseResponse();
		for (const event of completedReply) body.emit(event);
		setTimeout(() => body.fail(new Error("net::ERR_CONNECTION_CLOSED")), 20);
		const transport = createProviderTestTransport([body.response]);

		await expect(callResponses(transport.fetch)).resolves.toMatchObject(finishedMessage);
	});

	it("finishes a Codex SSE reply on response.completed and cancels the open body", async () => {
		let bodyCancelled = false;
		const encoder = new TextEncoder();
		const body = new ReadableStream<Uint8Array>({
			start(controller) {
				for (const event of completedReply) {
					controller.enqueue(encoder.encode(`data: ${JSON.stringify(event.data)}\n\n`));
				}
			},
			cancel() {
				bodyCancelled = true;
			},
		});
		const transport = createProviderTestTransport([new Response(body)]);

		const response = await openAICodexResponsesAdapter.stream({
			model: codexModel,
			context,
			options: { apiKey: codexToken(), fetch: transport.fetch },
		});

		await expect(settle(response)).resolves.toMatchObject(finishedMessage);
		expect(bodyCancelled).toBe(true);
	});
});

function record(data: { type: string; [key: string]: unknown }): SseRecord {
	return { event: data.type, data };
}

function codexToken(): string {
	const claims = { "https://api.openai.com/auth": { chatgpt_account_id: "acc_test" } };
	return `aaa.${Buffer.from(JSON.stringify(claims), "utf8").toString("base64")}.bbb`;
}

async function callResponses(
	fetch: NonNullable<Parameters<typeof openAIResponsesAdapter.stream>[0]["options"]>["fetch"],
) {
	return settle(await openAIResponsesAdapter.stream({ model, context, options: { apiKey: "test", fetch } }));
}

async function settle(response: ModelStreamResponse) {
	for await (const _event of response.events) {
	}
	return response.result;
}
