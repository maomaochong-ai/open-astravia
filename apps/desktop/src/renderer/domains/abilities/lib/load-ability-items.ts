import { resolvePluginText } from "@astravia-org/plugin-sdk";
import { i18n } from "@shared/i18n";
import { pluginI18nByIdAtom } from "@shared/store/atoms";
import { getDefaultStore } from "jotai";
import type { AbilityItem } from "../types";
import { localizeMarketAbility } from "./ability-presentation";
import { assembleAbilityItems } from "./assemble-ability-items";
import { loadLocalAbilities } from "./load-local-abilities";
import { mergeAbilityCatalogs } from "./merge-ability-catalogs";

const NO_BUSY_IDS: ReadonlySet<string> = new Set();

/** 不经过能力页取一份能力目录，条目与能力页一致。 */
export async function loadAbilityItems(): Promise<AbilityItem[]> {
	const [local, catalog, mcpConfig] = await Promise.all([
		loadLocalAbilities(),
		window.astravia.abilities.listOpenMarketplaces(),
		window.astravia.mcp.get(),
	]);
	const language = i18n.language;
	const registry = getDefaultStore().get(pluginI18nByIdAtom);
	return assembleAbilityItems({
		market: mergeAbilityCatalogs([], catalog.snapshots).map((entry) => localizeMarketAbility(entry, language)),
		// 授权状态与进行中的操作只影响能力页上的按钮，查询结果里不包含。
		local: { ...local, mcpConfig, oauthAuthByName: {}, busyIds: NO_BUSY_IDS },
		presentations: local.localPresentations,
		t: i18n.getFixedT(language, "settings"),
		trPlugin: (pluginId, raw, entry) => {
			const catalogs = entry ?? registry[pluginId];
			return resolvePluginText(raw ?? "", catalogs?.locales ?? {}, language, catalogs?.defaultLocale ?? "zh");
		},
	});
}
