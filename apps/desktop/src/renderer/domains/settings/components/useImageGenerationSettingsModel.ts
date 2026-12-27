import type { MediaProviderDescriptor } from "@astravia-org/capability-sdk";
import type { CustomImageProviderSummary } from "@preload/api-types/media.js";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { SETTINGS_SECTION } from "../registry";
import { recordSettingsUsage } from "./recordSettingsUsage";
import { type CustomImageProvidersModel, useCustomImageProvidersModel } from "./useCustomImageProvidersModel";

export const AUTO_IMAGE_PROVIDER_ID = "__auto__";
export const MODEL_CHOICE_IMAGE_PROVIDER_ID = "__model_choice__";

type ImageGenerationMode = "text-to-image" | "image-to-image";
type ImageGenerationRoute = { providerId?: string; modelId?: string; modelChoice?: boolean };

export interface ImageGenerationProviderOption {
	value: string;
	label: string;
	/** 所属服务商；下拉按它分组。 */
	group?: string;
}

export interface ImageGenerationSettingsModel {
	/** 自定义 OpenAI 兼容图片服务：列表、内联表单、模型拉取与保存。 */
	custom: CustomImageProvidersModel;
	actions: {
		setImageToImageRoute: (value: string) => Promise<void>;
		setTextToImageRoute: (value: string) => Promise<void>;
	};
	imageToImageOptions: readonly ImageGenerationProviderOption[];
	imageToImageRouteId: string;
	labels: {
		description: string;
		imageToImage: string;
		loading: string;
		noProviders: string;
		textToImage: string;
		title: string;
	};
	loading: boolean;
	textToImageOptions: readonly ImageGenerationProviderOption[];
	textToImageRouteId: string;
}

function supportsMode(provider: MediaProviderDescriptor, mode: ImageGenerationMode): boolean {
	return provider.capabilities.some(
		(capability) =>
			capability.operation === "generate" && capability.kind === "image" && capability.modes.includes(mode),
	);
}

function routeId(route: ImageGenerationRoute): string {
	if (route.modelChoice) return MODEL_CHOICE_IMAGE_PROVIDER_ID;
	if (!route.providerId) return AUTO_IMAGE_PROVIDER_ID;
	return route.modelId
		? `${encodeURIComponent(route.providerId)}::${encodeURIComponent(route.modelId)}`
		: encodeURIComponent(route.providerId);
}

function parseRouteId(value: string): ImageGenerationRoute {
	if (value === AUTO_IMAGE_PROVIDER_ID) return {};
	if (value === MODEL_CHOICE_IMAGE_PROVIDER_ID) return { modelChoice: true };
	const [providerId, modelId] = value.split("::", 2);
	return { providerId: decodeURIComponent(providerId), ...(modelId ? { modelId: decodeURIComponent(modelId) } : {}) };
}

function defaultModelId(provider: MediaProviderDescriptor, mode: ImageGenerationMode): string | undefined {
	for (const capability of provider.capabilities) {
		if (capability.operation === "generate" && capability.kind === "image" && capability.modes.includes(mode)) {
			// 同一服务商的模型能力可以不同，默认模型未必支持当前模式。
			const supported = capability.models?.filter((model) => model.modes.includes(mode));
			return supported?.find((model) => model.id === capability.defaultModelId)?.id ?? supported?.[0]?.id;
		}
	}
	return undefined;
}

function selectedRouteId(
	providers: readonly MediaProviderDescriptor[],
	mode: ImageGenerationMode,
	providerId: string | undefined,
	modelId: string | undefined,
	modelChoice: boolean,
): string {
	if (modelChoice) return MODEL_CHOICE_IMAGE_PROVIDER_ID;
	const provider = providers.find((candidate) => candidate.id === providerId);
	return routeId({ providerId, modelId: modelId ?? (provider ? defaultModelId(provider, mode) : undefined) });
}

function optionsForMode(
	providers: readonly MediaProviderDescriptor[],
	mode: ImageGenerationMode,
	selectedProviderId: string | undefined,
	selectedModelId: string | undefined,
	unavailableLabel: string,
): ImageGenerationProviderOption[] {
	const options: ImageGenerationProviderOption[] = [
		{ value: AUTO_IMAGE_PROVIDER_ID, label: "" },
		{ value: MODEL_CHOICE_IMAGE_PROVIDER_ID, label: "" },
	];
	// 没有模型目录的服务商自成一项，排在分组之前，免得看起来属于上一个分组。
	const ungrouped: ImageGenerationProviderOption[] = [];
	const groups = new Map<string, ImageGenerationProviderOption[]>();
	for (const provider of providers) {
		if (!supportsMode(provider, mode)) continue;
		const providerLabel = provider.displayName ?? provider.id;
		const models = provider.capabilities.flatMap((capability) =>
			capability.operation === "generate" && capability.kind === "image"
				? (capability.models ?? []).filter((model) => model.modes.includes(mode))
				: [],
		);
		if (models.length === 0) {
			ungrouped.push({ value: routeId({ providerId: provider.id }), label: providerLabel });
			continue;
		}
		for (const model of models) {
			const group = model.sourceDisplayName ?? providerLabel;
			const key = `${provider.id}\n${group}`;
			const option = {
				value: routeId({ providerId: provider.id, modelId: model.id }),
				label: model.displayName ?? model.id,
				group,
			};
			const members = groups.get(key);
			if (members) members.push(option);
			else groups.set(key, [option]);
		}
	}
	const candidates = [...ungrouped, ...[...groups.values()].flat()];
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

/** 两个固定哨兵项（自动选择 / 由 Agent 选择）的文案在渲染前按当前语言填入。 */
function labelSentinelOption(
	option: ImageGenerationProviderOption,
	labels: { auto: string; modelChoice: string },
): ImageGenerationProviderOption {
	if (option.value === AUTO_IMAGE_PROVIDER_ID) return { ...option, label: labels.auto };
	if (option.value === MODEL_CHOICE_IMAGE_PROVIDER_ID) return { ...option, label: labels.modelChoice };
	return option;
}

export function useImageGenerationSettingsModel(): ImageGenerationSettingsModel {
	const { t } = useTranslation("settings");
	const [providers, setProviders] = useState<MediaProviderDescriptor[]>([]);
	const [textToImageProviderId, setTextToImageProviderId] = useState<string | undefined>();
	const [textToImageModelId, setTextToImageModelId] = useState<string | undefined>();
	const [textToImageModelChoice, setTextToImageModelChoice] = useState(false);
	const [imageToImageProviderId, setImageToImageProviderId] = useState<string | undefined>();
	const [imageToImageModelId, setImageToImageModelId] = useState<string | undefined>();
	const [imageToImageModelChoice, setImageToImageModelChoice] = useState(false);
	const [loading, setLoading] = useState(true);
	const [customProviders, setCustomProviders] = useState<CustomImageProviderSummary[]>([]);

	const load = useCallback(async () => {
		setLoading(true);
		try {
			const [nextProviders, config] = await Promise.all([
				window.astravia.media.listProviders(),
				window.astravia.config.get(),
			]);
			setProviders(nextProviders);
			// 自定义服务是后加的能力：旧宿主（或测试替身）没有这组方法时按空列表处理，
			// 不能让整块图片设置跟着读不出来。
			try {
				const nextCustomProviders = await window.astravia.media.customImageProviders?.list();
				setCustomProviders(nextCustomProviders ?? []);
			} catch {
				setCustomProviders([]);
			}
			setTextToImageProviderId(config.imageGeneration?.textToImageProviderId ?? undefined);
			setTextToImageModelId(config.imageGeneration?.textToImageModelId ?? undefined);
			setTextToImageModelChoice(config.imageGeneration?.textToImageModelChoice === true);
			setImageToImageProviderId(config.imageGeneration?.imageToImageProviderId ?? undefined);
			setImageToImageModelId(config.imageGeneration?.imageToImageModelId ?? undefined);
			setImageToImageModelChoice(config.imageGeneration?.imageToImageModelChoice === true);
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		void load();
		return window.astravia.plugins.onMediaProvidersChanged(() => void load());
	}, [load]);

	const setRoute = useCallback(
		async (mode: ImageGenerationMode, value: string): Promise<void> => {
			const route = parseRouteId(value);
			const modelChoice = route.modelChoice === true;
			const providerId = modelChoice ? null : (route.providerId ?? null);
			const modelId = modelChoice ? null : (route.modelId ?? null);
			if (mode === "text-to-image") {
				setTextToImageProviderId(route.providerId);
				setTextToImageModelId(route.modelId);
				setTextToImageModelChoice(modelChoice);
			} else {
				setImageToImageProviderId(route.providerId);
				setImageToImageModelId(route.modelId);
				setImageToImageModelChoice(modelChoice);
			}
			const patch =
				mode === "text-to-image"
					? {
							textToImageProviderId: providerId,
							textToImageModelId: modelId,
							textToImageModelChoice: modelChoice,
						}
					: {
							imageToImageProviderId: providerId,
							imageToImageModelId: modelId,
							imageToImageModelChoice: modelChoice,
						};
			try {
				await window.astravia.config.set({ imageGeneration: patch });
				recordSettingsUsage({
					tab: "agent",
					action: modelChoice || providerId ? "selected" : "reset",
					target: mode,
				});
			} catch {
				await load();
			}
		},
		[load],
	);

	const custom = useCustomImageProvidersModel(customProviders, load);

	const textToImageOptions = useMemo(
		() =>
			optionsForMode(
				providers,
				"text-to-image",
				textToImageProviderId,
				textToImageModelId,
				t("agentSettings.imageGeneration.unavailable"),
			).map((option) =>
				labelSentinelOption(option, {
					auto: t("agentSettings.imageGeneration.auto"),
					modelChoice: t("agentSettings.imageGeneration.modelChoice"),
				}),
			),
		[providers, t, textToImageModelId, textToImageProviderId],
	);
	const imageToImageOptions = useMemo(
		() =>
			optionsForMode(
				providers,
				"image-to-image",
				imageToImageProviderId,
				imageToImageModelId,
				t("agentSettings.imageGeneration.unavailable"),
			).map((option) =>
				labelSentinelOption(option, {
					auto: t("agentSettings.imageGeneration.auto"),
					modelChoice: t("agentSettings.imageGeneration.modelChoice"),
				}),
			),
		[imageToImageModelId, imageToImageProviderId, providers, t],
	);

	return {
		custom,
		actions: {
			setImageToImageRoute: (value) => setRoute("image-to-image", value),
			setTextToImageRoute: (value) => setRoute("text-to-image", value),
		},
		imageToImageOptions,
		imageToImageRouteId: selectedRouteId(
			providers,
			"image-to-image",
			imageToImageProviderId,
			imageToImageModelId,
			imageToImageModelChoice,
		),
		labels: {
			description: t("agentSettings.imageGeneration.description"),
			imageToImage: t("agentSettings.imageGeneration.imageToImage"),
			loading: t("agentSettings.imageGeneration.loading"),
			noProviders: t("agentSettings.imageGeneration.noProviders"),
			textToImage: t("agentSettings.imageGeneration.textToImage"),
			title: t(SETTINGS_SECTION["agent-images"].titleKey),
		},
		loading,
		textToImageOptions,
		textToImageRouteId: selectedRouteId(
			providers,
			"text-to-image",
			textToImageProviderId,
			textToImageModelId,
			textToImageModelChoice,
		),
	};
}
