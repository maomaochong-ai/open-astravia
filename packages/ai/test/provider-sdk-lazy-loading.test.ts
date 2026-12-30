import { describe, expect, it } from "vitest";
import { createAnthropicClient } from "../src/providers/anthropic/client.js";
import { createOpenAIResponsesClient } from "../src/providers/openai-responses/request.js";
import {
	getLoadedAnthropicSdk,
	getLoadedOpenAISdk,
	loadBedrockRuntimeSdk,
	loadGoogleGenAISdk,
	loadOpenAISdk,
} from "../src/providers/sdk-loaders.js";
import type { Model } from "../src/types.js";

const modelDefaults = {
	id: "test-model",
	name: "Test model",
	provider: "test-provider",
	baseUrl: "https://provider.test/v1",
	reasoning: false,
	input: ["text"] as Array<"text" | "image">,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	contextWindow: 1_000,
};

const responsesModel: Model<"openai-responses"> = { ...modelDefaults, api: "openai-responses" };
const anthropicModel: Model<"anthropic-messages"> = { ...modelDefaults, api: "anthropic-messages" };

describe("provider SDK lazy loading", () => {
	it("does not evaluate SDKs before the first request", async () => {
		expect(getLoadedOpenAISdk()).toBeUndefined();
		expect(getLoadedAnthropicSdk()).toBeUndefined();

		// Invalid options are rejected before the SDK is imported.
		await expect(
			createOpenAIResponsesClient(responsesModel, { messages: [] }, "key", { maxRetries: -1 }),
		).rejects.toThrow("maxRetries must be a non-negative safe integer");
		expect(getLoadedOpenAISdk()).toBeUndefined();
	});

	it("loads only the requested SDK on first use and reuses the cached module", async () => {
		const context = { messages: [] };
		const firstClient = await createOpenAIResponsesClient(responsesModel, context, "key");
		const loadedOpenAI = getLoadedOpenAISdk();
		if (!loadedOpenAI) throw new Error("expected the OpenAI SDK to be loaded");
		expect(firstClient).toBeInstanceOf(loadedOpenAI.default);
		expect(getLoadedAnthropicSdk()).toBeUndefined();

		const secondClient = await createOpenAIResponsesClient(responsesModel, context, "key");
		expect(secondClient).toBeInstanceOf(loadedOpenAI.default);
		expect(getLoadedOpenAISdk()).toBe(loadedOpenAI);
		expect(await loadOpenAISdk()).toBe(loadedOpenAI);
		expect(getLoadedAnthropicSdk()).toBeUndefined();

		const { client, isOAuthToken } = await createAnthropicClient(anthropicModel, "key", false);
		const loadedAnthropic = getLoadedAnthropicSdk();
		if (!loadedAnthropic) throw new Error("expected the Anthropic SDK to be loaded");
		expect(client).toBeInstanceOf(loadedAnthropic.default);
		expect(isOAuthToken).toBe(false);
		expect(getLoadedOpenAISdk()).toBe(loadedOpenAI);
	});

	it("caches Google GenAI and Bedrock SDK module loads", async () => {
		const firstGooglePromise = loadGoogleGenAISdk();
		expect(loadGoogleGenAISdk()).toBe(firstGooglePromise);
		const google = await firstGooglePromise;
		expect(typeof google.GoogleGenAI).toBe("function");
		expect(loadGoogleGenAISdk()).toBe(firstGooglePromise);

		const firstBedrockPromise = loadBedrockRuntimeSdk();
		expect(loadBedrockRuntimeSdk()).toBe(firstBedrockPromise);
		const bedrock = await firstBedrockPromise;
		expect(typeof bedrock.BedrockRuntimeClient).toBe("function");
		expect(typeof bedrock.ConverseStreamCommand).toBe("function");
		expect(loadBedrockRuntimeSdk()).toBe(firstBedrockPromise);
	});
});
