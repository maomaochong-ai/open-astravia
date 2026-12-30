import type {
	PluginAbilitiesApi,
	PluginAbilityInfo,
	PluginAbilityQuery,
	PluginAbilitySearchField,
} from "@astravia-org/plugin-sdk";
import type { InstalledPlugin } from "@preload/api";
import { filterAbilityCatalog } from "../../abilities/lib/ability-catalog-query";
import { loadAbilityItems } from "../../abilities/lib/load-ability-items";
import type { AbilityItem } from "../../abilities/types";
import { createPluginPermissionApi } from "./plugin-permissions";

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;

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
