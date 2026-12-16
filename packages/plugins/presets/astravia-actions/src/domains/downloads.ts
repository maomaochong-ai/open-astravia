import type { PluginAppActionExample, PluginContext, PluginJsonSchema } from "@astravia-org/plugin-sdk";
import { throwEntityNotFound } from "../action-errors";
import { createAstraviaActionRegistrar } from "../action-usage";

type DownloadsQueryInput = { operation: "help" } | { operation: "list" };
type DownloadsManageInput = { operation: "cancel"; id: string };

const querySchema: PluginJsonSchema = {
	type: "object",
	oneOf: [
		{ properties: { operation: { const: "help" } }, required: ["operation"], additionalProperties: false },
		{ properties: { operation: { const: "list" } }, required: ["operation"], additionalProperties: false },
	],
};
const manageSchema: PluginJsonSchema = {
	type: "object",
	properties: { operation: { const: "cancel" }, id: { type: "string", minLength: 1 } },
	required: ["operation", "id"],
	additionalProperties: false,
};

const queryExamples: PluginAppActionExample<DownloadsQueryInput>[] = [
	{ description: "List downloads", input: { operation: "list" } },
];
const manageExamples: PluginAppActionExample<DownloadsManageInput>[] = [
	{ description: "Cancel a download", input: { operation: "cancel", id: "..." } },
];

export function registerDownloadsActions(ctx: PluginContext): void {
	const register = createAstraviaActionRegistrar(ctx, "downloads");
	register<DownloadsQueryInput>({
		id: "downloads.query",
		publicId: "downloads.query",
		title: "%action.downloads.query.title%",
		summary: "%action.downloads.query.summary%",
		description: 'Object argument; operation is "help" or "list".',
		keywords: ["下载", "download", "下载中心"],
		effect: "read",
		inputSchema: querySchema,
		examples: queryExamples,
		handler: async ({ input }) => {
			if (input.operation === "help") {
				return {
					guidance: "Download center list and cancel; page directory: navigation.query help; open the page: navigation.open target=downloads.",
					actions: [
						{ id: "downloads.query", inputSchema: querySchema, examples: queryExamples },
						{ id: "downloads.manage", inputSchema: manageSchema, examples: manageExamples },
					],
				};
			}
			return { items: await ctx.official.downloads.list() };
		},
	});
	register<DownloadsManageInput>({
		id: "downloads.manage",
		publicId: "downloads.manage",
		title: "%action.downloads.manage.title%",
		summary: "%action.downloads.manage.summary%",
		description: 'Object argument; operation is "cancel". id must come from downloads.query list.',
		keywords: ["下载", "取消下载", "cancel"],
		effect: "write",
		approval: {
			defaultPresentation: "downloads.cancel",
			presentations: [
				{ id: "downloads.cancel", title: "Confirm download cancellation", description: "Show the download task to cancel." },
			],
			presentationByOperation: { cancel: "downloads.cancel" },
		},
		inputSchema: manageSchema,
		examples: manageExamples,
		assertReady: async ({ input }) => {
			const items = await ctx.official.downloads.list();
			if (items.some((item) => item.id === input.id)) return;
			throwEntityNotFound({
				operation: input.operation,
				entity: "download task",
				idField: "id",
				id: input.id,
				queryAction: "downloads.query",
				queryExample: { operation: "list" },
				resultIdPath: "items[].id",
				availableIds: items.map((item) => item.id),
				extra: "Use the download task id, not the filename.",
			});
		},
		handler: async ({ input }) => {
			await ctx.official.downloads.cancel(input.id);
			return { operation: input.operation, id: input.id };
		},
	});
}
