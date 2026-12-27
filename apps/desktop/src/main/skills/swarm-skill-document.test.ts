import { describe, expect, it } from "vitest";
import {
	parseSkillFile,
	renderNewSwarmSkill,
	renderRegularSkill,
	renderUpdatedSwarmSkill,
	SwarmSkillInputError,
} from "./swarm-skill-document.js";

describe("swarm skill document", () => {
	it("renders a new swarm skill with explicit-only invocation and the chosen color", () => {
		const content = renderNewSwarmSkill({
			name: "dispatch-work",
			description: "Split work across workers",
			color: 4,
			body: "# 打法\n\n先拆活再派工。",
		});
		const parsed = parseSkillFile(content, "dispatch-work");
		expect(parsed.name).toBe("dispatch-work");
		expect(parsed.description).toBe("Split work across workers");
		expect(parsed.swarmColor).toBe(4);
		expect(parsed.frontmatter["disable-model-invocation"]).toBe(true);
		expect(parsed.body).toBe("# 打法\n\n先拆活再派工。");
	});

	it("derives a stable color from the name when no color is given", () => {
		const first = parseSkillFile(renderNewSwarmSkill({ name: "alpha", description: "d", body: "b" }), "alpha");
		const second = parseSkillFile(renderNewSwarmSkill({ name: "alpha", description: "d", body: "b" }), "alpha");
		expect(first.swarmColor).toBe(second.swarmColor);
		expect(first.swarmColor).toBeGreaterThanOrEqual(0);
		expect(first.swarmColor).toBeLessThan(16);
	});

	it("keeps other frontmatter when updating description, color and body", () => {
		const existing = parseSkillFile(
			`---\nname: relay\nalias: Relay\nmetadata:\n  other: keep\n---\n\nold body\n`,
			"relay",
		);
		const updated = renderUpdatedSwarmSkill(existing, { color: 9, description: "new desc", body: "new body" });
		const parsed = parseSkillFile(updated, "relay");
		expect(parsed.frontmatter.alias).toBe("Relay");
		expect((parsed.frontmatter.metadata as Record<string, unknown>).other).toBe("keep");
		expect(parsed.swarmColor).toBe(9);
		expect(parsed.description).toBe("new desc");
		expect(parsed.body).toBe("new body");
	});

	it("adds the marker to a regular skill and removes it on convert back", () => {
		const regular = parseSkillFile(`---\nname: plain\ndescription: Plain skill\n---\n\nbody\n`, "plain");
		expect(regular.swarmColor).toBeUndefined();
		const marked = parseSkillFile(renderUpdatedSwarmSkill(regular, {}), "plain");
		expect(marked.swarmColor).toBeDefined();
		expect(marked.frontmatter["disable-model-invocation"]).toBe(true);
		const back = parseSkillFile(renderRegularSkill(marked), "plain");
		expect(back.swarmColor).toBeUndefined();
		expect(back.frontmatter["disable-model-invocation"]).toBeUndefined();
		expect(back.body).toBe("body");
	});

	it("rejects invalid names, empty bodies and out-of-range colors", () => {
		expect(() => renderNewSwarmSkill({ name: "Bad Name", description: "d", body: "b" })).toThrow(
			SwarmSkillInputError,
		);
		expect(() => renderNewSwarmSkill({ name: "ok", description: "d", body: "  " })).toThrow(SwarmSkillInputError);
		expect(() => renderNewSwarmSkill({ name: "ok", description: "d", color: 99, body: "b" })).toThrow(
			SwarmSkillInputError,
		);
	});
});
