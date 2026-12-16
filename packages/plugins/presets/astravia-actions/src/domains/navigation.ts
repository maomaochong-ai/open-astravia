import type { PluginAppActionExample, PluginContext, PluginJsonSchema } from "@astravia-org/plugin-sdk";
import { throwInvalidInput } from "../action-errors";
import { createAstraviaActionRegistrar } from "../action-usage";

type NavigationQueryInput = { type: "help" };
type NavigationOpenInput = {
	type: "open";
	target: string;
	tab?: string;
	section?: string;
	/** 仅带参数的目标（如 new-session）需要：项目绝对路径。 */
	cwd?: string;
	approvalUi?: string;
};

const querySchema: PluginJsonSchema = {
	type: "object",
	oneOf: [{ properties: { type: { const: "help" } }, required: ["type"], additionalProperties: false }],
};

const openSchema: PluginJsonSchema = {
	type: "object",
	properties: {
		type: { const: "open" },
		target: { type: "string", minLength: 1 },
		tab: { type: "string", minLength: 1 },
		section: { type: "string", minLength: 1 },
		cwd: { type: "string", minLength: 1 },
		approvalUi: { enum: ["navigation.open", "generic"] },
	},
	required: ["type", "target"],
	additionalProperties: false,
};

const queryExamples: PluginAppActionExample<NavigationQueryInput>[] = [
	{ description: "View the directory of navigable pages", input: { type: "help" } },
];

const openExamples: PluginAppActionExample<NavigationOpenInput>[] = [
	{ description: "Open the Abilities page", input: { type: "open", target: "skills" } },
	{ description: "Open model settings", input: { type: "open", target: "models" } },
	{ description: "Open connectors", input: { type: "open", target: "connectors" } },
];

export function registerNavigationActions(ctx: PluginContext): void {
	const register = createAstraviaActionRegistrar(ctx, "navigation");
	register<NavigationQueryInput>({
		id: "navigation.query",
		publicId: "navigation.query",
		title: "%action.navigation.query.title%",
		summary: "%action.navigation.query.summary%",
		description:
			'Object argument: { "type": "help" }. Read-only, no approval prompt. To open a page, use navigation.open.',
		keywords: ["open", "打开", "跳转", "导航", "页面", "settings", "设置", "目录", "help"],
		effect: "read",
		inputSchema: querySchema,
		examples: queryExamples,
		handler: async () => ctx.official.navigation.help(),
	});

	register<NavigationOpenInput>({
		id: "navigation.open",
		publicId: "navigation.open",
		title: "%action.navigation.open.title%",
		summary: "%action.navigation.open.summary%",
		description:
			'Object argument: { "type": "open", "target": string, "tab"?: string, "section"?: string, "cwd"?: string }. cwd is only needed for targets that take a parameter (such as new-session). To query the directory, use navigation.query help.',
		keywords: [
			"open",
			"打开",
			"跳转",
			"导航",
			"页面",
			"settings",
			"设置",
			"技能广场",
			"下载中心",
			"自动化",
			"批量任务",
		],
		effect: "write",
		approval: {
			defaultPresentation: "navigation.open",
			presentations: [
				{
					id: "navigation.open",
					title: "Confirm page navigation",
					description: "Use the dedicated page navigation approval UI.",
				},
			],
			presentationByOperation: {
				open: "navigation.open",
			},
		},
		inputSchema: openSchema,
		examples: openExamples,
		assertReady: async ({ input }) => {
			try {
				ctx.official.navigation.resolveOpen({
					target: input.target,
					tab: input.tab,
					section: input.section,
					cwd: input.cwd,
				});
			} catch (error) {
				throwInvalidInput(error instanceof Error ? error.message : String(error), {
					operation: "open",
					target: input.target,
					tab: input.tab,
					section: input.section,
					cwd: input.cwd,
				});
			}
		},
		handler: async ({ input }) => {
			return ctx.official.navigation.open({
				target: input.target,
				tab: input.tab,
				section: input.section,
				cwd: input.cwd,
			});
		},
	});
}
