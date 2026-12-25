import type { PluginNetworkApi } from "@astravia-org/plugin-sdk";
import type { ContentSettingsReader } from "../settings/content-settings";
import type {
	ContentGenerationRequest,
	ContentModelDescriptor,
	ContentProviderAdapter,
	GeneratedContent,
} from "./types";

interface OpenAiSpeechProviderOptions {
	id: string;
	baseUrl?: string;
	baseUrlSetting?: string;
	apiKeySetting: string;
	modelSetting?: string;
	defaultModel?: string;
}

function readSetting(settings: ContentSettingsReader, key: string): string {
	const value = settings.get(key);
	return typeof value === "string" ? value.trim() : "";
}

export class OpenAiSpeechProvider implements ContentProviderAdapter {
	readonly id: string;

	constructor(
		private readonly network: PluginNetworkApi,
		private readonly settings: ContentSettingsReader,
		private readonly options: OpenAiSpeechProviderOptions,
	) {
		this.id = options.id;
	}

	private resolveModel(): string {
		const configured = this.options.modelSetting
			? readSetting(this.settings, this.options.modelSetting) || this.options.defaultModel
			: this.options.defaultModel;
		return configured?.trim() || "";
	}

	listModels(): readonly ContentModelDescriptor[] {
		const apiKey = readSetting(this.settings, this.options.apiKeySetting);
		const baseUrl = this.options.baseUrlSetting
			? readSetting(this.settings, this.options.baseUrlSetting)
			: this.options.baseUrl;
		const modelId = this.resolveModel();
		if (!apiKey || !baseUrl?.trim() || !modelId) return [];
		return [
			{
				providerId: this.id,
				modelId,
				displayName: modelId,
				outputKind: "audio",
				modes: [{ id: "text-to-speech", inputs: [] }],
				aspectRatios: [],
			},
		];
	}

	async generate(request: ContentGenerationRequest): Promise<GeneratedContent> {
		if (request.modeId !== "text-to-speech") {
			throw new Error(`unsupported speech generation mode: ${request.modeId}`);
		}
		const apiKey = readSetting(this.settings, this.options.apiKeySetting);
		const configuredBaseUrl = this.options.baseUrlSetting
			? readSetting(this.settings, this.options.baseUrlSetting)
			: this.options.baseUrl;
		const baseUrl = configuredBaseUrl?.replace(/\/+$/, "");
		if (!apiKey) throw new Error(`speech provider API key is not configured: ${this.id}`);
		if (!baseUrl) throw new Error(`speech provider base URL is not configured: ${this.id}`);
		const response = await this.network.request<string>({
			url: `${baseUrl}/audio/speech`,
			method: "POST",
			headers: { Authorization: `Bearer ${apiKey}` },
			body: {
				type: "json",
				value: {
					model: request.modelId,
					input: request.prompt,
					voice: request.voice?.trim() || "alloy",
					response_format: "mp3",
				},
			},
			responseType: "base64",
			timeoutMs: 600_000,
		});
		if (!response.ok) throw new Error(`speech provider returned HTTP ${response.status}`);
		if (!response.body) throw new Error("speech provider returned empty audio data");
		const header = response.headers["content-type"];
		const mimeType = header?.startsWith("audio/") ? header.split(";")[0]! : "audio/mpeg";
		return {
			kind: "audio",
			mimeType,
			source: { type: "inline", data: response.body },
		};
	}
}
