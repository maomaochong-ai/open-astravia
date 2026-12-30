import type { PluginContext } from "@astravia-org/plugin-sdk";
import { VIDEO_PROMPT_PLAN_SCHEMA } from "../../agent/generation-prompt-plan";
import type { ContentCreationAgentService } from "../../agent/service";
import type { ContentRunApprovalStore } from "../run-approval";
import {
	CONTENT_PROJECT_DIR_PROPERTY,
	CONTENT_REVISION_PROPERTY,
	CONTENT_WORKSPACE_TAB_ID,
	type ContentProjectInput,
	resolveContentProjectCwd,
} from "./shared";
import { contentCreationToolError } from "./tool-error";

export const CONTENT_GENERATE_OPERATION_DESCRIPTION = `
Generate one image, video, or audio asset in a single call: reuse or create the workspace project, configure a generator node on the canvas, and prepare a run that waits for the user's global confirmation.

When the selected node (selection context / prompt attachment) is an existing generator node of the matching kind, pass its node ID as targetNodeId to update and run that node in place. Omitting targetNodeId reuses a single selected matching generator node automatically; only when none is selected does the call add a new node. Image and audio accept a plain prompt. Video requires a method-complete prompt or a promptPlan; read the direct-video-creation skill before authoring video. Image generation may bind already-imported reference assetIds. Use inspect/assets/edit when the request needs a multi-node workflow, video reference media, or a specific node ID.
`.trim();

const COMMON_GENERATE_PROPERTIES = {
	projectDir: CONTENT_PROJECT_DIR_PROPERTY,
	expectedRevision: CONTENT_REVISION_PROPERTY,
	targetNodeId: {
		type: "string",
		minLength: 1,
		description:
			"Existing generator node to update and run in place (for example the selected 图片生成 node). Omit to reuse the single selected matching generator node or create a new node.",
	},
	name: { type: "string", minLength: 1 },
	purpose: { type: "string", minLength: 1 },
	modelSelection: { type: "string", enum: ["automatic", "specific"] },
	providerId: { type: "string" },
	modelId: { type: "string" },
} as const;

export const CONTENT_GENERATE_INPUT_SCHEMA = {
	oneOf: [
		{
			type: "object",
			properties: {
				kind: { const: "image" },
				prompt: { type: "string", minLength: 1 },
				aspectRatio: { type: "string" },
				quality: { type: "string" },
				resolution: { type: "string" },
				referenceAssetIds: {
					type: "array",
					minItems: 1,
					items: { type: "string", minLength: 1 },
				},
				...COMMON_GENERATE_PROPERTIES,
			},
			required: ["kind", "prompt"],
			additionalProperties: false,
		},
		{
			type: "object",
			properties: {
				kind: { const: "video" },
				prompt: { type: "string", minLength: 1 },
				promptPlan: VIDEO_PROMPT_PLAN_SCHEMA,
				aspectRatio: { type: "string" },
				duration: { type: "number" },
				resolution: { type: "string" },
				...COMMON_GENERATE_PROPERTIES,
			},
			required: ["kind"],
			additionalProperties: false,
		},
		{
			type: "object",
			properties: {
				kind: { const: "audio" },
				prompt: { type: "string", minLength: 1 },
				voice: { type: "string" },
				duration: { type: "number" },
				...COMMON_GENERATE_PROPERTIES,
			},
			required: ["kind", "prompt"],
			additionalProperties: false,
		},
	],
} as const;

export interface GenerateInput extends ContentProjectInput {
	kind: "image" | "video" | "audio";
	prompt?: string;
	promptPlan?: unknown;
	expectedRevision?: number;
	targetNodeId?: string;
	name?: string;
	purpose?: string;
	aspectRatio?: string;
	quality?: string;
	resolution?: string;
	duration?: number;
	voice?: string;
	modelSelection?: "automatic" | "specific";
	providerId?: string;
	modelId?: string;
	referenceAssetIds?: string[];
}

export async function executeContentGenerate(
	ctx: PluginContext,
	agent: ContentCreationAgentService,
	runApprovals: ContentRunApprovalStore,
	session: { readonly id: string; readonly cwd: string },
	input: GenerateInput,
	readSelectedNodeIds?: () => readonly string[],
) {
	try {
		const cwd = resolveContentProjectCwd(input, session.cwd);
		const nodeKind = generatorNodeKind(input.kind);
		const fields = agentNodeFields(input);
		let targetNodeId = input.targetNodeId?.trim() || undefined;
		if (!targetNodeId && readSelectedNodeIds) {
			const selected = readSelectedNodeIds();
			if (selected.length === 1) {
				const candidate = selected[0];
				const selectedProject = await agent.readProject(cwd).catch(() => undefined);
				if (selectedProject?.graph.nodes.some((node) => node.id === candidate && node.kind === nodeKind)) {
					targetNodeId = candidate;
				}
			}
		}
		if (targetNodeId) {
			const project = await agent.readProject(cwd);
			const target = project.graph.nodes.find((node) => node.id === targetNodeId);
			if (!target) throw new Error(`node not found: ${targetNodeId}`);
			if (target.kind !== nodeKind) {
				throw new Error(`targetNodeId must identify an existing ${nodeKind} node`);
			}
		}
		const nodeId = targetNodeId ?? crypto.randomUUID();
		const createdNodeIds: string[] = targetNodeId ? [] : [nodeId];
		const operations: unknown[] = targetNodeId
			? [{ type: "update_node", nodeId: targetNodeId, ...fields }]
			: [{ type: "add_node", id: nodeId, kind: nodeKind, ...fields }];
		if (input.referenceAssetIds?.length) {
			if (input.kind !== "image") {
				throw new Error(
					"referenceAssetIds are only supported for image generation; use configure_video_shot for video media",
				);
			}
			const assetNodeId = crypto.randomUUID();
			createdNodeIds.push(assetNodeId);
			operations.unshift({
				type: "add_node",
				id: assetNodeId,
				kind: "asset",
				assetIds: input.referenceAssetIds,
			});
			operations.push({
				type: "bind_assets",
				sourceNodeId: assetNodeId,
				targetNodeId: nodeId,
				assetIds: input.referenceAssetIds,
				targetInput: "referenceImages",
			});
		}
		const project = await agent.edit(cwd, operations, input.expectedRevision);
		let run;
		try {
			run = await agent.prepareRun(cwd, [nodeId], project.revision);
		} catch (error) {
			if (createdNodeIds.length > 0) {
				await agent
					.edit(cwd, createdNodeIds.map((createdId) => ({ type: "delete_node", nodeId: createdId })))
					.catch(() => undefined);
			}
			throw error;
		}
		runApprovals.request(run.id);
		ctx.ui.openActivityTab(CONTENT_WORKSPACE_TAB_ID, { width: "max", cwd: session.cwd, sessionId: session.id });
		return {
			ok: true,
			status: "awaiting-confirmation",
			projectId: project.projectId,
			revision: project.revision,
			nodeId,
			reused: Boolean(targetNodeId),
			run,
		};
	} catch (error) {
		return contentCreationToolError(error);
	}
}

function generatorNodeKind(kind: GenerateInput["kind"]): "image-generator" | "video-generator" | "audio-generator" {
	switch (kind) {
		case "image":
			return "image-generator";
		case "video":
			return "video-generator";
		case "audio":
			return "audio-generator";
	}
}

function agentNodeFields(input: GenerateInput): Record<string, unknown> {
	if (input.kind === "video") {
		if (Boolean(input.prompt) === Boolean(input.promptPlan)) {
			throw new Error("video generation requires exactly one of prompt or promptPlan");
		}
	} else if (!input.prompt) {
		throw new Error(`${input.kind} generation requires prompt`);
	}
	const fields: Record<string, unknown> = {};
	for (const key of [
		"prompt",
		"promptPlan",
		"name",
		"purpose",
		"aspectRatio",
		"quality",
		"resolution",
		"duration",
		"voice",
		"modelSelection",
		"providerId",
		"modelId",
	] as const) {
		if (input[key] !== undefined) fields[key] = input[key];
	}
	return fields;
}
