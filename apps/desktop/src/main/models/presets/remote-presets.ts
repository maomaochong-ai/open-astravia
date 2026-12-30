import type { Sponsor } from "../../sponsors/sponsor-feed.js";
import type { ModelsConfig } from "../model-settings-service.js";
import { createRemotePreset, getPresetProvider, type PresetProviderDef } from "./catalog.js";

/**
 * 从赞助配置追加的预设服务商。
 *
 * - 内置目录优先，远程条目不能顶替同名的内置服务商，否则 Key 会被发到别处。
 * - 用户自己建过同名的自定义服务商时不追加：启用预设会整条覆盖它。
 * - 赞助期外只对已经启用的用户保留，到期撤的是广告，不是他们正在用的服务。
 */
export function selectRemotePresets(
	sponsors: readonly Sponsor[],
	isActive: (sponsor: Sponsor) => boolean,
	providers: ModelsConfig["providers"],
): PresetProviderDef[] {
	const presets = new Map<string, PresetProviderDef>();
	for (const sponsor of sponsors) {
		const { provider } = sponsor;
		if (!provider || getPresetProvider(provider.id) || presets.has(provider.id)) continue;
		const existing = providers[provider.id];
		const visible = existing ? existing.source === "template" : isActive(sponsor);
		if (visible) presets.set(provider.id, createRemotePreset(provider));
	}
	return [...presets.values()];
}
