import { autoLayoutStoryNodes } from "../../interactive/engine";
import { exportStoryHtml } from "../../interactive/export-html";
import { isNewInteractiveStoryDocument, migrateLegacyStory } from "../../interactive/migrate";
import { createBlankStory } from "../../interactive/templates";
import { INTERACTIVE_SCHEMA_VERSION } from "../../interactive/types";
import type { InteractiveStoryDocument, StoryNode } from "../../interactive/types";
import { simulateInteractiveStory, validateInteractiveStory } from "../../interactive/validator";

export const CONTENT_INTERACTIVE_OPERATION_DESCRIPTION = `
Create, validate, simulate and export a branching interactive story (互动剧) without spending quota.
Use create_blank for a starter document, validate/simulate before export, and export_html for an offline player.
`.trim();

export const CONTENT_INTERACTIVE_INPUT_SCHEMA = {
	oneOf: [
		{
			type: "object",
			properties: {
				action: { const: "create_blank" },
				title: { type: "string", minLength: 1 },
				aspectRatio: { type: "string", enum: ["16:9", "9:16"] },
			},
			required: ["action", "title"],
			additionalProperties: false,
		},
		{
			type: "object",
			properties: {
				action: { const: "validate" },
				story: { type: "object", properties: {}, additionalProperties: true },
			},
			required: ["action", "story"],
			additionalProperties: false,
		},
		{
			type: "object",
			properties: {
				action: { const: "simulate" },
				story: { type: "object", properties: {}, additionalProperties: true },
				maxStates: { type: "number" },
			},
			required: ["action", "story"],
			additionalProperties: false,
		},
		{
			type: "object",
			properties: {
				action: { const: "export_html" },
				story: { type: "object", properties: {}, additionalProperties: true },
			},
			required: ["action", "story"],
			additionalProperties: false,
		},
	],
} as const;

export type InteractiveInput =
	| { action: "create_blank"; title: string; aspectRatio?: "16:9" | "9:16" }
	| { action: "validate"; story: InteractiveStoryDocument }
	| { action: "simulate"; story: InteractiveStoryDocument; maxStates?: number }
	| { action: "export_html"; story: InteractiveStoryDocument };

function coerceStory(raw: unknown): InteractiveStoryDocument {
	if (isNewInteractiveStoryDocument(raw)) return raw;
	const migrated = migrateLegacyStory(raw);
	if (migrated) return migrated;
	throw new Error("invalid interactive story document");
}

/** Old tool contract validated cleanly right after create_blank, so build a starter with a reachable ending. */
function createStarterStory(title: string, aspectRatio?: "16:9" | "9:16"): InteractiveStoryDocument {
	const base = createBlankStory({
		projectId: "local",
		title,
		...(aspectRatio ? { aspectRatio } : {}),
	});
	const startId = base.startNodeId;
	const endingId = "ending-1";
	const startNode: StoryNode = {
		...base.nodes[0]!,
		choices: [{ id: "choice-1", label: "Continue", targetNodeId: endingId }],
	};
	const endingNode: StoryNode = {
		id: endingId,
		code: "02",
		title: "Ending",
		role: "ending",
		position: { x: 0, y: 0 },
		media: { kind: "placeholder", durationMs: 8000, placeholderConfirmed: true },
		choices: [],
		events: [],
		ending: { id: endingId, kind: "neutral", title: "Ending" },
	};
	const nodes = autoLayoutStoryNodes([startNode, endingNode], startId);
	return {
		...base,
		schemaVersion: INTERACTIVE_SCHEMA_VERSION,
		storyVersion: 1,
		startNodeId: startId,
		nodes,
	};
}

export function executeContentInteractive(input: InteractiveInput) {
	try {
		switch (input.action) {
			case "create_blank":
				return { ok: true, story: createStarterStory(input.title, input.aspectRatio) };
			case "validate": {
				const report = validateInteractiveStory(coerceStory(input.story));
				const issues = report.issues.map((issue) => ({
					code: issue.code,
					path: issue.nodeId ?? issue.edgeKey ?? issue.choiceId ?? "",
					severity: issue.severity === "error" ? ("error" as const) : ("warning" as const),
					message: issue.message,
				}));
				return { ok: report.valid, issues };
			}
			case "simulate": {
				const story = coerceStory(input.story);
				const result = simulateInteractiveStory(story, {
					enumerateAll: true,
					...(input.maxStates !== undefined ? { maxStatesBudget: input.maxStates } : {}),
				});
				const paths = result.enumeratedPaths ?? (result.run ? [result.run] : []);
				const reachable = new Set<string>();
				for (const path of paths) {
					for (const nodeId of path.nodeSequence) reachable.add(nodeId);
				}
				if (story.startNodeId) reachable.add(story.startNodeId);
				const deadEnds = story.nodes
					.filter((node) => node.role !== "ending" && node.choices.length === 0 && !node.nextNodeId)
					.map((node) => node.id);
				return {
					ok: result.ok,
					reachableNodes: [...reachable],
					reachableEndings: result.reachableEndingIds,
					deadEnds,
					exploredStates: result.exploredStates ?? 0,
					budgetExceeded: result.budgetExceeded ?? false,
				};
			}
			case "export_html": {
				const story = coerceStory(input.story);
				const report = validateInteractiveStory(story);
				const issues = report.issues.map((issue) => ({
					code: issue.code,
					path: issue.nodeId ?? issue.edgeKey ?? issue.choiceId ?? "",
					severity: issue.severity === "error" ? ("error" as const) : ("warning" as const),
					message: issue.message,
				}));
				return {
					ok: report.valid,
					issues,
					html: exportStoryHtml(story, "zh-CN"),
				};
			}
		}
	} catch (error) {
		return { ok: false, retryable: false, error: error instanceof Error ? error.message : String(error) };
	}
}
