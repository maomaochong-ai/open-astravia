import type {
	PluginAppActionExample,
	PluginContext,
	PluginJsonSchema,
	PluginOfficialProviderUpsertData,
} from "@astravia-org/plugin-sdk";
import { throwEntityNotFound, throwInvalidInput } from "../action-errors";
import { createAstraviaActionRegistrar } from "../action-usage";

type ModelsQueryInput =
	| { operation: "help" }
	| { operation: "list" }
	| { operation: "get"; provider?: string }
	| { operation: "probe"; provider: string; model: string };
type ModelsManageInput =
	| { operation: "set-default"; modelKey: string }
	| { operation: "upsert-provider"; provider: string; data: PluginOfficialProviderUpsertData }
	| { operation: "remove-provider"; provider: string };

const querySchema: PluginJsonSchema = {
	type: "object",
	oneOf: [
		{ properties: { operation: { const: "help" } }, required: ["operation"], additionalProperties: false },
		{ properties: { operation: { const: "list" } }, required: ["operation"], additionalProperties: false },
		{
			properties: {
				operation: { const: "get" },
				provider: { type: "string", minLength: 1 },
			},
			required: ["operation"],
			additionalProperties: false,
		},
		{
			properties: {
				operation: { const: "probe" },
				provider: { type: "string", minLength: 1 },
				model: { type: "string", minLength: 1 },
			},
			required: ["operation", "provider", "model"],
			additionalProperties: false,
		},
	],
};

const manageSchema: PluginJsonSchema = {
	type: "object",
	oneOf: [
		{
			properties: {
				operation: { const: "set-default" },
				modelKey: { type: "string", minLength: 1, pattern: "^[^/]+/.+$" },
			},
			required: ["operation", "modelKey"],
			additionalProperties: false,
		},
		{
			properties: {
				operation: { const: "upsert-provider" },
				provider: { type: "string", minLength: 1 },
				data: { type: "object", minProperties: 1 },
			},
			required: ["operation", "provider", "data"],
			additionalProperties: false,
		},
		{
			properties: {
				operation: { const: "remove-provider" },
				provider: { type: "string", minLength: 1 },
			},
			required: ["operation", "provider"],
			additionalProperties: false,
		},
	],
};

const queryExamples: PluginAppActionExample<ModelsQueryInput>[] = [
	{ description: "List model settings", input: { operation: "list" } },
	{ description: "Probe model reachability", input: { operation: "probe", provider: "openai", model: "gpt-4o" } },
];
const manageExamples: PluginAppActionExample<ModelsManageInput>[] = [
	{ description: "Set the default model", input: { operation: "set-default", modelKey: "openai/gpt-4o" } },
	{
		description: "Create/update a provider (the user enters the API Key in the approval dialog; never pass a real key in the arguments)",
		input: {
			operation: "upsert-provider",
			provider: "openai",
			data: { baseUrl: "https://api.openai.com/v1", displayName: "OpenAI" },
		},
	},
];

export function registerModelsActions(ctx: PluginContext): void {
	const register = createAstraviaActionRegistrar(ctx, "models");
	register<ModelsQueryInput>({
		id: "models.query",
		publicId: "models.query",
		title: "%action.models.query.title%",
		summary: "%action.models.query.summary%",
		description: 'Object argument; operation is "help", "list", "get", or "probe". apiKey/headers are redacted in results.',
		keywords: ["模型", "model", "provider", "服务商", "defaultModel", "API Key", "probe", "默认模型"],
		effect: "read",
		inputSchema: querySchema,
		examples: queryExamples,
		handler: async ({ input }) => {
			if (input.operation === "help") {
				return {
					guidance:
						"Use models.manage for writes. list/get return apiKey as ***; never write the redacted value back through upsert. Omit apiKey for upsert-provider; the approval dialog asks the user to enter the key by hand.",
					actions: [
						{ id: "models.query", inputSchema: querySchema, examples: queryExamples },
						{ id: "models.manage", inputSchema: manageSchema, examples: manageExamples },
					],
				};
			}
			if (input.operation === "probe") {
				return ctx.official.models.probe(input.provider, input.model);
			}
			if (input.operation === "list") return ctx.official.models.list();
			return ctx.official.models.get(input.provider);
		},
	});
	register<ModelsManageInput>({
		id: "models.manage",
		publicId: "models.manage",
		title: "%action.models.manage.title%",
		summary: "%action.models.manage.summary%",
		description:
			'Object argument; operation is "set-default", "upsert-provider", or "remove-provider". modelKey has the form "provider/modelId". upsert is a patch; omit apiKey, the user enters it by hand in the approval dialog.',
		keywords: ["模型", "model", "provider", "默认模型", "API Key", "服务商", "set-default", "密钥"],
		effect: "write",
		approval: {
			defaultPresentation: "models.set-default",
			presentations: [
				{ id: "models.set-default", title: "Confirm default model change", description: "Confirm the change to the default chat model." },
				{ id: "models.upsert-provider", title: "Confirm creating or updating a model provider", description: "Show the provider configuration and allow editing it." },
				{ id: "models.remove-provider", title: "Confirm model provider deletion", description: "Show the provider to delete." },
			],
			presentationByOperation: {
				"set-default": "models.set-default",
				"upsert-provider": "models.upsert-provider",
				"remove-provider": "models.remove-provider",
			},
		},
		inputSchema: manageSchema,
		examples: manageExamples,
		assertReady: async ({ input }) => {
			if (input.operation === "set-default") {
				try {
					await ctx.official.models.assertModelKeyExists(input.modelKey, input.operation);
				} catch (error) {
					throwInvalidInput(error instanceof Error ? error.message : String(error), {
						operation: input.operation,
						modelKey: input.modelKey,
					});
				}
				return;
			}
			if (input.operation === "remove-provider") {
				const ids = await ctx.official.models.listProviderIds();
				if (ids.includes(input.provider)) return;
				throwEntityNotFound({
					operation: input.operation,
					entity: "model provider",
					idField: "provider",
					id: input.provider,
					queryAction: "models.query",
					queryExample: { operation: "list" },
					resultIdPath: "providers[].id",
					availableIds: ids,
				});
			}
		},
		handler: async ({ input }) => {
			if (input.operation === "set-default") {
				return {
					operation: input.operation,
					...(await ctx.official.models.setDefault(input.modelKey)),
				};
			}
			if (input.operation === "remove-provider") {
				await ctx.official.models.removeProvider(input.provider);
				return { operation: input.operation, provider: input.provider };
			}
			return {
				operation: input.operation,
				provider: input.provider,
				config: await ctx.official.models.upsertProvider(input.provider, input.data),
			};
		},
	});
}
