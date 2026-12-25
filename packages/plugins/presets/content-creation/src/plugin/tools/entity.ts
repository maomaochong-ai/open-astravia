import type { PluginAiApi, PluginContext } from "@astravia-org/plugin-sdk";
import {
	ContentEntityExtractionError,
	ContentEntityExtractionService,
	type ContentStoryEntity,
} from "../../agent/entity-extraction";
import type { ContentCreationAgentService } from "../../agent/service";
import {
	CONTENT_PROJECT_DIR_PROPERTY,
	CONTENT_REVISION_PROPERTY,
	CONTENT_WORKSPACE_TAB_ID,
	type ContentProjectInput,
	resolveContentProjectCwd,
} from "./shared";
import { contentCreationToolError } from "./tool-error";

export const CONTENT_ENTITY_OPERATION_DESCRIPTION = `
Extract reusable story entities (characters with distinct voiceIds, scenes, props) from provided text or from an existing node's prompt text without spending generation quota.
The configured AI model is used when available and a deterministic heuristic extraction is returned otherwise; the result reports source="model" or "fallback". Set createNodes=true to add one prompt node per entity to the canvas.
`.trim();

export const CONTENT_ENTITY_INPUT_SCHEMA = {
	type: "object",
	properties: {
		action: { const: "extract" },
		text: { type: "string", minLength: 1 },
		nodeId: {
			type: "string",
			minLength: 1,
			description: "Existing prompt or generator node whose prompt text is used when text is omitted.",
		},
		createNodes: {
			type: "boolean",
			description: "Add one prompt node per extracted entity to the project graph.",
		},
		modelKey: { type: "string", minLength: 1 },
		projectDir: CONTENT_PROJECT_DIR_PROPERTY,
		expectedRevision: CONTENT_REVISION_PROPERTY,
	},
	required: ["action"],
	additionalProperties: false,
} as const;

export interface EntityInput extends ContentProjectInput {
	action: "extract";
	text?: string;
	nodeId?: string;
	createNodes?: boolean;
	modelKey?: string;
	expectedRevision?: number;
}

export async function executeContentEntity(
	ctx: PluginContext,
	agent: ContentCreationAgentService,
	ai: Pick<PluginAiApi, "complete">,
	session: { readonly id: string; readonly cwd: string },
	input: EntityInput,
) {
	try {
		const cwd = resolveContentProjectCwd(input, session.cwd);
		const state = await agent.inspect(cwd);
		let sourceText = input.text?.trim() ?? "";
		if (!sourceText && input.nodeId?.trim()) {
			const node = state.nodes.find((candidate) => candidate.id === input.nodeId?.trim());
			if (!node) {
				return {
					ok: false,
					retryable: true,
					code: "entity-source-node-not-found",
					error: `node not found: ${input.nodeId}`,
				};
			}
			sourceText = promptTextFromSerializedNode(node as unknown as Record<string, unknown>);
			if (!sourceText) {
				return {
					ok: false,
					retryable: true,
					code: "entity-source-text-missing",
					error: `node has no prompt text to extract entities from: ${node.id}`,
				};
			}
		}
		if (!sourceText) {
			throw new ContentEntityExtractionError(
				"entity extraction requires text or a nodeId whose node contains prompt text",
				"entity-extraction-input-invalid",
			);
		}
		const extraction = new ContentEntityExtractionService(ai).extract({
			text: sourceText,
			...(input.modelKey ? { modelKey: input.modelKey } : {}),
		});
		const result = await extraction;
		const mergedEntities = await persistMergedEntities(ctx, state.projectId, result.entities);
		let createdNodeIds: string[] = [];
		let revision = state.revision;
		if (input.createNodes) {
			const operations = result.entities.map((entity) => ({
				type: "add_node" as const,
				id: crypto.randomUUID(),
				kind: "prompt" as const,
				name: entity.name,
				purpose: `${entity.kind}: ${entity.description}`.slice(0, 200),
				prompt: entity.visualPrompt,
			}));
			const project = await agent.edit(cwd, operations, input.expectedRevision);
			createdNodeIds = operations.map((operation) => operation.id);
			revision = project.revision;
			ctx.ui.openActivityTab(CONTENT_WORKSPACE_TAB_ID, {
				width: "max",
				cwd: session.cwd,
				sessionId: session.id,
			});
		}
		return {
			ok: true,
			entities: mergedEntities,
			extractedCount: result.entities.length,
			source: result.source,
			...(result.modelKey ? { modelKey: result.modelKey } : {}),
			revision,
			...(createdNodeIds.length > 0 ? { createdNodeIds } : {}),
		};
	} catch (error) {
		if (error instanceof ContentEntityExtractionError) {
			return { ok: false, retryable: true, code: error.code, error: error.message };
		}
		return contentCreationToolError(error);
	}
}

async function persistMergedEntities(
	ctx: PluginContext,
	projectId: string,
	extracted: readonly ContentStoryEntity[],
): Promise<ContentStoryEntity[]> {
	const storage = ctx.storage;
	const key = `projects/${encodeURIComponent(projectId)}/entities.json`;
	let existing: ContentStoryEntity[] = [];
	try {
		const raw = await storage.readFile(key, "utf8");
		if (raw) {
			const parsed = JSON.parse(raw) as unknown;
			if (Array.isArray(parsed)) existing = parsed as ContentStoryEntity[];
		}
	} catch {
		existing = [];
	}
	const merged = [...existing];
	for (const entity of extracted) {
		const index = merged.findIndex(
			(candidate) => candidate.name.toLowerCase() === entity.name.toLowerCase() && candidate.kind === entity.kind,
		);
		if (index >= 0) merged[index] = { ...merged[index], ...entity, id: merged[index]?.id ?? entity.id };
		else merged.push(entity);
	}
	try {
		await storage.writeFile(key, JSON.stringify(merged, null, 2), "utf8");
	} catch {
		// Entity persistence is best-effort; the extraction result is still returned.
	}
	return merged;
}

function promptTextFromSerializedNode(node: Record<string, unknown>): string {
	const content = node.content as
		| {
				activeVersion?: string;
				versions?: {
					original?: { segments?: Array<{ type?: string; value?: string }> };
					optimized?: { text?: string };
				};
		  }
		| undefined;
	const optimized = content?.activeVersion === "optimized" ? content.versions?.optimized?.text : undefined;
	const segmentsText = (content?.versions?.original?.segments ?? [])
		.flatMap((segment) => (segment.type === "text" && typeof segment.value === "string" ? [segment.value] : []))
		.join("\n");
	return [optimized ?? segmentsText, node.name, node.purpose]
		.filter((value): value is string => typeof value === "string" && value.trim().length > 0)
		.join("\n")
		.trim();
}
