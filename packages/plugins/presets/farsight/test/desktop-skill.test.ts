import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("Farsight desktop-control skill", () => {
	it("documents a generic observe-plan-act-verify loop without app-specific hardcoding", async () => {
		const skill = await readFile(resolve(import.meta.dirname, "../agent/skills/desktop-control/SKILL.md"), "utf8");
		expect(skill).toContain("name: desktop-control");
		expect(skill).toContain("observe-plan-act-verify");
		expect(skill).toContain("Follow-up after a summary");
		expect(skill).toContain("The model decides the structure");
		expect(skill).not.toContain("QQ");
		expect(skill).not.toContain("爱奇艺");
		expect(skill).not.toContain("微信");
	});

	it("ships reference guides for observation, recovery and follow-up output", async () => {
		for (const name of ["observation-and-grounding", "recovery-and-safety", "follow-up-and-output"]) {
			const guide = await readFile(
				resolve(import.meta.dirname, `../agent/skills/desktop-control/references/${name}.md`),
				"utf8",
			);
			expect(guide.length).toBeGreaterThan(200);
		}
	});
});
