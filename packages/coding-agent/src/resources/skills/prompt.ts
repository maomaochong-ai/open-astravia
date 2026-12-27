import { SKILL_SELECTION_GUIDANCE } from "./usage-guidance.js";

/** Minimal skill data required by the model-visible index. */
export interface ModelVisibleSkill {
	readonly name: string;
	readonly description: string;
	readonly disableModelInvocation: boolean;
}

/** Options for {@link formatSkillsForPrompt}. */
export interface FormatSkillsForPromptOptions {
	/**
	 * 同一次请求里的 `invoke_skill` 工具描述已经带了选择规则（INVOKE_SKILL_TOOL_DESCRIPTION），
	 * 技能段就不再重复，省下约 190 tokens。缺省 false，行为与从前一致。
	 */
	readonly selectionGuidanceInToolDescription?: boolean;
}

/** Format model-visible skills using the Agent Skills XML convention. */
export function formatSkillsForPrompt(
	skills: readonly ModelVisibleSkill[],
	options: FormatSkillsForPromptOptions = {},
): string {
	const visibleSkills = skills.filter((skill) => !skill.disableModelInvocation);
	if (visibleSkills.length === 0) return "";
	// 工具描述已带规则时这里不再重复同一段；否则（只有 read 的会话、直接用 createInvokeSkillTool 的 SDK 组合）照旧保留。
	const selectionGuidance = options.selectionGuidanceInToolDescription
		? []
		: [
				SKILL_SELECTION_GUIDANCE,
				"NEVER use bash commands like find, locate, or mdfind to search for skill files. Always use the invoke_skill tool.",
			];
	const lines = [
		"\n\n# Skills",
		"",
		...selectionGuidance,
		"A user message may reference a skill as `@skill:name`: invoke that skill. If the message comes with that skill's `<skill name=…>` block, it is already loaded: follow it without invoking it. Otherwise, if no listed skill has that name, say so in one sentence, then continue with the closest fitting skill or with regular tools.",
		"",
		"<available_skills>",
	];
	for (const skill of visibleSkills) {
		lines.push("  <skill>");
		lines.push(`    <name>${escapeXml(skill.name)}</name>`);
		lines.push(`    <description>${escapeXml(skill.description)}</description>`);
		lines.push("  </skill>");
	}
	lines.push("</available_skills>");
	return lines.join("\n");
}

function escapeXml(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&apos;");
}
