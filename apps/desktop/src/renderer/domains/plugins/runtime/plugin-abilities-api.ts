import {
	type PluginAbilitiesApi,
	type PluginAbilityInfo,
	type PluginAbilityQuery,
	type PluginAbilitySearchField,
	resolvePluginText,
} from "@astravia-org/plugin-sdk";
import type { InstalledPlugin } from "@preload/api";
import { i18n } from "@shared/i18n";
import { pluginI18nByIdAtom } from "@shared/store/atoms";
import { getDefaultStore } from "jotai";
import { filterAbilityCatalog } from "../../abilities/lib/ability-catalog-query";
import { localizeMarketAbility } from "../../abilities/lib/ability-presentation";
import { assembleAbilityItems } from "../../abilities/lib/assemble-ability-items";
import { loadLocalAbilities } from "../../abilities/lib/load-local-abilities";
import { mergeAbilityCatalogs } from "../../abilities/lib/merge-ability-catalogs";
import type { AbilityItem } from "../../abilities/types";
import { createPluginPermissionApi } from "./plugin-permissions";

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;
const NO_BUSY_IDS: ReadonlySet<string> = new Set();

async function loadAbilityItems(): Promise<AbilityItem[]> {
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

function matchedFields(item: AbilityItem, query: string): PluginAbilitySearchField[] {
	const keyword = query.trim().toLowerCase();
	if (!keyword) return [];
	const fields: Record<PluginAbilitySearchField, readonly string[]> = {
		slug: [item.slug],
		name: [item.title],
		description: [item.description],
		tags: item.tags,
	};
	return (Object.keys(fields) as PluginAbilitySearchField[]).filter((field) =>
		fields[field].some((text) => text.toLowerCase().includes(keyword)),
	);
}

function toSource({ catalogSource: source }: AbilityItem): PluginAbilityInfo["source"] {
	if (source.kind === "github") return { kind: "market", name: source.name, repository: source.repository };
	return { kind: source.kind === "server" ? "market" : source.kind };
}

function toAbilityInfo(item: AbilityItem, query: string): PluginAbilityInfo {
	return {
		id: item.id,
		type: item.type,
		slug: item.slug,
		name: item.title,
		description: item.description,
		tags: [...item.tags],
		category: item.category,
		author: item.author,
		version: item.version,
		source: toSource(item),
		installed: item.installed,
		enabled: item.enabled,
		downloads: item.downloadCount,
		matchedFields: matchedFields(item, query),
	};
}

/** `ctx.abilities`：与能力页同一份目录、同一套匹配与排序，插件看到的就是用户搜到的。 */
export function createPluginAbilitiesApi(plugin: InstalledPlugin): PluginAbilitiesApi {
	const permissions = createPluginPermissionApi(plugin);
	return {
		list: async (input: PluginAbilityQuery = {}) => {
			permissions.require("abilities.read");
			const query = typeof input.query === "string" ? input.query : "";
			const filter = { keyword: query, types: input.types ? [...input.types] : undefined };
			const items = await loadAbilityItems();
			// 「公开」在前、「个人」在后；同一条可能两边都有。
			const matches = [
				...new Set([
					...filterAbilityCatalog(items, { scope: "discover", ...filter }),
					...filterAbilityCatalog(items, { scope: "personal", ...filter }),
				]),
			].filter((item) => input.installed === undefined || item.installed === input.installed);
			const limit = Number.isInteger(input.limit) ? Number(input.limit) : DEFAULT_LIMIT;
			return {
				items: matches.slice(0, Math.min(MAX_LIMIT, Math.max(1, limit))).map((item) => toAbilityInfo(item, query)),
				total: matches.length,
			};
		},
	};
}
