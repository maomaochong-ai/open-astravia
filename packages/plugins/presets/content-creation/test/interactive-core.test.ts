import { describe, expect, it } from "vitest";
import { autoLayoutStoryNodes, parseScriptToStory } from "../src/interactive/engine";
import { exportStoryHtml } from "../src/interactive/export-html";
import { INTERACTIVE_TEMPLATES, createBlankStory, createStoryFromTemplate } from "../src/interactive/templates";
import { simulateInteractiveStory, validateInteractiveStory } from "../src/interactive/validator";

describe("interactive core domain", () => {
	it("exposes 7 upstream templates with metadata and topology", () => {
		expect(INTERACTIVE_TEMPLATES).toHaveLength(7);
		for (const template of INTERACTIVE_TEMPLATES) {
			expect(template.id).toBeTruthy();
			expect(template.nodeCount).toBeGreaterThan(0);
			expect(template.endingCount).toBeGreaterThan(0);
			expect(template.topology?.nodes.length).toBe(template.nodeCount);
		}
		expect(INTERACTIVE_TEMPLATES.map((template) => template.id)).toEqual(
			expect.arrayContaining(["midnight-station", "palace-reborn-vertical", "fork-road"]),
		);
	});

	it("creates a valid story from every template", () => {
		for (const meta of INTERACTIVE_TEMPLATES) {
			const story = createStoryFromTemplate(meta.id, { projectId: "local" });
			expect(story.sourceKind).toBe("template");
			expect(story.templateId).toBe(meta.id);
			expect(story.nodes.length).toBe(meta.nodeCount);
			expect(story.projectId).toBe("local");
			const report = validateInteractiveStory(story);
			expect(report.issues.filter((issue) => issue.severity === "error"), meta.id).toEqual([]);
			expect(report.valid, meta.id).toBe(true);
			for (const node of story.nodes) {
				expect(node.code).toMatch(/^\d{2}$/);
				expect(typeof node.position.x).toBe("number");
				expect(node.media.kind).toBeTruthy();
			}
		}
		expect(() => createStoryFromTemplate("missing-template", { projectId: "local" })).toThrow();
	});

	it("parses a script into a playable branching story", () => {
		const script = [
			"## 第一场 雨夜",
			"主角站在天台上。",
			"神秘人递来一段录像。",
			"[选项]",
			"- 追问真相 -> 第二场 对峙",
			"## 第二场 对峙",
			"两人对峙，雨水落下。",
		].join("\n");
		const story = parseScriptToStory({
			projectId: "local",
			title: "雨夜",
			scriptText: script,
			aspectRatio: "9:16",
		});
		expect(story.sourceKind).toBe("script");
		expect(story.nodes.length).toBeGreaterThanOrEqual(2);
		expect(story.nodes.some((node) => node.choices.length > 0)).toBe(true);
		const laidOut = autoLayoutStoryNodes(story.nodes, story.startNodeId);
		expect(laidOut.map((node) => node.position)).not.toEqual(story.nodes.map(() => ({ x: 0, y: 0 })));
		const report = validateInteractiveStory(story);
		expect(Array.isArray(report.issues)).toBe(true);
	});

	it("validates a blank story as a dead end until an ending is attached", () => {
		const blank = createBlankStory({ projectId: "local", title: "Blank" });
		const blankReport = validateInteractiveStory(blank);
		expect(blankReport.valid).toBe(false);
		expect(blankReport.issues.some((issue) => issue.code === "dead_end")).toBe(true);

		const withEnding = {
			...blank,
			nodes: [
				{ ...blank.nodes[0]!, choices: [{ id: "c1", label: "Go", targetNodeId: "end" }] },
				{
					id: "end",
					code: "02",
					title: "Ending",
					role: "ending" as const,
					position: { x: 300, y: 0 },
					media: { kind: "placeholder" as const, durationMs: 8000, placeholderConfirmed: true },
					choices: [],
					events: [],
					ending: { id: "end", title: "Ending", kind: "neutral" as const },
				},
			],
		};
		const report = validateInteractiveStory(withEnding);
		expect(report.valid).toBe(true);
	});

	it("simulates a template story and reports reachable endings", () => {
		const story = createStoryFromTemplate("fork-road", { projectId: "local" });
		const result = simulateInteractiveStory(story, { enumerateAll: true });
		expect(result.deterministic).toBe(true);
		expect(result.reachableEndingIds.length).toBeGreaterThan(0);
		expect(result.totalEndings).toBeGreaterThan(0);
		expect(result.ok).toBe(true);
	});

	it("renders a self-contained HTML player for the new story model", () => {
		const story = createStoryFromTemplate("fork-road", { projectId: "local" });
		const html = exportStoryHtml(story, "en-US");
		expect(html).toContain("<!doctype html>");
		expect(html).toContain(`data-story-id="${story.id}"`);
		expect(html).toContain("ig-data");
		expect(html).toContain("Continue");
		expect(html).toContain(story.title);
	});
});
