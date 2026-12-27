/**
 * 「公开」列表分组：按分类聚合，另把随 App 分发的内置能力单独成组。
 *
 * 顺序固定为「连接 → 各分类（多的在前）→ 其他 → Astravia 内置」：先列完市场与本地能力，
 * 用户本来就有、不需要挑选的内置能力垫底。只有一项的分类并入「其他」，
 * 否则列表会被一串只带一张卡片的标题切碎。
 */
import {
	ABILITY_CATEGORY_ASTRAVIA_BUILTIN,
	ABILITY_CATEGORY_CONNECTORS,
	ABILITY_CATEGORY_OTHER,
	ABILITY_GROUP_PERSONAL_SKILLS,
	ABILITY_GROUP_PERSONAL_TOOLS,
	ABILITY_GROUP_SWARM_SKILLS,
	ABILITY_GROUP_UNIVERSAL_SKILLS,
	type AbilityGroup,
	type AbilityItem,
} from "../types";
import { isSwarmSkill, isUniversalSkill } from "./ability-catalog-query";

/** 少于这个数量的分类不单独成组。 */
const MIN_CATEGORY_SIZE = 2;

/** 蜂巢技能组：排在最前，内置在前；没有蜂巢技能时为空。 */
function swarmSkillGroup(items: AbilityItem[]): AbilityGroup[] {
	const swarm = items.filter(isSwarmSkill).sort((a, b) => Number(b.isBuiltin) - Number(a.isBuiltin));
	return swarm.length > 0 ? [{ category: ABILITY_GROUP_SWARM_SKILLS, items: swarm }] : [];
}

export function groupAbilities(allItems: AbilityItem[]): AbilityGroup[] {
	const items = allItems.filter((item) => !isSwarmSkill(item));
	const categorySizes = new Map<string, number>();
	// 不同来源可能只提供部分语言：逐语言补齐，冲突时保留先到的非空译名。
	const i18nByCategory = new Map<string, Record<string, string>>();
	for (const item of items) {
		if (item.isBuiltin || !item.category) continue;
		categorySizes.set(item.category, (categorySizes.get(item.category) ?? 0) + 1);
		if (item.categoryI18n) {
			const labels = Object.fromEntries(Object.entries(item.categoryI18n).filter(([, label]) => label.trim()));
			i18nByCategory.set(item.category, { ...labels, ...i18nByCategory.get(item.category) });
		}
	}

	const groupKey = (item: AbilityItem): string => {
		if (item.isBuiltin) return ABILITY_CATEGORY_ASTRAVIA_BUILTIN;
		if (item.category === ABILITY_CATEGORY_CONNECTORS) return ABILITY_CATEGORY_CONNECTORS;
		return (categorySizes.get(item.category) ?? 0) >= MIN_CATEGORY_SIZE ? item.category : ABILITY_CATEGORY_OTHER;
	};
	const buckets = new Map<string, AbilityItem[]>();
	for (const item of items) {
		const key = groupKey(item);
		const bucket = buckets.get(key);
		if (bucket) bucket.push(item);
		else buckets.set(key, [item]);
	}

	const categories = Array.from(buckets, ([category, list]) => ({
		category,
		categoryI18n: i18nByCategory.get(category),
		items: list,
	})).sort(
		// 数量相同时按规范名排序：分组顺序不随界面语言跳动。
		(a, b) =>
			groupRank(a.category) - groupRank(b.category) ||
			b.items.length - a.items.length ||
			a.category.localeCompare(b.category),
	);
	return [...swarmSkillGroup(allItems), ...categories];
}

function groupRank(category: string): number {
	if (category === ABILITY_CATEGORY_CONNECTORS) return 0;
	if (category === ABILITY_CATEGORY_OTHER) return 2;
	if (category === ABILITY_CATEGORY_ASTRAVIA_BUILTIN) return 3;
	return 1;
}

/**
 * 「个人」列表分组：个人能力没有市场分类，按来路划分——自己导入的技能、自己添加的 MCP 与插件，
 * 以及各 Agent 共用目录里的通用技能。
 */
export function groupPersonalAbilities(items: AbilityItem[]): AbilityGroup[] {
	const swarm = items.filter(isSwarmSkill).sort((a, b) => Number(b.isBuiltin) - Number(a.isBuiltin));
	const rest = items.filter((item) => !isSwarmSkill(item));
	const universal = rest.filter(isUniversalSkill);
	const own = rest.filter((item) => !isUniversalSkill(item));
	return [
		...(swarm.length > 0 ? [{ category: ABILITY_GROUP_SWARM_SKILLS, items: swarm }] : []),
		{ category: ABILITY_GROUP_PERSONAL_SKILLS, items: own.filter((item) => item.type === "skill") },
		{ category: ABILITY_GROUP_PERSONAL_TOOLS, items: own.filter((item) => item.type !== "skill") },
		{ category: ABILITY_GROUP_UNIVERSAL_SKILLS, items: universal },
	].filter((group) => group.items.length > 0);
}
