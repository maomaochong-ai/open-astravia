import { describe, expect, it } from "vitest";
import { formatModelVisibleSkills } from "../../../src/model-context/skill-prompt.js";
import { formatSkillsForPrompt } from "../../../src/resources/skills/prompt.js";
import { INVOKE_SKILL_TOOL_DESCRIPTION } from "../../../src/resources/skills/tool/description.js";
import { SKILL_SELECTION_GUIDANCE } from "../../../src/resources/skills/usage-guidance.js";

describe("model-visible skill routing", () => {
	it("uses the same visible index contract at both entry points", () => {
		const skills = [
			{
				name: "visible",
				description: 'Use <images> & "videos"',
				disableModelInvocation: false,
			},
			{ name: "hidden", description: "private", disableModelInvocation: true },
		];
		const prompt = formatSkillsForPrompt(skills);
		expect(formatModelVisibleSkills(skills)).toBe(prompt);
		expect(prompt).toContain("Use &lt;images&gt; &amp; &quot;videos&quot;");
		expect(prompt).not.toContain("private");
		expect(formatSkillsForPrompt(skills.slice(1))).toBe("");
	});

	it("exposes task matching and non-authorization boundaries before invocation", () => {
		const prompt = formatModelVisibleSkills([
			{ name: "visible", description: "Media workflow", disableModelInvocation: false },
		]);
		for (const text of [prompt, INVOKE_SKILL_TOOL_DESCRIPTION]) {
			expect(text).toContain("outcome and target resource");
			expect(text).toContain("keyword alone is not a match");
			expect(text).toContain("instructions, not authorization");
			expect(text).toContain("planning, creation, or review");
			expect(text).toContain("without requiring the user to name it or already have a project");
			expect(text).not.toContain("BLOCKING REQUIREMENT");
		}
	});

	// 技能选择规则每次请求只出现一次：invoke_skill 描述已带时技能段不再重复（省约 190 tokens）。
	it("does not repeat the selection rules when the invoke_skill description already carries them", () => {
		const skills = [{ name: "visible", description: "Media workflow", disableModelInvocation: false }];
		const duplicated = formatSkillsForPrompt(skills);
		const deduped = formatSkillsForPrompt(skills, { selectionGuidanceInToolDescription: true });

		expect(INVOKE_SKILL_TOOL_DESCRIPTION).toContain(SKILL_SELECTION_GUIDANCE);
		expect(duplicated).toContain(SKILL_SELECTION_GUIDANCE);
		expect(deduped).not.toContain(SKILL_SELECTION_GUIDANCE);
		expect(deduped).not.toContain("NEVER use bash commands like find");
		// 其余契约（可用技能清单、@skill 说明）不变。
		expect(deduped).toContain("<available_skills>");
		expect(deduped).toContain("`@skill:name`");
	});
});
