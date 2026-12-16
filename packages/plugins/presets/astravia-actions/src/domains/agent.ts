import type {
	PluginAppActionExample,
	PluginContext,
	PluginJsonSchema,
	PluginOfficialExperimentalSettings,
} from "@astravia-org/plugin-sdk";
import { createAstraviaActionRegistrar } from "../action-usage";

type AgentQueryInput = { operation: "help" } | { operation: "get" };
type AgentManageInput = {
	operation: "set-experimental";
	data: Partial<PluginOfficialExperimentalSettings>;
};

const querySchema: PluginJsonSchema = {
	type: "object",
	oneOf: [
		{ properties: { operation: { const: "help" } }, required: ["operation"], additionalProperties: false },
		{ properties: { operation: { const: "get" } }, required: ["operation"], additionalProperties: false },
	],
};

const manageSchema: PluginJsonSchema = {
	type: "object",
	properties: {
		operation: { const: "set-experimental" },
		data: {
			type: "object",
			properties: {
				astraviaCli: { type: "boolean" },
				promptPrediction: { type: "boolean" },
				agentSkills: { type: "boolean" },
			},
			minProperties: 1,
			additionalProperties: false,
		},
	},
	required: ["operation", "data"],
	additionalProperties: false,
};

const queryExamples: PluginAppActionExample<AgentQueryInput>[] = [
	{ description: "Read the Agent experimental toggles", input: { operation: "get" } },
];
const manageExamples: PluginAppActionExample<AgentManageInput>[] = [
	{
		description: "Turn on input prediction",
		input: { operation: "set-experimental", data: { promptPrediction: true } },
	},
];

export function registerAgentActions(ctx: PluginContext): void {
	const register = createAstraviaActionRegistrar(ctx, "agent");
	register<AgentQueryInput>({
		id: "agent.query",
		publicId: "agent.query",
		title: "%action.agent.query.title%",
		summary: "%action.agent.query.summary%",
		description:
			'Object argument; operation is "help" or "get". get returns a snapshot of the Agent experimental toggles. Matches Settings → Agent.',
		keywords: ["agent", "Agent", "实验", "experimental", "Astravia CLI", "输入预测", "技能扩展", "agentSkills"],
		effect: "read",
		inputSchema: querySchema,
		examples: queryExamples,
		handler: async ({ input }) => {
			if (input.operation === "help") {
				return {
					guidance:
						"agent covers the experimental toggles in Settings → Agent. Workspace/notifications/execution mode → general.*; appearance queries → appearance.query; language/theme changes → appearance.theme; enabling/disabling abilities (skills) and marketplace installs → skills.*.",
					actions: [
						{ id: "agent.query", inputSchema: querySchema, examples: queryExamples },
						{ id: "agent.manage", inputSchema: manageSchema, examples: manageExamples },
					],
				};
			}
			return { experimental: await ctx.official.agent.getExperimental() };
		},
	});
	register<AgentManageInput>({
		id: "agent.manage",
		publicId: "agent.manage",
		title: "%action.agent.manage.title%",
		summary: "%action.agent.manage.summary%",
		description: 'Object argument; operation is "set-experimental". data must contain at least one experimental feature toggle.',
		keywords: ["agent", "实验", "experimental", "astraviaCli", "promptPrediction", "agentSkills"],
		effect: "write",
		approval: {
			defaultPresentation: "agent.set-experimental",
			presentations: [
				{ id: "agent.set-experimental", title: "Confirm experimental feature change", description: "Confirm the experimental feature change." },
			],
			presentationByOperation: { "set-experimental": "agent.set-experimental" },
		},
		inputSchema: manageSchema,
		examples: manageExamples,
		handler: async ({ input }) => ({
			operation: input.operation,
			experimental: await ctx.official.agent.setExperimental(input.data),
		}),
	});
}
