import { pixelBeeIconUrl, SWARM_COORDINATOR_COLOR, swarmWorkerColor } from "./pixel-bee-icon";

export interface SwarmSkillBee {
	readonly kind: "queen" | "worker";
	readonly color: string;
}

/** 蜂巢技能戴哪只蜂：内置的是金色蜂后，用户/插件的是各自色板的工蜂；不是蜂巢技能返回 null。 */
export function swarmSkillBee(skill: { readonly source: string; readonly swarmColor?: number }): SwarmSkillBee | null {
	if (skill.swarmColor === undefined) return null;
	return skill.source === "builtin"
		? { kind: "queen", color: SWARM_COORDINATOR_COLOR }
		: { kind: "worker", color: swarmWorkerColor(skill.swarmColor) };
}

/** 蜂巢技能戴哪只蜂的图片 URL（用于 token 与按钮图标）。 */
export function swarmSkillBeeUrl(skill: { readonly source: string; readonly swarmColor?: number }): string | undefined {
	const bee = swarmSkillBee(skill);
	return bee ? pixelBeeIconUrl(bee.kind, bee.color) : undefined;
}

export const swarmSkillIconUrl = swarmSkillBeeUrl;
