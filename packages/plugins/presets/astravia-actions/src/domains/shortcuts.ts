import type { PluginAppActionExample, PluginContext, PluginJsonSchema } from "@astravia-org/plugin-sdk";
import { throwEntityNotFound } from "../action-errors";
import { createAstraviaActionRegistrar } from "../action-usage";

type ShortcutsQueryInput = { operation: "help" } | { operation: "get" };
type ShortcutsManageInput =
	| { operation: "set-binding"; id: string; shortcut: string }
	| { operation: "reset-binding"; id: string }
	| { operation: "reset-all-bindings" }
	| { operation: "set-quick-panel-trigger"; trigger: "none" | "mod" | "alt" | "shift" }
	| { operation: "set-quick-panel-behavior"; behavior: "foreground" | "background" };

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
			properties: {
				operation: { const: "set-binding" },
				id: { type: "string", minLength: 1 },
				shortcut: { type: "string", minLength: 1 },
			},
			required: ["operation", "id", "shortcut"],
			additionalProperties: false,
		},
		{
			properties: {
				operation: { const: "reset-binding" },
				id: { type: "string", minLength: 1 },
			},
			required: ["operation", "id"],
			additionalProperties: false,
		},
		{
			properties: { operation: { const: "reset-all-bindings" } },
			required: ["operation"],
			additionalProperties: false,
		},
		{
			properties: {
				operation: { const: "set-quick-panel-trigger" },
				trigger: { enum: ["none", "mod", "alt", "shift"] },
			},
			required: ["operation", "trigger"],
			additionalProperties: false,
		},
		{
			properties: {
				operation: { const: "set-quick-panel-behavior" },
				behavior: { enum: ["foreground", "background"] },
			},
			required: ["operation", "behavior"],
			additionalProperties: false,
		},
	],
};

const queryExamples: PluginAppActionExample<ShortcutsQueryInput>[] = [
	{ description: "View the shortcuts domain guide and available ids", input: { operation: "help" } },
	{ description: "Read global bindings and quick panel settings", input: { operation: "get" } },

];
const manageExamples: PluginAppActionExample<ShortcutsManageInput>[] = [
	{
		description: "Change New Session to mod+shift+n",
		input: { operation: "set-binding", id: "new-session", shortcut: "mod+shift+n" },
	},
	{ description: "Restore the default key for Open Project", input: { operation: "reset-binding", id: "open-project" } },
	{ description: "Restore all global bindings to defaults", input: { operation: "reset-all-bindings" } },
	{ description: "Open the quick panel by double-tapping mod", input: { operation: "set-quick-panel-trigger", trigger: "mod" } },
	{ description: "Send from the quick panel and keep running in the background", input: { operation: "set-quick-panel-behavior", behavior: "background" } },

];

export function registerShortcutsActions(ctx: PluginContext): void {
	const register = createAstraviaActionRegistrar(ctx, "shortcuts");
	register<ShortcutsQueryInput>({
		id: "shortcuts.query",
		publicId: "shortcuts.query",
		title: "%action.shortcuts.query.title%",
		summary: "%action.shortcuts.query.summary%",

		description:
			'Object argument; operation is "help" or "get". Matches the whole Settings → Shortcuts page: global app shortcuts and quick panel trigger / post-send behavior.',

		keywords: [
			"快捷键",
			"shortcut",
			"hotkey",
			"键盘",
			"绑定",
			"keybinding",
			"new-session",
			"open-project",
			"open-settings",
			"全局快捷键",
			"快捷面板",
			"quick panel",
			"双击",
		],
		effect: "read",
		inputSchema: querySchema,
		examples: queryExamples,
		handler: async ({ input }) => {
			if (input.operation === "help") {
				return {
					guidance:
						"shortcuts covers the whole Settings → Shortcuts page. bindings: global app shortcuts such as new-session / open-project / open-settings; quickPanel: double-tap trigger and post-send behavior.",

					availableActions: ctx.official.shortcuts.listAvailableActions(),
					quickPanelOptions: {
						trigger: ["none", "mod", "alt", "shift"],
						postSendBehavior: ["foreground", "background"],
					},
					actions: [
						{ id: "shortcuts.query", inputSchema: querySchema, examples: queryExamples },
						{ id: "shortcuts.manage", inputSchema: manageSchema, examples: manageExamples },
					],
				};
			}
			return ctx.official.shortcuts.get();
		},
	});
	register<ShortcutsManageInput>({
		id: "shortcuts.manage",
		publicId: "shortcuts.manage",
		title: "%action.shortcuts.manage.title%",
		summary: "%action.shortcuts.manage.summary%",

		description:
			'Object argument; operation is "set-binding" | "reset-binding" | "reset-all-bindings" | "set-quick-panel-trigger" | "set-quick-panel-behavior".',
		keywords: ["快捷键", "shortcut", "重置快捷键", "keybinding", "快捷面板", "quick panel", "双击"],

		effect: "write",
		approval: {
			defaultPresentation: "shortcuts.set-binding",
			presentations: [
				{ id: "shortcuts.set-binding", title: "Confirm shortcut binding change", description: "Show the target action and key combination and allow editing them." },
				{ id: "shortcuts.reset-binding", title: "Confirm restoring one shortcut", description: "Confirm restoring a single action to its default key." },
				{
					id: "shortcuts.reset-all-bindings",
					title: "Confirm restoring all global shortcuts",
					description: "Confirm restoring all global app shortcuts to their defaults.",
				},
				{
					id: "shortcuts.set-quick-panel-trigger",
					title: "Confirm changing quick panel trigger",
					description: "Confirm the double-tap trigger that opens the quick panel.",
				},
				{
					id: "shortcuts.set-quick-panel-behavior",
					title: "Confirm changing quick panel post-send behavior",
					description: "Confirm whether quick panel sends run in the foreground or background.",
				},
			],
			presentationByOperation: {
				"set-binding": "shortcuts.set-binding",
				"reset-binding": "shortcuts.reset-binding",
				"reset-all-bindings": "shortcuts.reset-all-bindings",
				"set-quick-panel-trigger": "shortcuts.set-quick-panel-trigger",
				"set-quick-panel-behavior": "shortcuts.set-quick-panel-behavior",
			},
		},
		inputSchema: manageSchema,
		examples: manageExamples,
		assertReady: async ({ input }) => {
			if (input.operation !== "set-binding" && input.operation !== "reset-binding") return;
			const available = ctx.official.shortcuts.listAvailableActions();
			if (available.some((action) => action.id === input.id)) return;
			throwEntityNotFound({
				operation: input.operation,
				entity: "shortcut action",
				idField: "id",
				id: input.id,
				queryAction: "shortcuts.query",
				queryExample: { operation: "help" },
				resultIdPath: "availableActions[].id",
				availableIds: available.map((action) => action.id),
			});
		},
		handler: async ({ input }) => {
			if (input.operation === "set-binding") {
				const result = await ctx.official.shortcuts.setBinding(input.id, input.shortcut);
				return { operation: input.operation, id: input.id, shortcut: input.shortcut, ...result };
			}
			if (input.operation === "reset-binding") {
				const result = await ctx.official.shortcuts.resetBinding(input.id);
				return { operation: input.operation, id: input.id, ...result };
			}
			if (input.operation === "reset-all-bindings") {
				return { operation: input.operation, ...(await ctx.official.shortcuts.resetAllBindings()) };
			}
			if (input.operation === "set-quick-panel-trigger") {
				return {
					operation: input.operation,
					quickPanel: await ctx.official.shortcuts.setQuickPanelTrigger(input.trigger),
				};
			}
			return {
				operation: input.operation,
				quickPanel: await ctx.official.shortcuts.setQuickPanelBehavior(input.behavior),
			};
		},
	});
}
