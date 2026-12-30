import type { AbilityType } from "@shared/lib/api";
import type { AbilityItem, AbilityProvenanceFilter, AbilityScope, PluginAbility } from "../types";
import { isMarketAbilityListed } from "./merge-ability-catalogs";

export interface AbilityCatalogQuery {
	scope: AbilityScope;
	keyword?: string;
	category?: string;
	types?: AbilityItem["type"][];
	sourceIds?: string[];
	/** 来源维度：`market` 只留市场条目，`community` 只留社区收录的，`builtin` 只留随 App 分发的内置能力；缺省不限。 */
	provenance?: AbilityProvenanceFilter;
	/** 垫底的那一组最多显示多少项。 */
	limit: number;
}

export type AbilityCatalogFilter = Omit<AbilityCatalogQuery, "limit">;

export interface AbilityCatalogPage {
	items: AbilityItem[];
	/** 垫底的那一组还有多少项没有显示。 */
	hiddenCount: number;
}

/** GitHub 来源只有插件带下载次数，参与排序会把技能与 MCP 整体挤到后面，因此只用于展示。 */
function popularity(item: AbilityItem): number {
	return item.catalogSource.kind === "github" ? 0 : item.downloadCount;
}

/** 只使用不会随安装操作变化的字段排序，避免卡片在操作后跳位。 */
export function compareAbilities(a: AbilityItem, b: AbilityItem): number {
	const popularityOrder = popularity(b) - popularity(a);
	if (popularityOrder !== 0) return popularityOrder;
	const titleOrder = a.title.localeCompare(b.title);
	return titleOrder || a.id.localeCompare(b.id);
}

function sourceId(item: AbilityItem): string {
	return item.catalogSource.id;
}

/** 是否为通用 Skill（~/.agents/skills 等通用 Agent 技能目录）。 */
export function isUniversalSkill(item: AbilityItem): boolean {
	return item.type === "skill" && Boolean(item.skillSource?.startsWith("agents-"));
}

/** 是否为蜂巢技能：带 `astravia-swarm` 标记、只能在 `/` 面板显式调用。 */
export function isSwarmSkill(item: AbilityItem): boolean {
	return item.type === "skill" && item.swarmColor !== undefined;
}

/** 是否为手动安装/本地创建的能力（本地导入的 skill、本地插件包/npm 插件、手动添加的 MCP 服务）。 */
export function isManuallyInstalledAbility(item: AbilityItem): boolean {
	if (!item.installed || item.isBuiltin) return false;
	if (item.isCustom) return true;
	if (item.type === "plugin") {
		return item.plugin?.source === "archive" || item.plugin?.source === "npm";
	}
	if (item.type === "skill") {
		return (
			(item.skillProvenance?.kind === "native" && item.skillProvenance.scope === "custom") ||
			item.skillSource === "user" ||
			item.skillSource === "project"
		);
	}
	if (item.type === "mcp") {
		return !item.fromMarket && item.origin?.kind !== "github-marketplace" && !item.preset;
	}
	return false;
}

/** 「公开」展示已列入市场的条目、Astravia 内置能力与蜂巢技能。 */
export function isAbilityListedInDiscover(item: AbilityItem): boolean {
	if (isSwarmSkill(item)) return true;
	return (item.fromMarket && (!item.market || isMarketAbilityListed(item.market))) || item.isBuiltin;
}

/** 「个人」展示通用 skill、手动安装的能力与蜂巢技能。 */
export function isAbilityListedInPersonal(item: AbilityItem): boolean {
	return isSwarmSkill(item) || isUniversalSkill(item) || isManuallyInstalledAbility(item);
}

/** 「分享」只给「个人」里的插件：市场插件对方可以直接在市场安装，内置插件不能重复安装。 */
export function canSharePlugin(item: AbilityItem): item is PluginAbility {
	return item.type === "plugin" && isAbilityListedInPersonal(item);
}

/** 别人发布的社区插件。官方自己的插件也可能由社区索引分发，对用户来说与官方市场的没有区别。 */
export function isCommunityAbility(item: AbilityItem): boolean {
	if (item.catalogSource.kind !== "github" || !item.catalogSource.community) return false;
	return item.type !== "plugin" || item.communityTrust !== "official";
}

function isVerified(item: AbilityItem): boolean {
	return item.type === "plugin" && item.communityTrust === "verified";
}

function isPublicScope(scope: AbilityScope): boolean {
	return scope === "discover" || (scope as string) === "public";
}

function provenanceOf(item: AbilityItem): Exclude<AbilityProvenanceFilter, "all"> {
	if (item.isBuiltin) return "builtin";
	return isCommunityAbility(item) ? "community" : "market";
}

/** 按分区、关键词与各筛选维度过滤并排序，不分页。 */
export function filterAbilityCatalog(items: AbilityItem[], filter: AbilityCatalogFilter): AbilityItem[] {
	const keyword = filter.keyword?.trim().toLowerCase() ?? "";
	const types = filter.types?.length ? new Set(filter.types) : null;
	const sourceIds = filter.sourceIds ? new Set(filter.sourceIds) : null;
	const provenance = filter.provenance && filter.provenance !== "all" ? filter.provenance : null;
	const isPublic = isPublicScope(filter.scope);
	return items
		.filter((item) => (isPublic ? isAbilityListedInDiscover(item) : isAbilityListedInPersonal(item)))
		.filter((item) => !keyword || item.searchTerms.some((term) => term.toLowerCase().includes(keyword)))
		.filter((item) => !filter.category || item.category === filter.category)
		.filter((item) => !types || types.has(item.type))
		.filter((item) => !sourceIds || sourceIds.has(sourceId(item)))
		.filter((item) => !provenance || provenanceOf(item) === provenance)
		.sort(
			// 认可的社区插件先排好再分批，否则它可能藏在后面几批里。
			(a, b) => (isPublic ? Number(isVerified(b)) - Number(isVerified(a)) : 0) || compareAbilities(a, b),
		);
}

/** 按 type 计数，筛选面板用它给每个类型标数量。 */
export function countAbilitiesByType(items: AbilityItem[]): Record<AbilityType, number> {
	const counts: Record<AbilityType, number> = { skill: 0, mcp: 0, plugin: 0, bundle: 0 };
	for (const item of items) counts[item.type] += 1;
	return counts;
}

/**
 * 只有垫底的那一组会很长、也只有它分批显示：「公开」是社区，「个人」是通用技能。
 * 其余分组整组返回，加载更多只在列表末尾追加，不会把上面的内容顶开。
 */
export function queryAbilityCatalog(items: AbilityItem[], query: AbilityCatalogQuery): AbilityCatalogPage {
	const isLastGroup = isPublicScope(query.scope) ? isCommunityAbility : isUniversalSkill;
	const filtered = filterAbilityCatalog(items, query);
	const last = filtered.filter(isLastGroup);
	return {
		items: [...filtered.filter((item) => !isLastGroup(item)), ...last.slice(0, query.limit)],
		hiddenCount: Math.max(0, last.length - query.limit),
	};
}
