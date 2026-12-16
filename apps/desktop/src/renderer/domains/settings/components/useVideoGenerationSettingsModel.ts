import type { MediaProviderDescriptor } from "@astravia-org/capability-sdk";
import type {
	CustomVideoModelConfig,
	CustomVideoProviderSummary,
	VideoGenerationMode,
	VideoProtocolId,
	VideoServiceTemplate,
} from "@preload/api-types/media.js";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { SETTINGS_SECTION } from "../registry";
import { recordSettingsUsage } from "./recordSettingsUsage";

export const AUTO_VIDEO_PROVIDER_ID = "__auto__";

export const VIDEO_ROUTE_MODES = ["text-to-video", "image-to-video", "reference-to-video", "video-to-video"] as const;

export type VideoRouteMode = (typeof VIDEO_ROUTE_MODES)[number];

export interface VideoGenerationProviderOption {
	value: string;
	label: string;
}

export interface CustomVideoProviderDraft {
	id?: string;
	templateId?: string;
	name: string;
	baseUrl: string;
	apiKey: string;
	model: string;
	protocol: VideoProtocolId;
	modes: VideoGenerationMode[];
	/** 模板或编辑已有服务时保留的多模型定义。 */
	preservedModels?: CustomVideoModelConfig[];
	hasStoredApiKey: boolean;
}

export const VIDEO_PROTOCOL_OPTIONS: readonly { value: VideoProtocolId; label: string }[] = [
	{ value: "auto", label: "Auto-detect" },
	{ value: "openai-videos", label: "OpenAI Videos / Sora" },
	{ value: "newapi-video", label: "NewAPI Video Generations" },
	{ value: "minimax-video", label: "MiniMax Video" },
	{ value: "minimax-hailuo-video-v2", label: "MiniMax Hailuo V2 / H3" },
	{ value: "volcengine-ark-video", label: "Volcengine Ark Video (Seedance 2.0)" },
	{ value: "volcengine-ark-seedance-25", label: "Volcengine Ark Video (Seedance 2.5)" },
	{ value: "dashscope-wan3-video", label: "DashScope Wan 3.0" },
	{ value: "dashscope-minimax-video", label: "DashScope MiniMax H3" },
	{ value: "kling-v4-official", label: "Kling 4.0" },
	{ value: "gemini-veo", label: "Google Gemini Veo" },
	{ value: "runway-video", label: "Runway Video" },
	{ value: "luma-dream-machine", label: "Luma Dream Machine" },
	{ value: "pika-via-fal", label: "Pika via fal.ai" },
	{ value: "vidu-video", label: "Vidu Video" },
];

type RoutePatch = {
	textToVideoProviderId?: string | null;
	textToVideoModelId?: string | null;
	imageToVideoProviderId?: string | null;
	imageToVideoModelId?: string | null;
	referenceToVideoProviderId?: string | null;
	referenceToVideoModelId?: string | null;
	videoToVideoProviderId?: string | null;
	videoToVideoModelId?: string | null;
};

type RouteKey = {
	providerId: keyof RoutePatch;
	modelId: keyof RoutePatch;
};

const ROUTE_KEYS: Record<VideoRouteMode, RouteKey> = {
	"text-to-video": { providerId: "textToVideoProviderId", modelId: "textToVideoModelId" },
	"image-to-video": { providerId: "imageToVideoProviderId", modelId: "imageToVideoModelId" },
	"reference-to-video": { providerId: "referenceToVideoProviderId", modelId: "referenceToVideoModelId" },
	"video-to-video": { providerId: "videoToVideoProviderId", modelId: "videoToVideoModelId" },
};

type CustomLabelKey =
	| "add"
	| "apiKey"
	| "autoProtocol"
	| "apiKeyKeepHint"
	| "baseUrl"
	| "cancel"
	| "delete"
	| "description"
	| "edit"
	| "model"
	| "name"
	| "namePlaceholder"
	| "protocol"
	| "protocolHint"
	| "save"
	| "serviceTemplate"
	| "serviceTemplateCustom"
	| "supportsImageToVideo"
	| "supportsReferenceToVideo"
	| "supportsTextToVideo"
	| "supportsVideoToVideo"
	| "title";

const CUSTOM_LABEL_KEYS: readonly CustomLabelKey[] = [
	"add",
	"apiKey",
	"autoProtocol",
	"apiKeyKeepHint",
	"baseUrl",
	"cancel",
	"delete",
	"description",
	"edit",
	"model",
	"name",
	"namePlaceholder",
	"protocol",
	"protocolHint",
	"save",
	"serviceTemplate",
	"serviceTemplateCustom",
	"supportsImageToVideo",
	"supportsReferenceToVideo",
	"supportsTextToVideo",
	"supportsVideoToVideo",
	"title",
];

export interface VideoGenerationSettingsModel {
	custom: {
		providers: readonly CustomVideoProviderSummary[];
		templates: readonly VideoServiceTemplate[];
		draft: CustomVideoProviderDraft | null;
		error: string | null;
		saving: boolean;
		startAdd: (templateId?: string) => void;
		startEdit: (id: string) => void;
		cancel: () => void;
		updateDraft: (patch: Partial<CustomVideoProviderDraft>) => void;
		save: () => Promise<void>;
		remove: (id: string) => Promise<void>;
		labels: Record<CustomLabelKey, string>;
		protocolOptions: readonly { value: VideoProtocolId; label: string }[];
	};
	actions: {
		setRoute: (mode: VideoRouteMode, value: string) => Promise<void>;
	};
	routeOptions: Record<VideoRouteMode, readonly VideoGenerationProviderOption[]>;
	routeValues: Record<VideoRouteMode, string>;
	labels: Record<
		VideoRouteMode | "description" | "loading" | "noProviders" | "title" | "unavailable" | "auto",
		string
	>;
	protocolOptions: readonly { value: VideoProtocolId; label: string }[];
	loading: boolean;
}

function supportsMode(provider: MediaProviderDescriptor, mode: VideoGenerationMode): boolean {
	return provider.capabilities.some(
		(capability) =>
			capability.operation === "generate" && capability.kind === "video" && capability.modes.includes(mode),
	);
}

function routeId(route: { providerId?: string; modelId?: string }): string {
	if (!route.providerId) return AUTO_VIDEO_PROVIDER_ID;
	return route.modelId
		? `${encodeURIComponent(route.providerId)}::${encodeURIComponent(route.modelId)}`
		: encodeURIComponent(route.providerId);
}

function parseRouteId(value: string): { providerId?: string; modelId?: string } {
	if (value === AUTO_VIDEO_PROVIDER_ID) return {};
	const [providerId, modelId] = value.split("::", 2);
	return { providerId: decodeURIComponent(providerId), ...(modelId ? { modelId: decodeURIComponent(modelId) } : {}) };
}

function defaultModelId(provider: MediaProviderDescriptor, mode: VideoGenerationMode): string | undefined {
	for (const capability of provider.capabilities) {
		if (capability.operation === "generate" && capability.kind === "video" && capability.modes.includes(mode)) {
			return capability.defaultModelId;
		}
	}
	return undefined;
}

function selectedRouteId(
	providers: readonly MediaProviderDescriptor[],
	mode: VideoGenerationMode,
	providerId: string | undefined,
	modelId: string | undefined,
): string {
	const provider = providers.find((candidate) => candidate.id === providerId);
	return routeId({ providerId, modelId: modelId ?? (provider ? defaultModelId(provider, mode) : undefined) });
}

function optionsForMode(
	providers: readonly MediaProviderDescriptor[],
	mode: VideoGenerationMode,
	selectedProviderId: string | undefined,
	selectedModelId: string | undefined,
	unavailableLabel: string,
): VideoGenerationProviderOption[] {
	const options: VideoGenerationProviderOption[] = [{ value: AUTO_VIDEO_PROVIDER_ID, label: "" }];
	const candidates = providers.flatMap((provider) => {
		if (!supportsMode(provider, mode)) return [];
		const providerLabel = provider.displayName ?? provider.id;
		const models = provider.capabilities.flatMap((capability) =>
			capability.operation === "generate" && capability.kind === "video"
				? (capability.models ?? []).filter((model) => model.modes.includes(mode))
				: [],
		);
		if (models.length === 0) return [{ value: routeId({ providerId: provider.id }), label: providerLabel }];
		return models.map((model) => ({
			value: routeId({ providerId: provider.id, modelId: model.id }),
			label: `${model.sourceDisplayName ?? providerLabel} · ${model.displayName ?? model.id}`,
		}));
	});
	const selectedProvider = providers.find((provider) => provider.id === selectedProviderId);
	const selectedValue = routeId({
		providerId: selectedProviderId,
		modelId: selectedModelId ?? (selectedProvider ? defaultModelId(selectedProvider, mode) : undefined),
	});
	if (selectedProviderId && !candidates.some((candidate) => candidate.value === selectedValue)) {
		options.push({ value: selectedValue, label: `${selectedModelId ?? selectedProviderId} (${unavailableLabel})` });
	}
	return options.concat(candidates);
}

export function useVideoGenerationSettingsModel(): VideoGenerationSettingsModel {
	const { t } = useTranslation("settings");
	const [providers, setProviders] = useState<MediaProviderDescriptor[]>([]);
	const [routeState, setRouteState] = useState<RoutePatch>({});
	const [loading, setLoading] = useState(true);
	const [customProviders, setCustomProviders] = useState<CustomVideoProviderSummary[]>([]);
	const [templates, setTemplates] = useState<readonly VideoServiceTemplate[]>([]);
	const [draft, setDraft] = useState<CustomVideoProviderDraft | null>(null);
	const [customError, setCustomError] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);

	const load = useCallback(async () => {
		setLoading(true);
		try {
			const [nextProviders, config, nextTemplates] = await Promise.all([
				window.astravia.media.listProviders(),
				window.astravia.config.get(),
				window.astravia.media.listVideoServiceTemplates?.().catch(() => []) ?? Promise.resolve([]),
			]);
			setProviders(nextProviders);
			setTemplates(nextTemplates ?? []);
			try {
				const nextCustomProviders = await window.astravia.media.customVideoProviders?.list();
				setCustomProviders(nextCustomProviders ?? []);
			} catch {
				setCustomProviders([]);
			}
			setRouteState((config.videoGeneration ?? {}) as RoutePatch);
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		void load();
		return window.astravia.plugins.onMediaProvidersChanged(() => void load());
	}, [load]);

	const setRoute = useCallback(
		async (mode: VideoRouteMode, value: string): Promise<void> => {
			const route = parseRouteId(value);
			const keys = ROUTE_KEYS[mode];
			const providerId = route.providerId ?? null;
			const modelId = route.modelId ?? null;
			setRouteState((current) => ({
				...current,
				[keys.providerId]: route.providerId,
				[keys.modelId]: route.modelId,
			}));
			const patch: RoutePatch = { [keys.providerId]: providerId, [keys.modelId]: modelId };
			try {
				await window.astravia.config.set({ videoGeneration: patch });
				recordSettingsUsage({ tab: "agent", action: providerId ? "selected" : "reset", target: mode });
			} catch {
				await load();
			}
		},
		[load],
	);

	const startAdd = useCallback(
		(templateId?: string) => {
			setCustomError(null);
			const template = templateId ? templates.find((candidate) => candidate.id === templateId) : undefined;
			const firstModel = template?.models[0];
			setDraft({
				...(template ? { templateId: template.id } : {}),
				name: template?.name ?? "",
				baseUrl: template?.baseUrl ?? "",
				apiKey: "",
				model: firstModel?.modelId ?? "",
				protocol: firstModel?.protocol ?? "auto",
				modes: firstModel ? [...firstModel.modes] : ["text-to-video"],
				...(template ? { preservedModels: [...template.models] } : {}),
				hasStoredApiKey: false,
			});
		},
		[templates],
	);

	const startEdit = useCallback(
		(id: string) => {
			const entry = customProviders.find((candidate) => candidate.id === id);
			if (!entry) return;
			const firstModel = entry.models[0];
			setCustomError(null);
			setDraft({
				id: entry.id,
				name: entry.name,
				baseUrl: entry.baseUrl,
				apiKey: "",
				model: firstModel?.modelId ?? "",
				protocol: firstModel?.protocol ?? "auto",
				modes: firstModel ? [...firstModel.modes] : ["text-to-video"],
				...(entry.models.length > 1 ? { preservedModels: [...entry.models] } : {}),
				hasStoredApiKey: entry.hasApiKey,
			});
		},
		[customProviders],
	);

	const cancelDraft = useCallback(() => {
		setDraft(null);
		setCustomError(null);
	}, []);

	const updateDraft = useCallback((patch: Partial<CustomVideoProviderDraft>) => {
		setDraft((current) => (current ? { ...current, ...patch } : current));
	}, []);

	const saveDraft = useCallback(async (): Promise<void> => {
		if (!draft) return;
		const name = draft.name.trim();
		const model = draft.model.trim();
		const baseUrl = draft.baseUrl.trim();
		const apiKey = draft.apiKey.trim();
		if (!name || !baseUrl) return setCustomError(t("agentSettings.videoGeneration.custom.errors.required"));
		if (!/^https?:\/\//i.test(baseUrl)) {
			return setCustomError(t("agentSettings.videoGeneration.custom.errors.baseUrl"));
		}
		let models: CustomVideoModelConfig[];
		if (draft.preservedModels && draft.preservedModels.length > 0) {
			models = [...draft.preservedModels];
		} else {
			if (!model) return setCustomError(t("agentSettings.videoGeneration.custom.errors.model"));
			if (draft.modes.length === 0)
				return setCustomError(t("agentSettings.videoGeneration.custom.errors.capability"));
			models = [
				{
					modelId: model,
					displayName: model,
					protocol: draft.protocol,
					modes: [...draft.modes],
					aspectRatios: ["adaptive", "21:9", "16:9", "4:3", "1:1", "3:4", "9:16"],
					resolutions: ["480p", "720p", "1080p"],
					defaultResolution: "720p",
					durationsSeconds: [4, 5, 6, 8, 10, 12, 15],
				},
			];
		}
		if (!apiKey && !draft.hasStoredApiKey) {
			return setCustomError(t("agentSettings.videoGeneration.custom.errors.apiKey"));
		}
		setSaving(true);
		setCustomError(null);
		try {
			await window.astravia.media.customVideoProviders.save({
				...(draft.id ? { id: draft.id } : {}),
				name,
				baseUrl,
				models,
				...(apiKey ? { apiKey } : {}),
			});
			setDraft(null);
			recordSettingsUsage({ tab: "agent", action: "saved", target: "custom-video-provider" });
			await load();
		} catch (error) {
			const message =
				error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': /, "") : "";
			setCustomError(t("agentSettings.videoGeneration.custom.errors.saveFailed", { message }));
		} finally {
			setSaving(false);
		}
	}, [draft, load, t]);

	const removeCustom = useCallback(
		async (id: string): Promise<void> => {
			try {
				await window.astravia.media.customVideoProviders.remove(id);
				recordSettingsUsage({ tab: "agent", action: "deleted", target: "custom-video-provider" });
			} finally {
				await load();
			}
		},
		[load],
	);

	const customLabels = useMemo(
		() =>
			Object.fromEntries(
				CUSTOM_LABEL_KEYS.map((key) => [key, t(`agentSettings.videoGeneration.custom.${key}`)]),
			) as Record<CustomLabelKey, string>,
		[t],
	);

	const routeOptions = useMemo(() => {
		const unavailable = t("agentSettings.videoGeneration.unavailable");
		const build = (mode: VideoRouteMode) => {
			const keys = ROUTE_KEYS[mode];
			const options = optionsForMode(
				providers,
				mode,
				routeState[keys.providerId] ?? undefined,
				routeState[keys.modelId] ?? undefined,
				unavailable,
			);
			return options.map((option) =>
				option.value === AUTO_VIDEO_PROVIDER_ID
					? { ...option, label: t("agentSettings.videoGeneration.auto") }
					: option,
			);
		};
		return {
			"text-to-video": build("text-to-video"),
			"image-to-video": build("image-to-video"),
			"reference-to-video": build("reference-to-video"),
			"video-to-video": build("video-to-video"),
		};
	}, [providers, routeState, t]);

	const routeValues = useMemo(
		() => ({
			"text-to-video": selectedRouteId(
				providers,
				"text-to-video",
				routeState.textToVideoProviderId ?? undefined,
				routeState.textToVideoModelId ?? undefined,
			),
			"image-to-video": selectedRouteId(
				providers,
				"image-to-video",
				routeState.imageToVideoProviderId ?? undefined,
				routeState.imageToVideoModelId ?? undefined,
			),
			"reference-to-video": selectedRouteId(
				providers,
				"reference-to-video",
				routeState.referenceToVideoProviderId ?? undefined,
				routeState.referenceToVideoModelId ?? undefined,
			),
			"video-to-video": selectedRouteId(
				providers,
				"video-to-video",
				routeState.videoToVideoProviderId ?? undefined,
				routeState.videoToVideoModelId ?? undefined,
			),
		}),
		[providers, routeState],
	);

	const protocolOptions = useMemo(
		() =>
			VIDEO_PROTOCOL_OPTIONS.map((option) =>
				option.value === "auto"
					? { ...option, label: t("agentSettings.videoGeneration.custom.autoProtocol") }
					: option,
			),
		[t],
	);

	const labels = useMemo(
		() => ({
			auto: t("agentSettings.videoGeneration.auto"),
			"text-to-video": t("agentSettings.videoGeneration.textToVideo"),
			"image-to-video": t("agentSettings.videoGeneration.imageToVideo"),
			"reference-to-video": t("agentSettings.videoGeneration.referenceToVideo"),
			"video-to-video": t("agentSettings.videoGeneration.videoToVideo"),
			description: t("agentSettings.videoGeneration.description"),
			loading: t("agentSettings.videoGeneration.loading"),
			noProviders: t("agentSettings.videoGeneration.noProviders"),
			title: t(SETTINGS_SECTION["agent-video"].titleKey),
			unavailable: t("agentSettings.videoGeneration.unavailable"),
		}),
		[t],
	);

	return {
		actions: { setRoute },
		custom: {
			providers: customProviders,
			templates,
			draft,
			error: customError,
			saving,
			startAdd,
			startEdit,
			cancel: cancelDraft,
			updateDraft,
			save: saveDraft,
			remove: removeCustom,
			labels: customLabels,
			protocolOptions,
		},
		labels,
		loading,
		protocolOptions,
		routeOptions,
		routeValues,
	};
}
