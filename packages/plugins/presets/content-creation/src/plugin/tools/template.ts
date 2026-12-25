import type { PluginContext } from "@astravia-org/plugin-sdk";
import type { ContentCreationAgentService } from "../../agent/service";
import {
	findContentWorkflowTemplate,
	listContentWorkflowTemplates,
} from "../../templates/workflow-templates";
import { ContentCustomTemplateStore } from "../../templates/custom-templates";
import {
	CONTENT_PROJECT_DIR_PROPERTY,
	CONTENT_REVISION_PROPERTY,
	CONTENT_WORKSPACE_TAB_ID,
	type ContentProjectInput,
	resolveContentProjectCwd,
} from "./shared";
import { contentCreationToolError } from "./tool-error";

export const CONTENT_TEMPLATE_OPERATION_DESCRIPTION = `
List or apply built-in workflow templates without spending quota.
- list: return available template ids, titles, categories, aspect ratios and source summaries; optionally filter by category or query.
- use: build the template's character, scene, shot prompt/video and output nodes with all connections in the project graph, then open the workspace canvas.
`.trim();

export const CONTENT_TEMPLATE_INPUT_SCHEMA = {
	oneOf: [
		{
			type: "object",
			properties: {
				action: { const: "list" },
				category: { type: "string", minLength: 1 },
			},
			required: ["action"],
			additionalProperties: false,
		},
		{
			type: "object",
			properties: {
				action: { const: "use" },
				templateId: { type: "string", minLength: 1 },
				projectDir: CONTENT_PROJECT_DIR_PROPERTY,
				expectedRevision: CONTENT_REVISION_PROPERTY,
			},
			required: ["action", "templateId"],
			additionalProperties: false,
		},
	],
} as const;

export type TemplateInput =
	| { action: "list"; category?: string }
	| (ContentProjectInput & { action: "use"; templateId: string; expectedRevision?: number });

export async function executeContentTemplate(
	ctx: PluginContext,
	agent: ContentCreationAgentService,
	session: { readonly id: string; readonly cwd: string },
	input: TemplateInput,
) {
	try {
		const customTemplates = new ContentCustomTemplateStore(ctx.storage);
		if (input.action === "list") {
			const templates = listContentWorkflowTemplates(input.category);
			const custom = await customTemplates.list();
			return { ok: true, templates, customTemplates: custom, totalCount: templates.length + custom.length };
		}
		const template = findContentWorkflowTemplate(input.templateId);
		const cwd = resolveContentProjectCwd(input, session.cwd);
		if (!template) {
			const custom = await customTemplates.load(input.templateId);
			if (!custom) {
				return {
					ok: false,
					retryable: true,
					code: "template-not-found",
					error: `workflow template not found: ${input.templateId}`,
					details: {
						availableTemplateIds: [
							...listContentWorkflowTemplates().map((item) => item.id),
							...(await customTemplates.list()).map((item) => item.id),
						],
					},
				};
			}
			const before = await agent.inspect(cwd);
			const beforeIds = new Set(before.nodes.map((node) => node.id));
			const project = await agent.applyCustomTemplate(cwd, custom, input.expectedRevision);
			ctx.ui.openActivityTab(CONTENT_WORKSPACE_TAB_ID, { width: "max", cwd: session.cwd, sessionId: session.id });
			return {
				ok: true,
				status: "applied",
				templateId: custom.id,
				projectId: project.projectId,
				revision: project.revision,
				nodeCount: project.graph.nodes.length,
				edgeCount: project.graph.edges.length,
				nodeIds: project.graph.nodes.filter((node) => !beforeIds.has(node.id)).map((node) => node.id),
			};
		}
		const state = await agent.inspect(cwd);
		const basePrefix = `tpl-${template.id}`;
		const prefix = state.nodes.some((node) => node.id.startsWith(`${basePrefix}-`))
			? `${basePrefix}-${crypto.randomUUID().slice(0, 4)}`
			: basePrefix;
		const project = await agent.applyRemakePlan(
			cwd,
			template.plan,
			{ idPrefix: prefix },
			input.expectedRevision,
		);
		ctx.ui.openActivityTab(CONTENT_WORKSPACE_TAB_ID, { width: "max", cwd: session.cwd, sessionId: session.id });
		const nodeIds = project.graph.nodes
			.filter((node) => node.id.startsWith(`${prefix}-`))
			.map((node) => node.id);
		return {
			ok: true,
			status: "applied",
			templateId: template.id,
			projectId: project.projectId,
			revision: project.revision,
			nodeCount: project.graph.nodes.length,
			edgeCount: project.graph.edges.length,
			nodeIds,
		};
	} catch (error) {
		return contentCreationToolError(error);
	}
}
