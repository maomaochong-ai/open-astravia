import type { ModelsConfigData } from "@preload/api";
import { localModelsConfigAtom, remoteProvidersAtom } from "@shared/store/atoms";
import { modelCatalog } from "@shared/store/model-catalog";
import { useAtomValue } from "jotai";
import { useCallback, useEffect, useMemo } from "react";

export interface ModelOption {
	provider: string;
	modelId: string;
	displayName: string;
	/** "provider/modelId" */
	key: string;
	/** Whether this model comes from the remote server */
	remote?: boolean;
	/** Tags from server config */
	tags?: string[];
	/** Whether this model supports image input */
	supportsImage?: boolean;
	/** API type ("openai-completions" / "openai-responses" / ...), for reasoning preset fallback */
	api?: string;
	/** Whether the model is reasoning-capable */
	reasoning?: boolean;
	/** Configured reasoning levels; empty/undefined falls back to the api-type preset */
	reasoningLevels?: string[];
	/** Default reasoning level when the user has not chosen one */
	defaultReasoningLevel?: string;
	/** Per-model billing multipliers relative to the credit base (undefined for local BYOK) */
	multiplier?: { input: number; output: number; cacheRead: number; cacheWrite: number };
}

function flattenModels(config: ModelsConfigData, remote?: boolean): ModelOption[] {
	const result: ModelOption[] = [];
	for (const [provider, providerConfig] of Object.entries(config.providers)) {
		// 暂停的服务商整条不进候选：它的密钥与模型仍在配置里，只是不参与选择。
		if (providerConfig.disabled) continue;
		for (const model of providerConfig.models ?? []) {
			const raw = model as Record<string, unknown>;
			result.push({
				provider,
				modelId: model.id,
				displayName: model.name || model.id,
				key: `${provider}/${model.id}`,
				remote,
				tags: Array.isArray(raw.tags) ? (raw.tags as string[]) : undefined,
				supportsImage: model.input?.includes("image") ?? false,
				api: model.api ?? providerConfig.api,
				reasoning: model.reasoning,
				reasoningLevels: model.reasoningLevels,
				defaultReasoningLevel: model.defaultReasoningLevel,
				multiplier: (raw.multiplier as ModelOption["multiplier"]) ?? undefined,
			});
		}
	}
	return result;
}

export interface UseModelOptionsResult {
	/** Merged local + remote options (local wins on duplicate key) */
	options: ModelOption[];
	/** Options grouped by provider, in insertion order */
	grouped: Map<string, ModelOption[]>;
	/** Configured default model key, if any */
	defaultKey: string | undefined;
	/** Resolve a provider's icon symbol (local config / remote provider) */
	iconFor: (provider: string) => string | undefined;
	/** Resolve a provider's display label for group headers */
	labelFor: (provider: string) => string;
}

/**
 * Shared loader for the model picker: reads local models.json + remote provider
 * catalog, merges them (local overrides remote on duplicate key) and exposes
 * grouping + provider label/icon helpers. Used by every model selector so the
 * option list and provider metadata stay consistent across the app.
 *
 * 两份数据都来自 modelCatalog 的共享 atom：目录变化（服务端增删模型、设置页
 * 保存本地 provider）会立刻反映到所有已挂载的选择器上，无需重启应用。
 */
export function useModelOptions(): UseModelOptionsResult {
	const remoteProviders = useAtomValue(remoteProvidersAtom);
	const config = useAtomValue(localModelsConfigAtom);

	// 挂载即校验一次；TTL 内命中缓存不会真的打接口，所以多个选择器同时挂载也只有一次请求。
	useEffect(() => {
		void modelCatalog.revalidate();
	}, []);

	const localModels = useMemo(() => (config ? flattenModels(config) : []), [config]);
	const remoteModels = useMemo(
		() =>
			Object.keys(remoteProviders).length > 0
				? flattenModels({ providers: remoteProviders as ModelsConfigData["providers"] }, true)
				: [],
		[remoteProviders],
	);

	const options = useMemo(() => {
		const localKeys = new Set(localModels.map((m) => m.key));
		return [...localModels, ...remoteModels.filter((m) => !localKeys.has(m.key))];
	}, [localModels, remoteModels]);

	const grouped = useMemo(() => {
		const groups = new Map<string, ModelOption[]>();
		for (const m of options) {
			const list = groups.get(m.provider) ?? [];
			list.push(m);
			groups.set(m.provider, list);
		}
		return groups;
	}, [options]);

	// 引用必须稳定：`useModelPickerModel` 的 groups 以它为依赖，每次渲染换新会让分组整表重算。
	const iconFor = useCallback(
		(provider: string): string | undefined => {
			const local = config?.providers[provider] as { icon?: string } | undefined;
			const remote = (remoteProviders as Record<string, { icon?: string }>)[provider];
			return local?.icon ?? remote?.icon;
		},
		[config, remoteProviders],
	);

	const labelFor = useCallback(
		(provider: string): string => {
			const local = config?.providers[provider] as { displayName?: string } | undefined;
			// 企业后台下发的服务商以行 id（UUID）为键，显示名在 `name`；只看 displayName
			// 会让选择器把一长串 UUID 当作分组标题。
			const remote = (remoteProviders as Record<string, { displayName?: string; name?: string }>)[provider];
			if (local?.displayName) return local.displayName;
			if (remote?.displayName) return remote.displayName;
			if (typeof remote?.name === "string" && remote.name.trim() !== "") return remote.name;
			if (provider === "astravia-go") return "Astravia Go";
			return provider;
		},
		[config, remoteProviders],
	);

	// 默认模型所属服务商被暂停时不再算默认，否则新会话会挑一个已经关掉的提供方。
	const defaultKey = (() => {
		const key = config?.defaultModel;
		if (!key) return undefined;
		const providerId = key.slice(0, Math.max(0, key.indexOf("/")));
		const provider = providerId ? config?.providers[providerId] : undefined;
		return provider?.disabled ? undefined : key;
	})();

	return { options, grouped, defaultKey, iconFor, labelFor };
}
