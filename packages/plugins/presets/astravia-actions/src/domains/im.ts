import type { PluginAppActionExample, PluginContext, PluginJsonSchema } from "@astravia-org/plugin-sdk";
import { throwInvalidInput } from "../action-errors";
import { createAstraviaActionRegistrar } from "../action-usage";

type ImQueryInput =
	| { operation: "help" }
	| { operation: "status" }
	| { operation: "logs"; limit?: number };
type ImManageInput =
	| { operation: "set-enabled"; enabled: boolean }
	| { operation: "restart" }
	| { operation: "set-agent-model"; modelKey: string | null; reasoningLevel?: string }
	| {
			operation: "set-feishu-config";
			/** 可省略；审批弹窗中由用户填写。 */
			appId?: string;
			/** 切勿由 Agent 填写真实密钥；留空，审批弹窗由用户手填。 */
			appSecret?: string;
			verificationToken?: string;
			encryptKey?: string;
			baseUrl?: string;
			enabled?: boolean;
	  };

const querySchema: PluginJsonSchema = {
	type: "object",
	oneOf: [
		{ properties: { operation: { const: "help" } }, required: ["operation"], additionalProperties: false },
		{ properties: { operation: { const: "status" } }, required: ["operation"], additionalProperties: false },
		{
			properties: {
				operation: { const: "logs" },
				limit: { type: "integer", minimum: 1, maximum: 200 },
			},
			required: ["operation"],
			additionalProperties: false,
		},
	],
};

const manageSchema: PluginJsonSchema = {
	type: "object",
	oneOf: [
		{
			properties: {
				operation: { const: "set-enabled" },
				enabled: { type: "boolean" },
			},
			required: ["operation", "enabled"],
			additionalProperties: false,
		},
		{ properties: { operation: { const: "restart" } }, required: ["operation"], additionalProperties: false },
		{
			properties: {
				operation: { const: "set-agent-model" },
				modelKey: { type: ["string", "null"], minLength: 1 },
				reasoningLevel: { type: "string", minLength: 1 },
			},
			required: ["operation", "modelKey"],
			additionalProperties: false,
		},
		{
			properties: {
				operation: { const: "set-feishu-config" },
				appId: { type: "string" },
				appSecret: { type: "string" },
				verificationToken: { type: "string" },
				encryptKey: { type: "string" },
				baseUrl: { type: "string" },
				enabled: { type: "boolean" },
			},
			required: ["operation"],
			additionalProperties: false,
		},
	],
};

const queryExamples: PluginAppActionExample<ImQueryInput>[] = [
	{ description: "View IM status", input: { operation: "status" } },
];
const manageExamples: PluginAppActionExample<ImManageInput>[] = [
	{ description: "Enable IM", input: { operation: "set-enabled", enabled: true } },
	{ description: "Restart IM", input: { operation: "restart" } },
	{
		description: "Configure Feishu credentials (the user enters the secrets in the dialog)",
		input: { operation: "set-feishu-config", appId: "cli_xxx" },
	},
];

export function registerImActions(ctx: PluginContext): void {
	const register = createAstraviaActionRegistrar(ctx, "im");
	register<ImQueryInput>({
		id: "im.query",
		publicId: "im.query",
		title: "%action.im.query.title%",
		summary: "%action.im.query.summary%",
		description: 'Object argument; operation is "help", "status", or "logs". Secrets are not returned.',
		keywords: ["im", "claw", "飞书", "微信", "旁路", "sidecar"],
		effect: "read",
		inputSchema: querySchema,
		examples: queryExamples,
		handler: async ({ input }) => {
			if (input.operation === "help") {
				return {
					guidance:
						"Use im.manage for writes. To configure Feishu credentials use set-feishu-config: never pass appSecret/verificationToken/encryptKey in the arguments; the user enters the secrets by hand in the approval dialog.",
					actions: [
						{ id: "im.query", inputSchema: querySchema, examples: queryExamples },
						{ id: "im.manage", inputSchema: manageSchema, examples: manageExamples },
					],
				};
			}
			if (input.operation === "status") return ctx.official.im.getStatus();
			return { logs: await ctx.official.im.getLogs(input.limit ?? 50) };
		},
	});
	register<ImManageInput>({
		id: "im.manage",
		publicId: "im.manage",
		title: "%action.im.manage.title%",
		summary: "%action.im.manage.summary%",
		description:
			'Object argument; operation is "set-enabled", "restart", "set-agent-model", or "set-feishu-config". Omit the secret fields of set-feishu-config; the user enters them by hand in the approval dialog.',
		keywords: ["im", "claw", "启用", "重启", "飞书", "凭证", "appSecret", "密钥"],
		effect: "write",
		approval: {
			defaultPresentation: "im.set-enabled",
			presentations: [
				{ id: "im.set-enabled", title: "Confirm enabling/disabling the IM bridge", description: "Show the change to the IM bridge's enabled state." },
				{ id: "im.restart", title: "Confirm IM bridge restart", description: "Confirm restarting the local IM bridge." },
				{ id: "im.set-agent-model", title: "Confirm IM Agent model change", description: "Show the IM Agent model and allow editing it." },
				{
					id: "im.set-feishu-config",
					title: "Confirm Feishu credential setup",
					description: "Show the Feishu app configuration form; the user enters the secrets by hand and they never pass through the Agent.",
				},
			],
			presentationByOperation: {
				"set-enabled": "im.set-enabled",
				restart: "im.restart",
				"set-agent-model": "im.set-agent-model",
				"set-feishu-config": "im.set-feishu-config",
			},
		},
		inputSchema: manageSchema,
		examples: manageExamples,
		assertReady: async ({ input }) => {
			if (input.operation !== "set-agent-model" || input.modelKey === null) return;
			const modelKey = input.modelKey;
			if (!/^[^/]+\/.+$/.test(modelKey)) {
				throwInvalidInput(
					`Refused set-agent-model before user approval: invalid modelKey=${JSON.stringify(modelKey)}. Expected "provider/modelId". Call models.query with {"operation":"list"}.`,
					{ operation: "set-agent-model", idField: "modelKey", id: modelKey },
				);
			}
			try {
				await ctx.official.im.assertModelKeyExists(modelKey);
			} catch (error) {
				throwInvalidInput(error instanceof Error ? error.message : String(error), {
					operation: "set-agent-model",
					modelKey,
				});
			}
		},
		handler: async ({ input }) => {
			if (input.operation === "restart") {
				return { operation: input.operation, ...(await ctx.official.im.restart()) };
			}
			if (input.operation === "set-agent-model") {
				return {
					operation: input.operation,
					...(await ctx.official.im.setAgentModel(input.modelKey, input.reasoningLevel)),
				};
			}
			if (input.operation === "set-feishu-config") {
				const result = await ctx.official.im.setFeishuConfig({
					appId: input.appId,
					appSecret: input.appSecret,
					verificationToken: input.verificationToken,
					encryptKey: input.encryptKey,
					baseUrl: input.baseUrl,
					enabled: input.enabled,
				});
				return { operation: input.operation, ...result };
			}
			return {
				operation: input.operation,
				enabled: input.enabled,
				...(await ctx.official.im.setEnabled(input.enabled)),
			};
		},
	});
}
