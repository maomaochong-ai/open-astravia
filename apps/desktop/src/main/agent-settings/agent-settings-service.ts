import type {
	AgentExperimentalSettings,
	AgentExperimentalSettingsUpdate,
	ImageGenerationSettings,
	ImageGenerationSettingsUpdate,
	VideoGenerationSettings,
	VideoGenerationSettingsUpdate,
} from "@astravia-org/capability-sdk";
import {
	type DesktopConfig,
	type DesktopConfigUpdater,
	normalizeExperimental,
	normalizeImageGeneration,
	normalizeVideoGeneration,
	readDesktopConfig,
	updateDesktopConfig,
	type VideoGenerationConfig,
} from "../config/desktop-config-store.js";

export interface AgentSettingsServiceOptions {
	readonly readConfig: () => Promise<DesktopConfig>;
	readonly updateConfig: (update: DesktopConfigUpdater) => Promise<DesktopConfig>;
}

const VIDEO_ROUTE_FIELDS = [
	["textToVideoProviderId", "textToVideoModelId"],
	["imageToVideoProviderId", "imageToVideoModelId"],
	["referenceToVideoProviderId", "referenceToVideoModelId"],
	["videoToVideoProviderId", "videoToVideoModelId"],
] as const;

function mergeVideoGenerationRoute(
	current: VideoGenerationConfig,
	input: VideoGenerationSettingsUpdate,
): VideoGenerationConfig {
	const next = { ...current };
	for (const [providerKey, modelKey] of VIDEO_ROUTE_FIELDS) {
		const provider = input[providerKey];
		const model = input[modelKey];
		if (provider === null) delete next[providerKey];
		else if (provider !== undefined) next[providerKey] = provider;
		if (model === null || (provider !== undefined && model === undefined)) delete next[modelKey];
		else if (model !== undefined) next[modelKey] = model;
	}
	return normalizeVideoGeneration(next);
}

function normalizeAgentExperimentalSettings(value: unknown): AgentExperimentalSettings {
	const settings = normalizeExperimental(value);
	return {
		astraviaCli: settings.astraviaCli ?? true,
		promptPrediction: settings.promptPrediction ?? false,
		agentSkills: settings.agentSkills ?? true,
	};
}

export class AgentSettingsService {
	constructor(private readonly options: AgentSettingsServiceOptions) {}

	async getExperimental(): Promise<AgentExperimentalSettings> {
		const config = await this.options.readConfig();
		return normalizeAgentExperimentalSettings(config.experimental);
	}

	async setExperimental(input: AgentExperimentalSettingsUpdate): Promise<AgentExperimentalSettings> {
		const config = await this.options.updateConfig((current) => ({
			...current,
			experimental: normalizeAgentExperimentalSettings({ ...current.experimental, ...input }),
		}));
		return normalizeAgentExperimentalSettings(config.experimental);
	}

	async getImageGeneration(): Promise<ImageGenerationSettings> {
		const config = await this.options.readConfig();
		return normalizeImageGeneration(config.imageGeneration);
	}

	async setImageGeneration(input: ImageGenerationSettingsUpdate): Promise<ImageGenerationSettings> {
		const config = await this.options.updateConfig((current) => {
			const currentSettings = normalizeImageGeneration(current.imageGeneration);
			const imageGeneration = normalizeImageGeneration({
				...currentSettings,
				...(input.textToImageProviderId === null
					? { textToImageProviderId: undefined }
					: input.textToImageProviderId !== undefined
						? { textToImageProviderId: input.textToImageProviderId }
						: {}),
				...(input.textToImageModelId === null ||
				(input.textToImageProviderId !== undefined && input.textToImageModelId === undefined)
					? { textToImageModelId: undefined }
					: input.textToImageModelId !== undefined
						? { textToImageModelId: input.textToImageModelId }
						: {}),
				...(input.imageToImageProviderId === null
					? { imageToImageProviderId: undefined }
					: input.imageToImageProviderId !== undefined
						? { imageToImageProviderId: input.imageToImageProviderId }
						: {}),
				...(input.imageToImageModelId === null ||
				(input.imageToImageProviderId !== undefined && input.imageToImageModelId === undefined)
					? { imageToImageModelId: undefined }
					: input.imageToImageModelId !== undefined
						? { imageToImageModelId: input.imageToImageModelId }
						: {}),
			});
			return { ...current, imageGeneration };
		});
		return normalizeImageGeneration(config.imageGeneration);
	}

	async getVideoGeneration(): Promise<VideoGenerationSettings> {
		const config = await this.options.readConfig();
		return normalizeVideoGeneration(config.videoGeneration);
	}

	async setVideoGeneration(input: VideoGenerationSettingsUpdate): Promise<VideoGenerationSettings> {
		const config = await this.options.updateConfig((current) => ({
			...current,
			videoGeneration: mergeVideoGenerationRoute(normalizeVideoGeneration(current.videoGeneration), input),
		}));
		return normalizeVideoGeneration(config.videoGeneration);
	}
}

let desktopAgentSettingsService: AgentSettingsService | undefined;

export function getDesktopAgentSettingsService(): AgentSettingsService {
	desktopAgentSettingsService ??= new AgentSettingsService({
		readConfig: readDesktopConfig,
		updateConfig: updateDesktopConfig,
	});
	return desktopAgentSettingsService;
}
