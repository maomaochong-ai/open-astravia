import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setClientVersion } from "../src/client-identity.js";
import { getEnvApiKey } from "../src/env-api-keys.js";
import { resolveOpenAIResponsesHeaders } from "../src/providers/openai-responses/request.js";
import { streamSimple } from "../src/stream.js";
import type { Api, Context, FetchFunction, Model } from "../src/types.js";

function makeModel<TApi extends Api>(api: TApi, overrides: Partial<Model<TApi>> = {}): Model<TApi> {
	return {
		id: "deepseek-v4.1-flash",
		name: "DeepSeek V4.1 Flash",
		api,
		provider: "opencode",
		baseUrl: "https://opencode.ai/inference/go/openai/v1",
		reasoning: true,
		input: ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 128_000,
		maxTokens: 8_192,
		...overrides,
	};
}

const sampleContext: Context = {
	messages: [{ role: "user", content: "hello", timestamp: 1 }],
};

function createSseResponse(chunks: string[]): Response {
	const encoder = new TextEncoder();
	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
			controller.close();
		},
	});
	return new Response(stream, {
		status: 200,
		headers: { "content-type": "text/event-stream" },
	});
}

function openAICompletionsSse(): Response {
	return createSseResponse([
		`data: ${JSON.stringify({
			id: "chatcmpl-1",
			object: "chat.completion.chunk",
			created: 1,
			model: "deepseek-v4.1-flash",
			choices: [{ index: 0, delta: { role: "assistant", content: "hi" }, finish_reason: null }],
		})}\n\n`,
		`data: ${JSON.stringify({
			id: "chatcmpl-1",
			object: "chat.completion.chunk",
			created: 1,
			model: "deepseek-v4.1-flash",
			choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
		})}\n\n`,
		"data: [DONE]\n\n",
	]);
}

function anthropicSse(): Response {
	return createSseResponse([
		`event: message_start\ndata: ${JSON.stringify({
			type: "message_start",
			message: {
				id: "msg_1",
				type: "message",
				role: "assistant",
				content: [],
				model: "claude-sonnet-4-5",
				stop_reason: null,
				stop_sequence: null,
				usage: { input_tokens: 1, output_tokens: 1 },
			},
		})}\n\n`,
		`event: content_block_start\ndata: ${JSON.stringify({
			type: "content_block_start",
			index: 0,
			content_block: { type: "text", text: "" },
		})}\n\n`,
		`event: content_block_delta\ndata: ${JSON.stringify({
			type: "content_block_delta",
			index: 0,
			delta: { type: "text_delta", text: "hi" },
		})}\n\n`,
		`event: content_block_stop\ndata: ${JSON.stringify({ type: "content_block_stop", index: 0 })}\n\n`,
		`event: message_delta\ndata: ${JSON.stringify({
			type: "message_delta",
			delta: { stop_reason: "end_turn", stop_sequence: null },
			usage: { output_tokens: 1 },
		})}\n\n`,
		`event: message_stop\ndata: ${JSON.stringify({ type: "message_stop" })}\n\n`,
	]);
}

function googleSse(): Response {
	return createSseResponse([
		`data: ${JSON.stringify({
			candidates: [
				{
					content: { role: "model", parts: [{ text: "hi" }] },
					finishReason: "STOP",
				},
			],
			usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 },
		})}\n\n`,
	]);
}

function createCapturingFetch(responseFactory: () => Response): {
	fetch: FetchFunction;
	capturedHeaders: Headers[];
} {
	const capturedHeaders: Headers[] = [];
	const fetch: FetchFunction = async (_input, init) => {
		capturedHeaders.push(new Headers(init?.headers));
		return responseFactory();
	};
	return { fetch, capturedHeaders };
}

const HOST_USER_AGENT = "Astravia/0.6.54";

describe("OpenCode Go session and User-Agent headers", () => {
	beforeEach(() => setClientVersion("0.6.54"));
	afterEach(() => setClientVersion(undefined));

	it("sends x-opencode-session and Astravia User-Agent on openai-completions-deepseek requests", async () => {
		const { fetch, capturedHeaders } = createCapturingFetch(openAICompletionsSse);
		const model = makeModel("openai-completions-deepseek", {
			provider: "OpenCode",
			id: "deepseek-v4.1-flash",
			baseUrl: "https://opencode.ai/inference/go/openai/v1",
		});

		const result = await streamSimple(model, sampleContext, {
			apiKey: "oc_sk_test",
			sessionId: "ses_conv_123",
			fetch,
		}).result();

		expect(result.stopReason).toBe("stop");
		expect(capturedHeaders).toHaveLength(1);
		expect(capturedHeaders[0]?.get("x-opencode-session")).toBe("ses_conv_123");
		expect(capturedHeaders[0]?.get("user-agent")).toBe(HOST_USER_AGENT);
	});

	it("generates an ephemeral x-opencode-session fallback when sessionId is omitted", async () => {
		const { fetch, capturedHeaders } = createCapturingFetch(openAICompletionsSse);
		const model = makeModel("openai-completions", {
			provider: "opencode-go",
			baseUrl: "https://opencode.ai/inference/go/openai/v1",
		});

		await streamSimple(model, sampleContext, {
			apiKey: "oc_sk_test",
			fetch,
		}).result();

		const sessionHeader = capturedHeaders[0]?.get("x-opencode-session");
		expect(sessionHeader).toBeTruthy();
		expect(sessionHeader).toMatch(/^ses_/);
		expect(capturedHeaders[0]?.get("user-agent")).toBe(HOST_USER_AGENT);
	});

	it("sends x-opencode-session and Astravia User-Agent on anthropic-messages requests", async () => {
		const { fetch, capturedHeaders } = createCapturingFetch(anthropicSse);
		const model = makeModel("anthropic-messages", {
			provider: "opencode-go",
			id: "claude-haiku-5-5",
			baseUrl: "https://opencode.ai/inference/go/anthropic",
		});

		const result = await streamSimple(model, sampleContext, {
			apiKey: "oc_sk_test",
			sessionId: "ses_anthropic_42",
			fetch,
		}).result();

		expect(result.stopReason).toBe("stop");
		expect(capturedHeaders).toHaveLength(1);
		expect(capturedHeaders[0]?.get("x-opencode-session")).toBe("ses_anthropic_42");
		expect(capturedHeaders[0]?.get("user-agent")).toBe(HOST_USER_AGENT);
	});

	it("includes x-opencode-session and Astravia User-Agent on openai-responses headers", () => {
		const model = makeModel("openai-responses", {
			provider: "custom-opencode",
			baseUrl: "https://opencode.ai/inference/go/openai/v1",
		});

		const headers = resolveOpenAIResponsesHeaders(model, sampleContext, {
			sessionId: "ses_resp_99",
		});

		expect(headers["x-opencode-session"]).toBe("ses_resp_99");
		expect(headers["User-Agent"]).toBe(HOST_USER_AGENT);
	});

	it("sends x-opencode-session and Astravia User-Agent on google-generative-ai HTTP requests", async () => {
		const { fetch, capturedHeaders } = createCapturingFetch(googleSse);
		const model = makeModel("google-generative-ai", {
			provider: "opencode-go",
			id: "gemini-4-argon",
			baseUrl: "https://opencode.ai/inference/go/google/v1beta",
		});

		vi.stubGlobal("fetch", fetch);
		try {
			const result = await streamSimple(model, sampleContext, {
				apiKey: "oc_sk_test",
				sessionId: "ses_google_7",
			}).result();

			expect(result.stopReason).toBe("stop");
			expect(capturedHeaders).toHaveLength(1);
			expect(capturedHeaders[0]?.get("x-opencode-session")).toBe("ses_google_7");
			expect(capturedHeaders[0]?.get("user-agent")).toBe(HOST_USER_AGENT);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it("resolves OPENCODE_API_KEY for opencode-go via getEnvApiKey", () => {
		const previous = process.env.OPENCODE_API_KEY;
		process.env.OPENCODE_API_KEY = "oc_sk_env_test";
		try {
			expect(getEnvApiKey("opencode-go")).toBe("oc_sk_env_test");
		} finally {
			if (previous === undefined) delete process.env.OPENCODE_API_KEY;
			else process.env.OPENCODE_API_KEY = previous;
		}
	});

	it("reports only the product name when the host has not registered a version", async () => {
		setClientVersion(undefined);
		const { fetch, capturedHeaders } = createCapturingFetch(openAICompletionsSse);
		const model = makeModel("openai-completions", { provider: "opencode-go" });

		await streamSimple(model, sampleContext, { apiKey: "oc_sk_test", sessionId: "ses_cli", fetch }).result();

		expect(capturedHeaders[0]?.get("user-agent")).toBe("Astravia");
	});

	it("preserves explicit caller headers case-insensitively without duplicates", async () => {
		const { fetch, capturedHeaders } = createCapturingFetch(openAICompletionsSse);
		const model = makeModel("openai-completions", {
			provider: "opencode",
			headers: { "X-OpenCode-Session": "explicit-model-session", "user-agent": "CustomAgent/2.0" },
		});

		await streamSimple(model, sampleContext, {
			apiKey: "oc_sk_test",
			sessionId: "ses_ignored",
			fetch,
		}).result();

		expect(capturedHeaders[0]?.get("x-opencode-session")).toBe("explicit-model-session");
		expect(capturedHeaders[0]?.get("user-agent")).toBe("CustomAgent/2.0");
	});

	it("does not inject OpenCode headers for non-OpenCode providers or spoofed URLs", async () => {
		const { fetch, capturedHeaders } = createCapturingFetch(openAICompletionsSse);
		const model = makeModel("openai-completions", {
			provider: "openai",
			baseUrl: "https://not-opencode.ai/v1",
		});

		await streamSimple(model, sampleContext, {
			apiKey: "sk-test",
			sessionId: "ses_other",
			fetch,
		}).result();

		expect(capturedHeaders[0]?.get("x-opencode-session")).toBeNull();
		expect(capturedHeaders[0]?.get("user-agent")).not.toBe(HOST_USER_AGENT);
	});
});
