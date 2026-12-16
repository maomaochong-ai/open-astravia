import { afterEach, describe, expect, it } from "vitest";
import { registerApiProvider } from "../src/api-registry.js";
import { resetApiProviders } from "../src/providers/register-builtins.js";
import { apiHonorsGatewayUrl, streamSimple } from "../src/stream.js";
import { createProviderTestTransport, errorResponse } from "../src/testing/provider-test-transport.js";
import type { Api, Context, Model, SimpleStreamOptions } from "../src/types.js";
import { AssistantMessageEventStream } from "../src/utils/event-stream.js";

const PROVIDER_ORIGIN = "https://provider.test";
const GATEWAY_ORIGIN = "http://127.0.0.1:4010";

const context: Context = {
	systemPrompt: "Be concise.",
	messages: [{ role: "user", content: "Hello", timestamp: 1 }],
};

interface Fixture {
	readonly api: Api;
	readonly provider: string;
	readonly options?: SimpleStreamOptions;
}

/** Every built-in API whose transport can be observed through an injected fetch. */
const fixtures: readonly Fixture[] = [
	{ api: "anthropic-messages", provider: "anthropic" },
	{ api: "openai-completions", provider: "openai-compatible" },
	{ api: "openai-responses", provider: "openai" },
	{ api: "openai-completions-deepseek", provider: "deepseek" },
	{ api: "qwen-openai-completions", provider: "qwen" },
	{ api: "zai-openai-completions", provider: "zai" },
	{ api: "zhipu-openai-completions", provider: "zhipu" },
	{ api: "nvidia-openai-responses", provider: "nvidia" },
	{ api: "azure-openai-responses", provider: "azure-openai-responses" },
	{
		api: "openai-codex-responses",
		provider: "openai-codex",
		options: { apiKey: codexToken(), transport: "sse" },
	},
];

describe("apiHonorsGatewayUrl", () => {
	afterEach(() => resetApiProviders());

	it("names the APIs a host may put a gateway in front of", () => {
		expect(fixtures.filter((fixture) => apiHonorsGatewayUrl(fixture.api)).map((fixture) => fixture.api)).toEqual([
			"anthropic-messages",
			"openai-completions",
			"openai-responses",
			"openai-completions-deepseek",
			"qwen-openai-completions",
			"zai-openai-completions",
			"zhipu-openai-completions",
			"nvidia-openai-responses",
		]);
		for (const api of ["google-generative-ai", "google-vertex", "google-gemini-cli", "bedrock-converse-stream"]) {
			expect(apiHonorsGatewayUrl(api)).toBe(false);
		}
		expect(apiHonorsGatewayUrl("an-api-nobody-registered")).toBe(false);
	});

	for (const fixture of fixtures) {
		it(`matches where a ${fixture.api} request with a gatewayUrl is sent`, async () => {
			const transport = createProviderTestTransport([errorResponse(400, { error: { message: "stop here" } })]);

			await streamSimple(model(fixture), context, { apiKey: "test", ...fixture.options, fetch: transport.fetch })
				.result()
				.catch(() => undefined);

			const requestUrl = new URL(transport.requests[0]?.url ?? "about:blank");
			expect(requestUrl.origin).toBe(apiHonorsGatewayUrl(fixture.api) ? GATEWAY_ORIGIN : PROVIDER_ORIGIN);
		});
	}

	it("keeps the provider's own path behind the gateway path", async () => {
		const transport = createProviderTestTransport([errorResponse(400, { error: { message: "stop here" } })]);

		await streamSimple(model({ api: "openai-completions", provider: "openai-compatible" }), context, {
			apiKey: "test",
			fetch: transport.fetch,
		})
			.result()
			.catch(() => undefined);

		expect(transport.requests[0]?.url).toBe(`${GATEWAY_ORIGIN}/route/${PROVIDER_ORIGIN}/v1/chat/completions`);
	});

	it("stops vouching for an API once an extension answers its calls", () => {
		registerApiProvider(
			{
				api: "openai-completions",
				stream: () => new AssistantMessageEventStream(),
				streamSimple: () => new AssistantMessageEventStream(),
			},
			"gateway-url-test",
		);

		expect(apiHonorsGatewayUrl("openai-completions")).toBe(false);
	});
});

function model(fixture: Fixture): Model<Api> {
	return {
		id: "test-model",
		name: "Test Model",
		api: fixture.api,
		provider: fixture.provider,
		baseUrl: `${PROVIDER_ORIGIN}/v1`,
		gatewayUrl: `${GATEWAY_ORIGIN}/route/${PROVIDER_ORIGIN}/v1`,
		reasoning: false,
		input: ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 1_000,
		maxTokens: 100,
	};
}

function codexToken(): string {
	const payload = Buffer.from(
		JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "account-1" } }),
		"utf8",
	).toString("base64");
	return `header.${payload}.signature`;
}
