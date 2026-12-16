import type {
	PluginAppActionExample,
	PluginContext,
	PluginJsonSchema,
	PluginOfficialMcpUpsertData,
} from "@astravia-org/plugin-sdk";
import { throwEntityNotFound } from "../action-errors";
import { createAstraviaActionRegistrar } from "../action-usage";

type McpQueryInput =
	| { operation: "help" }
	| { operation: "list" }
	| { operation: "get"; name: string };
type McpManageInput =
	| { operation: "upsert"; name: string; data: PluginOfficialMcpUpsertData }
	| { operation: "set-enabled"; name: string; enabled: boolean }
	| { operation: "remove"; name: string };

const querySchema: PluginJsonSchema = {
	type: "object",
	oneOf: [
		{ properties: { operation: { const: "help" } }, required: ["operation"], additionalProperties: false },
		{ properties: { operation: { const: "list" } }, required: ["operation"], additionalProperties: false },
		{
			properties: {
				operation: { const: "get" },
				name: { type: "string", minLength: 1 },
			},
			required: ["operation", "name"],
			additionalProperties: false,
		},
	],
};

const manageSchema: PluginJsonSchema = {
	type: "object",
	oneOf: [
		{
			properties: {
				operation: { const: "upsert" },
				name: { type: "string", minLength: 1 },
				/**
				 * 装到哪一层：缺省 global。project 必须带本机项目根的绝对路径 cwd，
				 * 远程项目会被拒。项目层会进仓库，密钥只允许写成 ${VAR} 引用。
				 */
				scope: { enum: ["global", "project"] },
				cwd: { type: "string", minLength: 1 },
				data: {
					oneOf: [
						{
							type: "object",
							properties: {
								type: { const: "stdio" },
								command: { type: "string", minLength: 1 },
								args: { type: "array", items: { type: "string" } },
								env: { type: "object", additionalProperties: { type: "string" } },
								cwd: { type: "string", minLength: 1 },
								disabled: { type: "boolean" },
								autoApprove: { type: "array", items: { type: "string" } },
								startupTimeout: { type: "integer", minimum: 1 },
								debug: { type: "boolean" },
							},
							minProperties: 1,
							additionalProperties: false,
						},
						{
							type: "object",
							properties: {
								type: { enum: ["http", "sse"] },
								url: { type: "string", minLength: 1 },
								headers: { type: "object", additionalProperties: { type: "string" } },
								disabled: { type: "boolean" },
								autoApprove: { type: "array", items: { type: "string" } },
								startupTimeout: { type: "integer", minimum: 1 },
								debug: { type: "boolean" },
							},
							required: ["type"],
							additionalProperties: false,
						},
					],
				},
			},
			required: ["operation", "name", "data"],
			additionalProperties: false,
		},
		{
			properties: {
				operation: { const: "set-enabled" },
				name: { type: "string", minLength: 1 },
				enabled: { type: "boolean" },
				scope: { enum: ["global", "project"] },
				cwd: { type: "string", minLength: 1 },
			},
			required: ["operation", "name", "enabled"],
			additionalProperties: false,
		},
		{
			properties: {
				operation: { const: "remove" },
				name: { type: "string", minLength: 1 },
				scope: { enum: ["global", "project"] },
				cwd: { type: "string", minLength: 1 },
			},
			required: ["operation", "name"],
			additionalProperties: false,
		},
	],
};

const queryExamples: PluginAppActionExample<McpQueryInput>[] = [
	{ description: "List MCP servers", input: { operation: "list" } },
	{ description: "View a specific server", input: { operation: "get", name: "filesystem" } },

];
const manageExamples: PluginAppActionExample<McpManageInput>[] = [
	{
		description: "Add a stdio MCP server",
		input: {
			operation: "upsert",
			name: "filesystem",
			data: { command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"] },
		},
	},
	{
		description: "Add a stdio MCP server",
		input: {
			operation: "upsert",
			name: "filesystem",
			data: { command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"] },
		},
	},
	{ description: "Disable an MCP server", input: { operation: "set-enabled", name: "filesystem", enabled: false } },

];

export function registerMcpActions(ctx: PluginContext): void {
	const register = createAstraviaActionRegistrar(ctx, "mcp");
	register<McpQueryInput>({
		id: "mcp.query",
		publicId: "mcp.query",
		title: "%action.mcp.query.title%",
		summary: "%action.mcp.query.summary%",
		description: 'Object argument; operation is "help", "list", or "get". Secret fields in headers/env are redacted.',

		keywords: ["mcp", "MCP", "服务器", "tools", "stdio", "http"],
		effect: "read",
		inputSchema: querySchema,
		examples: queryExamples,
		handler: async ({ input }) => {
			if (input.operation === "help") {
				return {
					guidance:
						"Use mcp.manage for writes. Sessions reload MCP as needed on the next prompt. For upsert, omit secrets in env/headers; the approval dialog lets the user enter them by hand.",

					actions: [
						{ id: "mcp.query", inputSchema: querySchema, examples: queryExamples },
						{ id: "mcp.manage", inputSchema: manageSchema, examples: manageExamples },
					],
				};
			}
			if (input.operation === "list") return { servers: await ctx.official.mcp.list() };
			return ctx.official.mcp.get(input.name);
		},
	});
	register<McpManageInput>({
		id: "mcp.manage",
		publicId: "mcp.manage",
		title: "%action.mcp.manage.title%",
		summary: "%action.mcp.manage.summary%",
		description:
			'Object argument; operation is "upsert", "set-enabled", or "remove". stdio needs command; remote needs type:"http" (Streamable HTTP, preferred) or type:"sse" (legacy HTTP+SSE, only for servers that offer just an SSE endpoint) plus url. Never put env/headers secrets in the arguments; the user can enter them in the approval dialog.',

		keywords: ["mcp", "MCP", "添加", "删除", "启用", "禁用", "command", "密钥", "env"],
		effect: "write",
		approval: {
			defaultPresentation: "mcp.upsert",
			presentations: [
				{ id: "mcp.upsert", title: "Confirm creating or updating an MCP server", description: "Show the MCP server configuration and let the user edit it before confirming." },
				{ id: "mcp.set-enabled", title: "Confirm enabling/disabling an MCP server", description: "Show the change to the MCP server's enabled state." },
				{ id: "mcp.remove", title: "Confirm MCP server deletion", description: "Show the MCP server to delete." },
			],
			presentationByOperation: {
				upsert: "mcp.upsert",
				"set-enabled": "mcp.set-enabled",
				remove: "mcp.remove",
			},
		},
		inputSchema: manageSchema,
		examples: manageExamples,
		assertReady: async ({ input }) => {
			if (input.operation === "upsert") return;
			const names = await ctx.official.mcp.listNames();
			if (names.includes(input.name)) return;
			throwEntityNotFound({
				operation: input.operation,
				entity: "MCP server",
				idField: "name",
				id: input.name,
				queryAction: "mcp.query",
				queryExample: { operation: "list" },
				resultIdPath: "servers[].name",
				availableIds: names,
			});
		},
		handler: async ({ input }) => {
			if (input.operation === "remove") {
				await ctx.official.mcp.remove(input.name);
				return { operation: input.operation, name: input.name };
			}
			if (input.operation === "set-enabled") {
				await ctx.official.mcp.setEnabled(input.name, input.enabled);
				return { operation: input.operation, name: input.name, enabled: input.enabled };
			}
			const server = await ctx.official.mcp.upsert(input.name, input.data);
			return { operation: input.operation, name: input.name, server };
		},
	});
}
