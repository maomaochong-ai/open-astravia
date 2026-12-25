import type {
	PluginCommandApi,
	PluginFsApi,
	PluginJobsApi,
	PluginMediaApi,
	PluginMediaProviderDescriptor,
	PluginNetworkApi,
} from "@astravia-org/plugin-sdk";
import { LocalH3Provider } from "../local-h3/h3-provider";
import type { ContentSettingsReader } from "../settings/content-settings";
import { GeminiProvider } from "./gemini-provider";
import { HostMediaProvider } from "./host-media-provider";
import { OPENAI_IMAGE_MODELS } from "./model-catalog";
import { NewApiVideoProvider } from "./newapi-video-provider";
import { OpenAiImageProvider } from "./openai-image-provider";
import { OpenAiSpeechProvider } from "./openai-speech-provider";
import { ContentProviderRegistry } from "./provider-registry";
import { ReplicateProvider } from "./replicate-provider";

export function createContentProviderRegistry(
	network: PluginNetworkApi,
	settings: ContentSettingsReader,
	media: PluginMediaApi,
	jobs: PluginJobsApi,
	mediaProviders: readonly PluginMediaProviderDescriptor[],
	command: Pick<PluginCommandApi, "spawn">,
	fs: PluginFsApi,
): ContentProviderRegistry {
	const registry = new ContentProviderRegistry();
	registry.register(
		new OpenAiImageProvider(network, settings, {
			id: "openai",
			baseUrl: "https://api.openai.com/v1",
			apiKeySetting: "openaiApiKey",
			modelSetting: "openaiModel",
			models: OPENAI_IMAGE_MODELS,
		}),
	);
	registry.register(
		new OpenAiImageProvider(network, settings, {
			id: "custom",
			baseUrlSetting: "customBaseUrl",
			apiKeySetting: "customApiKey",
			modelSetting: "customModel",
		}),
	);
	registry.register(new ReplicateProvider(network, settings, { apiTokenSetting: "replicateApiToken" }));
	registry.register(new GeminiProvider(network, settings, { apiKeySetting: "googleApiKey" }));
	registry.register(
		new NewApiVideoProvider(network, settings, {
			id: "custom-video",
			baseUrlSetting: "customBaseUrl",
			apiKeySetting: "customApiKey",
			modelSetting: "customVideoModel",
		}),
	);
	const hostMediaProvider = new HostMediaProvider(media, jobs, mediaProviders);
	// Keep the adapter registered even during the brief provider-registration gap
	// after a renderer reload so persisted host jobs can resume by stable ID.
	registry.register(hostMediaProvider);
	registry.register(
		new OpenAiSpeechProvider(network, settings, {
			id: "openai-audio",
			baseUrl: "https://api.openai.com/v1",
			apiKeySetting: "openaiApiKey",
			modelSetting: "openaiAudioModel",
			defaultModel: "tts-1",
		}),
	);
	registry.register(
		new OpenAiSpeechProvider(network, settings, {
			id: "custom-audio",
			baseUrlSetting: "customBaseUrl",
			apiKeySetting: "customApiKey",
			modelSetting: "customAudioModel",
			defaultModel: "tts-1",
		}),
	);
	registry.register(new LocalH3Provider({ command, fs, settings }));
	return registry;
}
