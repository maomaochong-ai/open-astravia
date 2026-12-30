import { Kind, type TSchema } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import type { PluginContext } from "@astravia-org/plugin-sdk";
import type { ContentCreationAgentService } from "../../agent/service";
import type { ContentLocalAssetService } from "../../generation/local-asset-service";
import type { ContentRunApprovalStore } from "../run-approval";
import { CONTENT_ASSETS_INPUT_SCHEMA, executeContentAssets, type AssetsInput } from "./assets";
import { CONTENT_EXECUTION_OPERATIONS, type ContentExecutionOperation } from "./catalog";
import { CONTENT_EDIT_INPUT_SCHEMA, executeContentEdit, type EditInput } from "./edit";
import { CONTENT_INSPECT_INPUT_SCHEMA, executeContentInspect, type InspectInput } from "./inspect";
import { CONTENT_RUN_INPUT_SCHEMA, executeContentRun, type RunInput } from "./run";
import { CONTENT_GENERATE_INPUT_SCHEMA, executeContentGenerate, type GenerateInput } from "./generate";
import { CONTENT_TEMPLATE_INPUT_SCHEMA, executeContentTemplate, type TemplateInput } from "./template";
import { CONTENT_ENTITY_INPUT_SCHEMA, executeContentEntity, type EntityInput } from "./entity";
import { CONTENT_PROJECT_INPUT_SCHEMA, executeContentProject, type ProjectInput } from "./project";
import { getContentProjectRegistry } from "../../project/registry";
import { CONTENT_H3_INPUT_SCHEMA, executeContentH3, type H3Input } from "./h3";
import { CONTENT_INTERACTIVE_INPUT_SCHEMA, executeContentInteractive, type InteractiveInput } from "./interactive";
import { CONTENT_MEDIA_INPUT_SCHEMA, executeContentMedia, type MediaInput } from "./media";
import { CONTENT_REMAKE_INPUT_SCHEMA, executeContentRemake, type RemakeInput } from "./remake";
import { RemakeAdaptationService } from "../../remake/adaptation";
import { runReferenceBreakdown } from "../../remake/reference-breakdown";
import { CONTENT_TOOL_SCOPE_USE } from "./shared";

export const CONTENT_EXECUTE_TOOL_NAME = "content_creation_execute";

const CONTENT_EXECUTE_TOOL_DESCRIPTION = `
Execute one validated content-creation domain operation. Use content_creation_search first and copy the returned schema into input.

inspect is read-only; assets lists or imports authorized local media; edit atomically applies a revision-bound operation batch; run prepares, lists, waits on, or cancels generation; generate configures the selected matching generator node in place (or adds one when none is selected) and prepares its run in a single call; project manages listed projects, templates apply built-in workflow templates, entity extracts story entities, and media/remake/interactive/h3 handle production utilities. Nested input is validated again inside the plugin. Preparing a run never spends quota, and generation starts only after the user's global confirmation.
`.trim();

interface ExecuteInput {
	operation: ContentExecutionOperation;
	input: Record<string, unknown>;
}

const OPERATION_SCHEMAS: Readonly<Record<ContentExecutionOperation, TSchema>> = {
	inspect: toTypeBoxSchema(CONTENT_INSPECT_INPUT_SCHEMA),
	assets: toTypeBoxSchema(CONTENT_ASSETS_INPUT_SCHEMA),
	edit: toTypeBoxSchema(CONTENT_EDIT_INPUT_SCHEMA),
	run: toTypeBoxSchema(CONTENT_RUN_INPUT_SCHEMA),
	generate: toTypeBoxSchema(CONTENT_GENERATE_INPUT_SCHEMA),
	project: toTypeBoxSchema(CONTENT_PROJECT_INPUT_SCHEMA),
	template: toTypeBoxSchema(CONTENT_TEMPLATE_INPUT_SCHEMA),
	entity: toTypeBoxSchema(CONTENT_ENTITY_INPUT_SCHEMA),
	media: toTypeBoxSchema(CONTENT_MEDIA_INPUT_SCHEMA),
	remake: toTypeBoxSchema(CONTENT_REMAKE_INPUT_SCHEMA),
	interactive: toTypeBoxSchema(CONTENT_INTERACTIVE_INPUT_SCHEMA),
	h3: toTypeBoxSchema(CONTENT_H3_INPUT_SCHEMA),
};

export function registerContentExecuteTool(
	ctx: PluginContext,
	agent: ContentCreationAgentService,
	runApprovals: ContentRunApprovalStore,
	localAssets: ContentLocalAssetService,
	readSelectedNodeIds?: () => readonly string[],
): void {
	const projectRegistry = getContentProjectRegistry(ctx.storage);
	ctx.agent.registerTool<ExecuteInput>({
		id: "execute-content-creation-operation",
		name: CONTENT_EXECUTE_TOOL_NAME,
		label: "%tool.execute.label%",
		description: CONTENT_EXECUTE_TOOL_DESCRIPTION,
		parameters: {
			type: "object",
			properties: {
				operation: {
					type: "string",
					enum: CONTENT_EXECUTION_OPERATIONS,
					description: "Domain operation selected from content_creation_search.",
				},
				input: {
					type: "object",
					description: "Operation-specific input matching the schema returned by content_creation_search.",
					additionalProperties: true,
				},
			},
			required: ["operation", "input"],
			additionalProperties: false,
		},
		scope_use: CONTENT_TOOL_SCOPE_USE,
		handler: async ({ session, trigger }) => {
			const issue = validateContentOperationInput(trigger.input.operation, trigger.input.input);
			if (issue) return issue;
			switch (trigger.input.operation) {
				case "inspect":
					return executeContentInspect(agent, session.cwd, trigger.input.input as unknown as InspectInput);
				case "assets":
					return executeContentAssets(ctx, localAssets, session, trigger.input.input as unknown as AssetsInput);
				case "edit":
					return executeContentEdit(ctx, agent, session, trigger.input.input as unknown as EditInput);
				case "run":
					return executeContentRun(agent, runApprovals, session.cwd, trigger.input.input as unknown as RunInput);
				case "generate":
					return executeContentGenerate(
						ctx,
						agent,
						runApprovals,
						session,
						trigger.input.input as unknown as GenerateInput,
						readSelectedNodeIds,
					);
				case "project":
					return executeContentProject(
						ctx,
						agent,
						projectRegistry,
						session,
						trigger.input.input as unknown as ProjectInput,
					);
				case "template":
					return executeContentTemplate(ctx, agent, session, trigger.input.input as unknown as TemplateInput);
				case "entity":
					return executeContentEntity(
						ctx,
						agent,
						ctx.ai,
						session,
						trigger.input.input as unknown as EntityInput,
					);
				case "media":
					return executeContentMedia(trigger.input.input as unknown as MediaInput, {
						command: ctx.command,
						fs: ctx.fs,
						network: ctx.network,
						cwd: session.cwd,
					});
				case "remake":
					return executeContentRemake(trigger.input.input as unknown as RemakeInput, {
						cwd: session.cwd,
						applyPlan: (cwd, plan, options) => agent.applyRemakePlan(cwd, plan, options),
						breakdownReference: (cwd, options) =>
							runReferenceBreakdown({ command: ctx.command, fs: ctx.fs }, cwd, options),
						adaptPlan: (input) => new RemakeAdaptationService(ctx.ai).adapt(input),
					});
				case "interactive":
					return executeContentInteractive(trigger.input.input as unknown as InteractiveInput);
				case "h3":
					return executeContentH3(trigger.input.input as unknown as H3Input, {
						command: ctx.command,
						fs: ctx.fs,
					});
			}
		},
	});
}

export function validateContentOperationInput(operation: ContentExecutionOperation, input: Record<string, unknown>) {
	const schema = OPERATION_SCHEMAS[operation];
	if (Value.Check(schema, input)) return undefined;
	const error = Value.Errors(schema, input).First();
	return {
		ok: false,
		retryable: true,
		code: "content-operation-input-invalid",
		error: error?.message ?? "content operation input is invalid",
		details: {
			operation,
			path: error?.path ?? "",
			hint: "Call content_creation_search with the exact operation ID and retry with the returned schema.",
		},
	};
}

function toTypeBoxSchema(value: unknown): TSchema {
	if (!isRecord(value)) return { [Kind]: "Any" } as TSchema;
	const result: Record<PropertyKey, unknown> = {};
	for (const [key, child] of Object.entries(value)) {
		if (key === "oneOf" && Array.isArray(child)) {
			result.anyOf = child.map(toTypeBoxSchema);
			continue;
		}
		if ((key === "anyOf" || key === "allOf") && Array.isArray(child)) {
			result[key] = child.map(toTypeBoxSchema);
			continue;
		}
		if (key === "properties" && isRecord(child)) {
			result.properties = Object.fromEntries(
				Object.entries(child).map(([name, schema]) => [name, toTypeBoxSchema(schema)]),
			);
			continue;
		}
		if (key === "items" && isRecord(child)) {
			result.items = toTypeBoxSchema(child);
			continue;
		}
		result[key] = child;
	}
	result[Kind] = schemaKind(result);
	return result as unknown as TSchema;
}

function schemaKind(schema: Record<PropertyKey, unknown>): string {
	if (Array.isArray(schema.anyOf)) return "Union";
	if (Array.isArray(schema.allOf)) return "Intersect";
	if (Object.hasOwn(schema, "const")) return "Literal";
	switch (schema.type) {
		case "object": return "Object";
		case "array": return "Array";
		case "string": return "String";
		case "number": return "Number";
		case "integer": return "Integer";
		case "boolean": return "Boolean";
		case "null": return "Null";
		default: return "Any";
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
