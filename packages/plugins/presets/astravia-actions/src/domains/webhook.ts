import type {
	PluginAppActionExample,
	PluginContext,
	PluginJsonSchema,
	PluginOfficialWebhookKind,
	PluginOfficialWebhookMessage,
	PluginOfficialWebhookUpdateInput,
} from "@astravia-org/plugin-sdk";
import { throwEntityNotFound } from "../action-errors";
import { createAstraviaActionRegistrar } from "../action-usage";

type WebhookQueryInput =
	| { operation: "help" }
	| { operation: "list" }
	| { operation: "list-providers" };
type WebhookManageInput =
	| {
			operation: "create";
			kind: PluginOfficialWebhookKind;
			name?: string;
			webhookUrl: string;
			signSecret?: string;
			enabled?: boolean;
	  }
	| { operation: "update"; id: string; data: PluginOfficialWebhookUpdateInput }
	| { operation: "set-enabled"; id: string; enabled: boolean }
	| { operation: "delete"; id: string }
	| { operation: "test"; id: string }
	| ({ operation: "send"; id: string } & PluginOfficialWebhookMessage);

const querySchema: PluginJsonSchema = {
	type: "object",
	properties: { operation: { enum: ["help", "list", "list-providers"] } },
	required: ["operation"],
	additionalProperties: false,
};
const manageSchema: PluginJsonSchema = {
	type: "object",
	oneOf: [
		{
			properties: {
				operation: { const: "create" },
				kind: { enum: ["feishu", "dingtalk"] },
				name: { type: "string", minLength: 1 },
				webhookUrl: { type: "string", minLength: 1 },
				signSecret: { type: "string" },
				enabled: { type: "boolean" },
			},
			required: ["operation", "kind", "webhookUrl"],
			additionalProperties: false,
		},
		{
			properties: {
				operation: { const: "update" },
				id: { type: "string", minLength: 1 },
				data: {
					type: "object",
					properties: {
						name: { type: "string", minLength: 1 },
						enabled: { type: "boolean" },
						webhookUrl: { type: "string", minLength: 1 },
						signSecret: { type: "string" },
					},
					minProperties: 1,
					additionalProperties: false,
				},
			},
			required: ["operation", "id", "data"],
			additionalProperties: false,
		},
		{
			properties: {
				operation: { const: "set-enabled" },
				id: { type: "string", minLength: 1 },
				enabled: { type: "boolean" },
			},
			required: ["operation", "id", "enabled"],
			additionalProperties: false,
		},
		...(["delete", "test"] as const).map((operation) => ({
			properties: { operation: { const: operation }, id: { type: "string", minLength: 1 } },
			required: ["operation", "id"],
			additionalProperties: false,
		})),
		{
			properties: {
				operation: { const: "send" },
				id: { type: "string", minLength: 1 },
				text: { type: "string", minLength: 1 },
				title: { type: "string" },
				level: { enum: ["info", "warn", "error", "success"] },
			},
			required: ["operation", "id", "text"],
			additionalProperties: false,
		},
	],
};

const queryExamples: PluginAppActionExample<WebhookQueryInput>[] = [
	{ description: "List webhooks", input: { operation: "list" } },
];
const manageExamples: PluginAppActionExample<WebhookManageInput>[] = [
	{
		description: "Create a Feishu webhook",
		input: {
			operation: "create",
			kind: "feishu",
			name: "Notification bot",
			webhookUrl: "https://open.feishu.cn/open-apis/bot/v2/hook/xxx",
		},
	},
	{ description: "Send a test", input: { operation: "test", id: "..." } },
];

const approvalPresentations = [
	{ id: "webhook.create", title: "Confirm Webhook creation", description: "Show the Webhook configuration and allow editing it." },
	{ id: "webhook.update", title: "Confirm Webhook update", description: "Load the current configuration and allow editing it before confirming." },
	{ id: "webhook.set-enabled", title: "Confirm enabling/disabling a Webhook", description: "Show the change to the Webhook's enabled state." },
	{ id: "webhook.delete", title: "Confirm Webhook deletion", description: "Show the Webhook to delete." },
	{ id: "webhook.test", title: "Confirm Webhook test", description: "Confirm sending a test message." },
	{ id: "webhook.send", title: "Confirm sending a Webhook message", description: "Show the message content and allow editing it." },
];

export function registerWebhookActions(ctx: PluginContext): void {
	const register = createAstraviaActionRegistrar(ctx, "webhook");
	register<WebhookQueryInput>({
		id: "webhook.query",
		publicId: "webhook.query",
		title: "%action.webhook.query.title%",
		summary: "%action.webhook.query.summary%",
		description:
			'Object argument; operation is "help", "list", or "list-providers". list returns only urlMask.',
		keywords: ["webhook", "推送", "飞书", "钉钉", "通知", "机器人"],
		effect: "read",
		inputSchema: querySchema,
		examples: queryExamples,
		handler: async ({ input }) => {
			if (input.operation === "help") {
				return {
					guidance: "list returns only the redacted urlMask; the full URL is submitted only on create/update.",
					actions: [
						{ id: "webhook.query", inputSchema: querySchema, examples: queryExamples },
						{ id: "webhook.manage", inputSchema: manageSchema, examples: manageExamples },
					],
				};
			}
			return input.operation === "list-providers"
				? { providers: await ctx.official.webhook.listProviders() }
				: { endpoints: await ctx.official.webhook.list() };
		},
	});
	register<WebhookManageInput>({
		id: "webhook.manage",
		publicId: "webhook.manage",
		title: "%action.webhook.manage.title%",
		summary: "%action.webhook.manage.summary%",
		description:
			'Object argument; operation is "create", "update", "set-enabled", "delete", "test", or "send".',
		keywords: ["webhook", "推送", "飞书", "钉钉", "机器人", "发送"],
		effect: "write",
		approval: {
			defaultPresentation: "webhook.create",
			presentations: approvalPresentations,
			presentationByOperation: Object.fromEntries(
				approvalPresentations.map((presentation) => [presentation.id.slice("webhook.".length), presentation.id]),
			),
		},
		inputSchema: manageSchema,
		examples: manageExamples,
		assertReady: async ({ input }) => {
			if (input.operation === "create") return;
			const endpoints = await ctx.official.webhook.list();
			if (endpoints.some((endpoint) => endpoint.id === input.id)) return;
			throwEntityNotFound({
				operation: input.operation,
				entity: "webhook endpoint",
				idField: "id",
				id: input.id,
				queryAction: "webhook.query",
				queryExample: { operation: "list" },
				resultIdPath: "endpoints[].id",
				availableIds: endpoints.map((endpoint) => endpoint.id),
				extra: "Do not use display name or urlMask as id.",
			});
		},
		handler: async ({ input }) => {
			switch (input.operation) {
				case "create":
					return {
						operation: input.operation,
						endpoint: await ctx.official.webhook.create({
							kind: input.kind,
							name: input.name?.trim() || `${input.kind} bot`,
							webhookUrl: input.webhookUrl,
							signSecret: input.signSecret,
							enabled: input.enabled,
						}),
					};
				case "update":
					return {
						operation: input.operation,
						endpoint: await ctx.official.webhook.update(input.id, input.data),
					};
				case "set-enabled":
					return {
						operation: input.operation,
						endpoint: await ctx.official.webhook.setEnabled(input.id, input.enabled),
					};
				case "delete":
					await ctx.official.webhook.delete(input.id);
					return { operation: input.operation, id: input.id };
				case "test":
					return { operation: input.operation, result: await ctx.official.webhook.test(input.id) };
				case "send":
					return {
						operation: input.operation,
						result: await ctx.official.webhook.send(input.id, {
							text: input.text,
							title: input.title,
							level: input.level,
						}),
					};
			}
		},
	});
}
