import { describe, expect, it } from "vitest";
import { buildOpenAICompletionsParams } from "../src/providers/openai-completions/request.js";
import type { Context, Model } from "../src/types.js";

function model(overrides: Partial<Model<"openai-completions">> = {}): Model<"openai-completions"> {
	return {
		id: "gpt-4o-mini",
		name: "GPT-4o mini",
		api: "openai-completions",
		provider: "openai",
		baseUrl: "https://relay.example.com/v1",
		reasoning: false,
		input: ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 128_000,
		maxTokens: 16_384,
		...overrides,
	};
}

const context: Context = {
	messages: [{ role: "user", content: "Hello", timestamp: 1 }],
};

describe("openai-completions prompt_cache_key", () => {
	it("sends the session's cache key through an OpenAI-compatible relay", () => {
		const params = buildOpenAICompletionsParams(model(), context, { sessionId: "session-1" }) as unknown as Record<
			string,
			unknown
		>;
		expect(params.prompt_cache_key).toBe("session-1");
	});

	it("prefers the explicit cache partition over the session id", () => {
		const params = buildOpenAICompletionsParams(model(), context, {
			sessionId: "session-1",
			promptCacheKey: "shared-prefix",
		}) as unknown as Record<string, unknown>;
		expect(params.prompt_cache_key).toBe("shared-prefix");
	});

	it("omits the key when cache retention is disabled or the provider does not support it", () => {
		const disabled = buildOpenAICompletionsParams(model(), context, {
			sessionId: "session-1",
			cacheRetention: "none",
		}) as unknown as Record<string, unknown>;
		expect(disabled.prompt_cache_key).toBeUndefined();

		const nonStandard = buildOpenAICompletionsParams(
			model({ provider: "deepseek", baseUrl: "https://api.deepseek.com/v1" }),
			context,
			{ sessionId: "session-1" },
		) as unknown as Record<string, unknown>;
		expect(nonStandard.prompt_cache_key).toBeUndefined();

		const explicitlyDisabled = buildOpenAICompletionsParams(
			model({ compat: { supportsPromptCacheKey: false } }),
			context,
			{ sessionId: "session-1" },
		) as unknown as Record<string, unknown>;
		expect(explicitlyDisabled.prompt_cache_key).toBeUndefined();
	});
});
