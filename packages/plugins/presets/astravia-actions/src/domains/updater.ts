import type { PluginAppActionExample, PluginContext, PluginJsonSchema } from "@astravia-org/plugin-sdk";
import { createAstraviaActionRegistrar } from "../action-usage";

type UpdaterQueryInput =
	| { operation: "help" }
	| { operation: "state" }
	| { operation: "version" };
type UpdaterManageInput = {
	operation: "check" | "download" | "install" | "dismiss" | "cancel";
};

const querySchema: PluginJsonSchema = {
	type: "object",
	properties: { operation: { enum: ["help", "state", "version"] } },
	required: ["operation"],
	additionalProperties: false,
};
const manageSchema: PluginJsonSchema = {
	type: "object",
	properties: { operation: { enum: ["check", "download", "install", "dismiss", "cancel"] } },
	required: ["operation"],
	additionalProperties: false,
};

const queryExamples: PluginAppActionExample<UpdaterQueryInput>[] = [
	{ description: "View the update status", input: { operation: "state" } },
	{ description: "Current version", input: { operation: "version" } },
];
const manageExamples: PluginAppActionExample<UpdaterManageInput>[] = [
	{ description: "Check for updates", input: { operation: "check" } },
	{ description: "Install and restart", input: { operation: "install" } },
];

export function registerUpdaterActions(ctx: PluginContext): void {
	const register = createAstraviaActionRegistrar(ctx, "updater");
	register<UpdaterQueryInput>({
		id: "updater.query",
		publicId: "updater.query",
		title: "%action.updater.query.title%",
		summary: "%action.updater.query.summary%",
		description: 'Object argument; operation is "help", "state", or "version".',
		keywords: ["更新", "update", "版本", "version", "升级"],
		effect: "read",
		inputSchema: querySchema,
		examples: queryExamples,
		handler: async ({ input }) => {
			if (input.operation === "help") {
				return {
					guidance: "install restarts the app; run check/download until the state is ready, then install.",
					actions: [
						{ id: "updater.query", inputSchema: querySchema, examples: queryExamples },
						{ id: "updater.manage", inputSchema: manageSchema, examples: manageExamples },
					],
				};
			}
			if (input.operation === "version") {
				return { version: await ctx.official.updater.getCurrentVersion() };
			}
			return ctx.official.updater.getState();
		},
	});
	register<UpdaterManageInput>({
		id: "updater.manage",
		publicId: "updater.manage",
		title: "%action.updater.manage.title%",
		summary: "%action.updater.manage.summary%",
		description:
			'Object argument; operation is "check", "download", "install", "dismiss", or "cancel". install restarts the app.',
		keywords: ["更新", "安装更新", "检查更新", "upgrade"],
		effect: "write",
		approval: {
			defaultPresentation: "updater.check",
			presentations: [
				{ id: "updater.check", title: "Confirm update check", description: "Confirm checking for app updates." },
				{ id: "updater.download", title: "Confirm update download", description: "Confirm downloading the update package." },
				{ id: "updater.install", title: "Confirm update install", description: "Confirm installing the update, which may restart the app." },
				{ id: "updater.dismiss", title: "Confirm dismissing the update prompt", description: "Confirm dismissing the current update prompt." },
				{ id: "updater.cancel", title: "Confirm canceling the update download", description: "Confirm canceling the download in progress." },
			],
			presentationByOperation: {
				check: "updater.check",
				download: "updater.download",
				install: "updater.install",
				dismiss: "updater.dismiss",
				cancel: "updater.cancel",
			},
		},
		inputSchema: manageSchema,
		examples: manageExamples,
		handler: async ({ input }) => {
			switch (input.operation) {
				case "check":
					return { operation: input.operation, state: await ctx.official.updater.check() };
				case "download":
					return { operation: input.operation, state: await ctx.official.updater.download() };
				case "install":
					await ctx.official.updater.install();
					return { operation: input.operation, state: await ctx.official.updater.getState() };
				case "dismiss":
					await ctx.official.updater.dismiss();
					return { operation: input.operation, state: await ctx.official.updater.getState() };
				case "cancel":
					await ctx.official.updater.cancel();
					return { operation: input.operation, state: await ctx.official.updater.getState() };
			}
		},
	});
}
