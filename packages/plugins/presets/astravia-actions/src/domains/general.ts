import type {
	PluginAppActionExample,
	PluginContext,
	PluginJsonSchema,
} from "@astravia-org/plugin-sdk";
import { createAstraviaActionRegistrar } from "../action-usage";

type GeneralQueryInput = { operation: "help" } | { operation: "get" };
type GeneralManageInput =
	| { operation: "set-notifications"; enabled: boolean }
	| { operation: "set-execution-mode"; mode: "sandbox" | "full-access" }
	| { operation: "set-workspace"; path: string };

const querySchema: PluginJsonSchema = {
	type: "object",
	oneOf: [
		{ properties: { operation: { const: "help" } }, required: ["operation"], additionalProperties: false },
		{ properties: { operation: { const: "get" } }, required: ["operation"], additionalProperties: false },
	],
};

const manageSchema: PluginJsonSchema = {
	type: "object",
	oneOf: [
		{
			properties: { operation: { const: "set-notifications" }, enabled: { type: "boolean" } },
			required: ["operation", "enabled"],
			additionalProperties: false,
		},
		{
			properties: {
				operation: { const: "set-execution-mode" },
				mode: { enum: ["sandbox", "full-access"] },
			},
			required: ["operation", "mode"],
			additionalProperties: false,
		},
		{
			properties: { operation: { const: "set-workspace" }, path: { type: "string", minLength: 1 } },
			required: ["operation", "path"],
			additionalProperties: false,
		},
	],
};

const queryExamples: PluginAppActionExample<GeneralQueryInput>[] = [
	{ description: "Read general settings", input: { operation: "get" } },
];
const manageExamples: PluginAppActionExample<GeneralManageInput>[] = [
	{ description: "Run in the sandbox by default", input: { operation: "set-execution-mode", mode: "sandbox" } },
	{ description: "Turn off system notifications", input: { operation: "set-notifications", enabled: false } },
];

export function registerGeneralActions(ctx: PluginContext): void {
	const register = createAstraviaActionRegistrar(ctx, "general");
	register<GeneralQueryInput>({
		id: "general.query",
		publicId: "general.query",
		title: "%action.general.query.title%",
		summary: "%action.general.query.summary%",
		description:
			'Object argument; operation is "help" or "get". get returns the workspace, notifications, default execution mode, and sandbox capability.',
		keywords: ["通用", "general", "通知", "沙盒", "workspace", "工作区", "执行模式", "设置"],
		effect: "read",
		inputSchema: querySchema,
		examples: queryExamples,
		handler: async ({ input }) => {
			if (input.operation === "help") {
				return {
					guidance:
						"general covers Settings → General. Appearance queries → appearance.query; language/theme changes → appearance.theme; Agent experimental toggles → agent.query / agent.manage; knowledge base processing → knowledge.query get-processing / knowledge.manage set-processing; for models/MCP use models.* / mcp.*.",
					actions: [
						{ id: "general.query", inputSchema: querySchema, examples: queryExamples },
						{ id: "general.manage", inputSchema: manageSchema, examples: manageExamples },
					],
				};
			}
			return ctx.official.general.getSettings();
		},
	});
	register<GeneralManageInput>({
		id: "general.manage",
		publicId: "general.manage",
		title: "%action.general.manage.title%",
		summary: "%action.general.manage.summary%",
		description:
			'Object argument; operation is "set-notifications", "set-execution-mode", or "set-workspace".',
		keywords: ["通用", "通知", "沙盒", "full-access", "workspace", "工作区", "执行模式"],
		effect: "write",
		approval: {
			defaultPresentation: "general.set-notifications",
			presentations: [
				{ id: "general.set-notifications", title: "Confirm notification setting change", description: "Confirm the notification toggle." },
				{
					id: "general.set-execution-mode",
					title: "Confirm default execution mode change",
					description: "Confirm the execution mode change.",
				},
				{ id: "general.set-workspace", title: "Confirm workspace path change", description: "Show the workspace path and allow editing it." },
			],
			presentationByOperation: {
				"set-notifications": "general.set-notifications",
				"set-execution-mode": "general.set-execution-mode",
				"set-workspace": "general.set-workspace",
			},
		},
		inputSchema: manageSchema,
		examples: manageExamples,
		handler: ({ input }) => ctx.official.general.setSettings(input),
	});
}
