import { type Static, Type } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";

/**
 * Colors a plugin theme may set. Names match the host's design tokens; a token
 * left out keeps the value of the host's default theme.
 */
export const PLUGIN_THEME_COLOR_TOKENS = [
	"background",
	"foreground",
	"card",
	"cardForeground",
	"popover",
	"popoverForeground",
	"primary",
	"primaryForeground",
	"secondary",
	"secondaryForeground",
	"muted",
	"mutedForeground",
	"accent",
	"accentForeground",
	"destructive",
	"destructiveForeground",
	"border",
	"input",
	"inputBarBg",
	"panel",
	"ring",
	"chart1",
	"chart2",
	"chart3",
	"chart4",
	"chart5",
] as const;

export const PLUGIN_THEME_SHADOW_TOKENS = [
	"shadow2xs",
	"shadowXs",
	"shadowSm",
	"shadow",
	"shadowMd",
	"shadowLg",
	"shadowXl",
	"shadow2xl",
] as const;

export type PluginThemeColorToken = (typeof PLUGIN_THEME_COLOR_TOKENS)[number];
export type PluginThemeShadowToken = (typeof PLUGIN_THEME_SHADOW_TOKENS)[number];

/** Hex or rgb()/rgba() only: the terminal and charts parse token values themselves and know no other notation. */
const ThemeColorSchema = Type.String({
	maxLength: 64,
	pattern:
		"^(?:#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|rgba?\\(\\s*\\d{1,3}\\s*,\\s*\\d{1,3}\\s*,\\s*\\d{1,3}\\s*(?:,\\s*(?:0|1|0?\\.\\d+)\\s*)?\\))$",
});

/**
 * Color functions are the only calls allowed, so a shadow cannot load a URL or read host variables.
 * One character class behind one lookahead keeps matching linear on untrusted input.
 */
const ThemeShadowSchema = Type.String({
	maxLength: 256,
	pattern: "^(?!.*(?<!rgba?|hsla?)\\()[a-zA-Z0-9#.,%()/\\s-]+$",
});

const ThemeRadiusSchema = Type.String({ maxLength: 16, pattern: "^(?:0|\\d*\\.?\\d+(?:px|rem))$" });

export type PluginThemeTokens = Partial<Record<PluginThemeColorToken | PluginThemeShadowToken | "radius", string>>;

const PluginThemeTokensSchema = Type.Unsafe<PluginThemeTokens>(
	Type.Object(
		{
			...Object.fromEntries(PLUGIN_THEME_COLOR_TOKENS.map((token) => [token, Type.Optional(ThemeColorSchema)])),
			...Object.fromEntries(PLUGIN_THEME_SHADOW_TOKENS.map((token) => [token, Type.Optional(ThemeShadowSchema)])),
			radius: Type.Optional(ThemeRadiusSchema),
		},
		{ additionalProperties: false },
	),
);

export const PluginThemeFileSchema = Type.Object(
	{
		$schema: Type.Optional(Type.String()),
		light: Type.Optional(PluginThemeTokensSchema),
		dark: Type.Optional(PluginThemeTokensSchema),
	},
	{ additionalProperties: false, description: "Astravia plugin color theme file." },
);

export type PluginThemeFile = Omit<Static<typeof PluginThemeFileSchema>, "$schema">;

/** Parse a theme file. Misspelled tokens and unsupported values are errors, not silent no-ops. */
export function parsePluginThemeFile(raw: unknown, name: string): PluginThemeFile {
	if (!Value.Check(PluginThemeFileSchema, raw)) {
		const error = Value.Errors(PluginThemeFileSchema, raw).First();
		throw new Error(`Invalid plugin theme ${name}${error ? ` at ${error.path || "/"}: ${error.message}` : ""}`);
	}
	if (!raw.light && !raw.dark) throw new Error(`Invalid plugin theme ${name}: declare light, dark, or both`);
	return {
		...(raw.light ? { light: raw.light } : {}),
		...(raw.dark ? { dark: raw.dark } : {}),
	};
}
