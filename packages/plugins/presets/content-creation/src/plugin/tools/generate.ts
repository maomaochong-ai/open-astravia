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
Generate one image, video, or audio asset in a single call: reuse or create the workspace project, add the generator node to the canvas, and prepare a run that waits for the user's global confirmation.

Image and audio accept a plain prompt. Video requires a method-complete prompt or a promptPlan; read the direct-video-creation skill before authoring video. Image generation may bind already-imported reference assetIds. Use inspect/assets/edit when the request needs a multi-node workflow, video reference media, or a specific node ID.
`.trim();

const COMMON_GENERATE_PROPERTIES = {
	projectDir: CONTENT_PROJECT_DIR_PROPERTY,
	expectedRevision: CONTENT_REVISION_PROPERTY,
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
) {
	try {
		const cwd = resolveContentProjectCwd(input, session.cwd);
		const nodeId = crypto.randomUUID();
		const operations: unknown[] = [
			{
				type: "add_node",
				id: nodeId,
				kind: generatorNodeKind(input.kind),
				...agentNodeFields(input),
			},
		];
		if (input.referenceAssetIds?.length) {
			if (input.kind !== "image") {
				throw new Error(
					"referenceAssetIds are only supported for image generation; use configure_video_shot for video media",
				);
			}
			const assetNodeId = crypto.randomUUID();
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
			const createdNodeIds = operations.flatMap((operation) => {
				if (typeof operation !== "object" || operation === null) return [];
				const candidate = operation as { type?: string; id?: unknown };
				return candidate.type === "add_node" && typeof candidate.id === "string" ? [candidate.id] : [];
			});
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
