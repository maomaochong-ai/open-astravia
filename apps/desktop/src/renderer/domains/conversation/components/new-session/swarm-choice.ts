import type { InputSegment } from "@shared/lib/input-tokens";

export interface SwarmSkillToken {
	readonly name: string;
	readonly alias?: string;
	readonly icon?: string;
}

interface SearchableSwarm {
	readonly name: string;
	readonly label: string;
	readonly description: string;
}

/** 匹配行上显示的文字与 `/` 之后输入的名字。 */
export function matchesSwarmQuery(option: SearchableSwarm, query: string): boolean {
	const normalized = query.trim().toLowerCase();
	return [option.name, option.label, option.description].some((text) => text.toLowerCase().includes(normalized));
}

/** 草稿里第一个蜂巢技能；没有时返回 null。 */
export function swarmSkillInDraft(segments: readonly InputSegment[], swarmNames: ReadonlySet<string>): string | null {
	for (const segment of segments) {
		if (segment.kind === "skill" && swarmNames.has(segment.name)) return segment.name;
	}
	return null;
}

/**
 * 把草稿里的蜂巢技能换成 `skill`（放在最前面），传 null 则移除。
 * 移除 token 后紧跟的一个空格一并去掉，来回切换不会堆出多余空白。
 */
export function withSwarmSkill(
	segments: readonly InputSegment[],
	swarmNames: ReadonlySet<string>,
	skill: SwarmSkillToken | null,
): InputSegment[] {
	const rest: InputSegment[] = [];
	let removed = false;
	for (const segment of segments) {
		if (segment.kind === "skill" && swarmNames.has(segment.name)) {
			removed = true;
			continue;
		}
		if (removed && segment.kind === "text") {
			const text = segment.text.replace(/^ /, "");
			if (text) rest.push({ ...segment, text });
		} else {
			rest.push(segment);
		}
		removed = false;
	}
	if (!skill) return rest;
	const token: InputSegment = {
		kind: "skill",
		name: skill.name,
		...(skill.alias ? { alias: skill.alias } : {}),
		...(skill.icon ? { icon: skill.icon } : {}),
	};
	const [first, ...others] = rest;
	return first?.kind === "text"
		? [token, { ...first, text: ` ${first.text}` }, ...others]
		: [token, { kind: "text", text: " " }, ...rest];
}
