import {
	PluginAppActionError,
	type PluginAppActionExample,
	type PluginContext,
	type PluginJsonSchema,
} from "@astravia-org/plugin-sdk";
import { throwEntityNotFound } from "../action-errors";
import { createAstraviaActionRegistrar } from "../action-usage";

type PluginsQueryInput =
	| { operation: "help" }
	| { operation: "list" }
	| { operation: "get"; id: string };
type PluginsManageInput =
	| { operation: "set-enabled"; id: string; enabled: boolean }
	| { operation: "install-from-url"; url: string; initiator?: "plugin-cli" }
	| {
			operation: "install-from-path";
			path: string;
			initiator?: "plugin-cli";
			grantedPermissions?: string[];
			enable?: boolean;
			source?: "archive" | "npm";
			expectedSha256?: string;
			expectedId?: string;
			expectedVersion?: string;
			npm?: {
				packageName: string;
				requestedSpec: string;
				resolvedVersion: string;
				integrity?: string;
			};
	  }
	| { operation: "uninstall"; id: string }
	| { operation: "reload"; id: string }
	| { operation: "dev-watch"; id: string; projectDir: string }
	| { operation: "dev-watch-stop"; id: string };

const querySchema: PluginJsonSchema = {
	type: "object",
	oneOf: [
		{ properties: { operation: { const: "help" } }, required: ["operation"], additionalProperties: false },
		{ properties: { operation: { const: "list" } }, required: ["operation"], additionalProperties: false },
		{
			properties: {
				operation: { const: "get" },
				id: { type: "string", minLength: 1 },
			},
			required: ["operation", "id"],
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
				id: { type: "string", minLength: 1 },
				enabled: { type: "boolean" },
			},
			required: ["operation", "id", "enabled"],
			additionalProperties: false,
		},
		{
			properties: {
				operation: { const: "install-from-url" },
				url: { type: "string", minLength: 1 },
				initiator: { const: "plugin-cli" },
			},
			required: ["operation", "url"],
			additionalProperties: false,
		},
		{
			properties: {
				operation: { const: "install-from-path" },
				path: { type: "string", minLength: 1 },
				initiator: { const: "plugin-cli" },
				grantedPermissions: { type: "array", items: { type: "string" } },
				enable: { type: "boolean" },
				source: { const: "archive" },
				expectedSha256: { type: "string", minLength: 64, maxLength: 64 },
			},
			required: ["operation", "path"],
			additionalProperties: false,
		},
		{
			properties: {
				operation: { const: "install-from-path" },
				path: { type: "string", minLength: 1 },
				initiator: { const: "plugin-cli" },
				enable: { type: "boolean" },
				source: { const: "npm" },
				expectedSha256: { type: "string", minLength: 64, maxLength: 64 },
				expectedId: { type: "string", minLength: 1 },
				expectedVersion: { type: "string", minLength: 1 },
				npm: {
					type: "object",
					properties: {
						packageName: { type: "string", minLength: 1 },
						requestedSpec: { type: "string", minLength: 1 },
						resolvedVersion: { type: "string", minLength: 1 },
						integrity: { type: "string", minLength: 1 },
					},
					required: ["packageName", "requestedSpec", "resolvedVersion"],
					additionalProperties: false,
				},
			},
			required: ["operation", "path", "source", "expectedSha256", "expectedId", "expectedVersion", "npm"],
			additionalProperties: false,
		},
		{
			properties: {
				operation: { const: "uninstall" },
				id: { type: "string", minLength: 1 },
			},
			required: ["operation", "id"],
			additionalProperties: false,
		},
		{
			properties: {
				operation: { const: "reload" },
				id: { type: "string", minLength: 1 },
			},
			required: ["operation", "id"],
			additionalProperties: false,
		},
		{
			properties: {
				operation: { const: "dev-watch" },
				id: { type: "string", minLength: 1 },
				projectDir: { type: "string", minLength: 1 },
			},
			required: ["operation", "id", "projectDir"],
			additionalProperties: false,
		},
		{
			properties: {
				operation: { const: "dev-watch-stop" },
				id: { type: "string", minLength: 1 },
			},
			required: ["operation", "id"],
			additionalProperties: false,
		},
	],
};

const queryExamples: PluginAppActionExample<PluginsQueryInput>[] = [
	{ description: "List plugins", input: { operation: "list" } },

];
const manageExamples: PluginAppActionExample<PluginsManageInput>[] = [
	{ description: "Disable a plugin", input: { operation: "set-enabled", id: "my-plugin", enabled: false } },
	{ description: "Install from a URL", input: { operation: "install-from-url", url: "https://example.com/plugin.astraviapkg" } },
	{
		description: "Install from a local plugin package",
		input: { operation: "install-from-path", path: "/abs/path/to/my-plugin-0.1.0.astraviapkg" },
	},
];

export function registerPluginsActions(ctx: PluginContext): void {
	const register = createAstraviaActionRegistrar(ctx, "plugins");
	register<PluginsQueryInput>({
		id: "plugins.query",
		publicId: "plugins.query",
		title: "%action.plugins.query.title%",
		summary: "%action.plugins.query.summary%",
		description: 'Object argument; operation is "help", "list", or "get".',

		keywords: ["插件", "plugin", "扩展", "extension"],
		effect: "read",
		inputSchema: querySchema,
		examples: queryExamples,
		handler: async ({ input }) => {
			if (input.operation === "help") {
				return {
					guidance: "Use plugins.manage for writes. System plugins cannot be uninstalled.",
					actions: [
						{ id: "plugins.query", inputSchema: querySchema, examples: queryExamples },
						{ id: "plugins.manage", inputSchema: manageSchema, examples: manageExamples },
					],
				};
			}
			if (input.operation === "list") return { plugins: await ctx.official.plugins.list() };
			return { plugin: await ctx.official.plugins.get(input.id) };
		},
	});
	register<PluginsManageInput>({
		id: "plugins.manage",
		publicId: "plugins.manage",
		title: "%action.plugins.manage.title%",
		summary: "%action.plugins.manage.summary%",
		description:
			'Object argument; operation is "set-enabled", "install-from-url", "install-from-path", "uninstall", "reload", "dev-watch", or "dev-watch-stop".',
		keywords: ["插件", "plugin", "安装", "卸载", "启用"],
		effect: "write",
		approval: {
			defaultPresentation: "plugins.set-enabled",
			presentations: [
				{ id: "plugins.set-enabled", title: "Confirm enabling/disabling a plugin", description: "Show the change to the plugin's enabled state." },
				{ id: "plugins.install-from-url", title: "Confirm plugin install from URL", description: "Show the install URL and allow editing it." },
				{
					id: "plugins.install-from-path",
					title: "Confirm plugin install from a local path",
					description: "Show the zip path; once confirmed, grant the declared permissions in one step and enable the plugin.",
				},
				{ id: "plugins.uninstall", title: "Confirm plugin uninstall", description: "Show the plugin to uninstall." },
				{ id: "plugins.reload", title: "Confirm plugin reload", description: "Show the plugin to reload." },
				{
					id: "plugins.dev-watch",
					title: "Confirm turning on plugin hot reload",
					description: "Show the project directory to watch; once on, the plugin loads from that project directory instead.",
				},
				{ id: "plugins.dev-watch-stop", title: "Confirm turning off plugin hot reload", description: "Show the plugin to stop watching." },
			],
			presentationByOperation: {
				"set-enabled": "plugins.set-enabled",
				"install-from-url": "plugins.install-from-url",
				"install-from-path": "plugins.install-from-path",
				uninstall: "plugins.uninstall",
				reload: "plugins.reload",
				"dev-watch": "plugins.dev-watch",
				"dev-watch-stop": "plugins.dev-watch-stop",
			},
		},
		inputSchema: manageSchema,
		examples: manageExamples,
		assertReady: async ({ input }) => {
			if (input.operation === "install-from-url" || input.operation === "install-from-path") return;
			const plugins = await ctx.official.plugins.list();
			const target = plugins.find((item) => item.id === input.id);
			if (
				target?.required &&
				(input.operation === "uninstall" || (input.operation === "set-enabled" && !input.enabled))
			) {
				throw new PluginAppActionError(
					"PLUGIN_REQUIRED",
					`Required Action plugin cannot be ${input.operation === "uninstall" ? "uninstalled" : "disabled"}.`,
					{ pluginId: input.id },
				);
			}
			if (target) return;
			throwEntityNotFound({
				operation: input.operation,
				entity: "plugin",
				idField: "id",
				id: input.id,
				queryAction: "plugins.query",
				queryExample: { operation: "list" },
				resultIdPath: "plugins[].id",
				availableIds: plugins.map((item) => item.id),
				extra: "Use the plugin id field, not the display name.",
			});
		},
		handler: async ({ input }) => {
			if (input.operation === "set-enabled") {
				return {
					operation: input.operation,
					plugin: await ctx.official.plugins.setEnabled(input.id, input.enabled),
				};
			}
			if (input.operation === "install-from-url") {
				return {
					operation: input.operation,
					plugin: await ctx.official.plugins.installFromUrl(input.url, {
						initiator: input.initiator,
					}),
				};
			}
			if (input.operation === "install-from-path") {
				return {
					operation: input.operation,
					plugin: await ctx.official.plugins.installFromPath(input.path, {
						initiator: input.initiator,
						grantedPermissions: input.grantedPermissions,
						enable: input.enable,
						source: input.source,
						expectedSha256: input.expectedSha256,
						expectedId: input.expectedId,
						expectedVersion: input.expectedVersion,
						npm: input.npm,
					}),
				};
			}
			if (input.operation === "uninstall") {
				await ctx.official.plugins.uninstall(input.id);
				return { operation: input.operation, id: input.id };
			}
			if (input.operation === "dev-watch") {
				return {
					operation: input.operation,
					plugin: await ctx.official.plugins.startDevWatch(input.id, input.projectDir),
				};
			}
			if (input.operation === "dev-watch-stop") {
				await ctx.official.plugins.stopDevWatch(input.id);
				return { operation: input.operation, id: input.id };
			}
			return {
				operation: input.operation,
				plugin: await ctx.official.plugins.reload(input.id),
			};
		},
	});
}
