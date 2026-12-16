import {
	PluginAppActionError,
	type PluginAppActionExample,
	type PluginContext,
	type PluginJsonSchema,
} from "@astravia-org/plugin-sdk";
import { throwEntityNotFound } from "../action-errors";
import { createAstraviaActionRegistrar } from "../action-usage";

type ThemeQueryInput = { type: "help" } | { type: "get" };

type ThemeManageInput =
	| {
			type: "set";
			mode?: "light" | "dark" | "auto";
			themeId?: string;
			cursorStyle?: "default" | "stoat";
			approvalUi?: string;
	  }
	| { type: "set-language"; language: "zh" | "en"; approvalUi?: string };

const querySchema: PluginJsonSchema = {
	type: "object",
	oneOf: [
		{ properties: { type: { const: "help" } }, required: ["type"], additionalProperties: false },
		{ properties: { type: { const: "get" } }, required: ["type"], additionalProperties: false },
	],
};

const manageSchema: PluginJsonSchema = {
	type: "object",
	oneOf: [
		{
			properties: {
				type: { const: "set" },
				mode: { enum: ["light", "dark", "auto"] },
				themeId: { type: "string", minLength: 1 },
				cursorStyle: { enum: ["default", "stoat"] },
				approvalUi: {
					enum: ["appearance.theme-change", "appearance.picker", "generic"],
				},
			},
			required: ["type"],
			additionalProperties: false,
		},
		{
			properties: {
				type: { const: "set-language" },
				language: { enum: ["zh", "en"] },
				approvalUi: { enum: ["appearance.set-language", "generic"] },
			},
			required: ["type", "language"],
			additionalProperties: false,
		},
	],
};

const queryExamples: PluginAppActionExample<ThemeQueryInput>[] = [
	{ description: "View available themes", input: { type: "help" } },
	{ description: "Get the current appearance", input: { type: "get" } },
];

const manageExamples: PluginAppActionExample<ThemeManageInput>[] = [
	{ description: "Switch to the dark default theme", input: { type: "set", mode: "dark", themeId: "default" } },
	{ description: "Switch the interface language to English", input: { type: "set-language", language: "en" } },
];

export function registerAppearanceActions(ctx: PluginContext): void {
	const register = createAstraviaActionRegistrar(ctx, "appearance");
	register<ThemeQueryInput>({
		id: "appearance.query",
		publicId: "appearance.query",
		title: "%action.appearance.query.title%",
		summary: "%action.appearance.query.summary%",

		description:
			'Object argument: { "type": "help" } or { "type": "get" }. Read-only, no approval prompt. To change the appearance, use appearance.theme.',
		keywords: ["theme", "主题", "外观", "深色", "浅色", "dark", "light", "语言", "language", "cursor", "鼠标"],

		effect: "read",
		inputSchema: querySchema,
		examples: queryExamples,
		handler: async ({ input }) => {
			if (input.type === "help") return ctx.official.appearance.help();
			return ctx.official.appearance.get();
		},
	});

	register<ThemeManageInput>({
		id: "appearance.theme",
		publicId: "appearance.theme",
		title: "%action.appearance.theme.title%",
		summary: "%action.appearance.theme.summary%",

		description:
			'Object argument: { "type": "set", "mode"?: ..., "themeId"?: ..., "cursorStyle"?: ... } or { "type": "set-language", "language": "zh" | "en" }. For read-only queries, use appearance.query (help/get).',

		keywords: [
			"theme",
			"主题",
			"外观",
			"深色",
			"浅色",
			"dark",
			"light",
			"auto",
			"语言",
			"language",
			"cursor",
			"鼠标",
		],
		effect: "write",
		approval: {
			defaultPresentation: "appearance.theme-change",
			presentations: [
				{
					id: "appearance.theme-change",
					title: "Confirm appearance change",
					description: "Use the dedicated appearance change approval UI.",
				},
				{
					id: "appearance.picker",
					title: "Appearance picker",
					description: "Use the interactive appearance picker UI.",
				},
				{
					id: "appearance.set-language",
					title: "Confirm interface language change",
					description: "Confirm the interface language switch.",
				},
			],
			presentationByOperation: {
				set: "appearance.theme-change",
				"set-language": "appearance.set-language",
			},
			alternativePresentationsByOperation: {
				set: ["appearance.picker"],
			},
		},
		inputSchema: manageSchema,
		examples: manageExamples,
		assertReady: async ({ input }) => {
			if (
				input.type === "set" &&
				input.mode === undefined &&
				input.themeId === undefined &&
				input.cursorStyle === undefined &&
				input.approvalUi !== "appearance.picker"
			) {
				throw new PluginAppActionError(
					"APPEARANCE_CHANGE_EMPTY",
					"Appearance change requires mode, themeId, cursorStyle, or the appearance picker.",
				);
			}
			if (input.type !== "set" || input.themeId === undefined) return;
			const ids = ctx.official.appearance.listThemeIds();
			if (ids.includes(input.themeId)) return;
			throwEntityNotFound({
				operation: "set",
				entity: "color theme",
				idField: "themeId",
				id: input.themeId,
				queryAction: "appearance.query",
				queryExample: { type: "help" },
				resultIdPath: "themes[].id",
				availableIds: ids,
				extra: 'You may also call appearance.query with {"type":"get"} for current state.',
			});
		},
		handler: async ({ input }) => {
			if (input.type === "set-language") return ctx.official.appearance.setLanguage(input.language);
			return ctx.official.appearance.set({
				mode: input.mode,
				themeId: input.themeId,
				cursorStyle: input.cursorStyle,
			});
		},
	});
}
