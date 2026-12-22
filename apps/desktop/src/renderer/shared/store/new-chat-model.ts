import type { ModelsConfigData } from "@preload/api";
import { SELECTED_MODEL_STORAGE_KEY } from "./selected-model-storage";

/** The most recently used interactive model, independent of a pinned default. */
export function readRecentChatModel(fallback: string | null): string | null {
	try {
		return localStorage.getItem(SELECTED_MODEL_STORAGE_KEY) ?? fallback;
	} catch {
		return fallback;
	}
}

export function isAvailableChatModel(config: ModelsConfigData, key: string): boolean {
	const slash = key.indexOf("/");
	if (slash <= 0 || slash === key.length - 1) return false;
	const provider = config.providers[key.slice(0, slash)];
	if (!provider || provider.disabled) return false;
	const models = provider.models ?? [];
	// 与主进程的模型设置校验一致，未枚举目录的服务商仍可以使用显式模型 ID。
	return models.length === 0 || models.some(({ id }) => id === key.slice(slash + 1));
}

/** New chats use a fixed default when configured, otherwise they follow the session model. */
export function resolveNewChatModel(
	config: ModelsConfigData,
	currentModel: string | null,
	recentModel: string | null,
	composerModel: string | null = null,
): { key: string | null; unavailable: string | null } {
	const available = Object.entries(config.providers).flatMap(([provider, entry]) =>
		entry.disabled ? [] : (entry.models ?? []).map(({ id }) => `${provider}/${id}`),
	);
	const isAvailable = (key: string) => isAvailableChatModel(config, key);
	if (composerModel && isAvailable(composerModel)) return { key: composerModel, unavailable: null };
	const preferred = config.defaultModel ?? currentModel ?? recentModel;
	const key = [preferred, currentModel, recentModel].find(
		(model): model is string => model !== null && isAvailable(model),
	);
	const removed = composerModel ?? preferred;
	return {
		key: key ?? available[0] ?? null,
		unavailable: removed && !isAvailable(removed) ? removed : null,
	};
}
