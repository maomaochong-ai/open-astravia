/**
 * 蜂巢技能标记：frontmatter 的 metadata 里带 `astravia-swarm` 即只能显式调用，
 * 值记录 0–15 的色板序号（缺失或非法时按技能名稳定取色）。
 */

export const SWARM_SKILL_METADATA_KEY = "astravia-swarm";
export const SWARM_COLOR_PALETTE_SIZE = 16;

function metadataRecord(metadata: unknown): Record<string, unknown> | undefined {
	return typeof metadata === "object" && metadata !== null && !Array.isArray(metadata)
		? (metadata as Record<string, unknown>)
		: undefined;
}

export function isSwarmMarkedSkill(metadata: unknown): boolean {
	const record = metadataRecord(metadata);
	return record !== undefined && SWARM_SKILL_METADATA_KEY in record;
}

/** 着色板序号解析；非法值返回 undefined。 */
export function parseSwarmSkillColor(value: unknown): number | undefined {
	const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
	if (!Number.isInteger(parsed)) return undefined;
	return parsed >= 0 && parsed < SWARM_COLOR_PALETTE_SIZE ? parsed : undefined;
}

/** 按名字稳定取色（同样的名字总是同一颜色）。 */
export function swarmSkillColorForName(name: string): number {
	let hash = 0;
	for (let index = 0; index < name.length; index += 1) {
		hash = (hash * 31 + name.charCodeAt(index)) % SWARM_COLOR_PALETTE_SIZE;
	}
	return hash;
}

/** 带标记时返回色板序号；未带标记返回 undefined，标记值非法时按名取色。 */
export function resolveSwarmSkillColor(name: string, metadata: unknown): number | undefined {
	if (!isSwarmMarkedSkill(metadata)) return undefined;
	const record = metadataRecord(metadata);
	return parseSwarmSkillColor(record?.[SWARM_SKILL_METADATA_KEY]) ?? swarmSkillColorForName(name);
}
