import type { PluginNetworkApi, PluginNetworkRequest, PluginNetworkResponse } from "@astravia-org/plugin-sdk";
import { describe, expect, it } from "vitest";
import { OpenAiSpeechProvider } from "../src/generation/openai-speech-provider";
import type { ContentSettingsReader } from "../src/settings/content-settings";

function createSettings(values: Record<string, string>): ContentSettingsReader {
	return { get: (key: string) => values[key] };
}

class QueueNetwork implements PluginNetworkApi {
	readonly requests: PluginNetworkRequest[] = [];

	constructor(private readonly responses: PluginNetworkResponse<unknown>[]) {}

	async request<T = unknown>(request: PluginNetworkRequest): Promise<PluginNetworkResponse<T>> {
		this.requests.push(request);
		const response = this.responses.shift();
		if (!response) throw new Error("unexpected network request");
		return response as PluginNetworkResponse<T>;
	}
}

describe("OpenAiSpeechProvider", () => {
	it("lists the speech model and calls the audio/speech endpoint", async () => {
		const network = new QueueNetwork([
			{
				ok: true,
				status: 200,
				statusText: "OK",
				headers: { "content-type": "audio/mpeg" },
				body: "SUQzBAAAAAAA",
			},
		]);
		const provider = new OpenAiSpeechProvider(
			network,
			createSettings({ apiKey: "sk-test", model: "tts-1" }),
			{
				id: "openai-audio",
				baseUrl: "https://api.openai.com/v1",
				apiKeySetting: "apiKey",
				modelSetting: "model",
			},
		);

		expect(provider.listModels()).toEqual([
			expect.objectContaining({ providerId: "openai-audio", outputKind: "audio", modelId: "tts-1" }),
		]);
		const result = await provider.generate({
			modeId: "text-to-speech",
			providerId: "openai-audio",
			modelId: "tts-1",
			prompt: "你好，世界",
			voice: "nova",
			references: [],
		});

		expect(result).toEqual({
			kind: "audio",
			mimeType: "audio/mpeg",
			source: { type: "inline", data: "SUQzBAAAAAAA" },
		});
		expect(network.requests[0]).toMatchObject({
			url: "https://api.openai.com/v1/audio/speech",
			method: "POST",
			headers: { Authorization: "Bearer sk-test" },
			body: {
				type: "json",
				value: { model: "tts-1", input: "你好，世界", voice: "nova", response_format: "mp3" },
			},
		});
	});

	it("hides the model and fails before network calls when config is missing", async () => {
		const network = new QueueNetwork([]);
		const provider = new OpenAiSpeechProvider(network, createSettings({ model: "tts-1" }), {
			id: "openai-audio",
			baseUrl: "https://api.openai.com/v1",
			apiKeySetting: "apiKey",
			modelSetting: "model",
		});
		expect(provider.listModels()).toEqual([]);
		await expect(
			provider.generate({
				modeId: "text-to-speech",
				providerId: "openai-audio",
				modelId: "tts-1",
				prompt: "你好",
				references: [],
			}),
		).rejects.toThrow("API key is not configured");
		expect(network.requests).toHaveLength(0);
	});
});
