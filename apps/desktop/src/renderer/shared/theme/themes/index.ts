import type { ThemeDef, TokenSet } from "../tokens";
import { beeTheme } from "./bee";
import { defaultTheme } from "./default";
import { forestTheme } from "./forest";
import { mintTheme } from "./mint";
import { monoTheme } from "./mono";
import { parchmentTheme } from "./parchment";
import { findPluginTheme, listPluginThemes } from "./plugin-themes";
import { sandTheme } from "./sand";

/** 内置主题。要连同插件携带的主题一起列出时用 `listThemes()`。 */
export const THEMES: ThemeDef[] = [
	monoTheme,
	sandTheme,
	beeTheme,
	forestTheme,
	mintTheme,
	parchmentTheme,
	defaultTheme,
];

export const THEME_MAP: Record<string, ThemeDef> = Object.fromEntries(THEMES.map((t) => [t.id, t]));

export const DEFAULT_THEME_ID = "mono";

/** 已重命名/下线的主题 id，启动时映射到新 id 并写回 localStorage。 */
const THEME_ID_ALIASES: Record<string, string> = {
	// 「测试」主题曾升为 sand（原「默认」）
	test: "sand",
	// 早期版本的主题 id 曾带前缀，这里做一次映射迁移
	"qoder-forest": "forest",
	"qoder-bee": "bee",
	"qoder-mint": "mint",
	"qoder-parchment": "parchment",
};

const BUILTIN_LABEL_KEYS = {
	mono: "settings:colorThemes.mono",
	default: "settings:colorThemes.default",
	sand: "settings:colorThemes.sand",
} as const;

type BuiltinThemeId = keyof typeof BUILTIN_LABEL_KEYS;

function isBuiltinThemeId(id: string): id is BuiltinThemeId {
	return Object.hasOwn(BUILTIN_LABEL_KEYS, id);
}

export function listThemes(): ThemeDef[] {
	return [...THEMES, ...listPluginThemes()];
}

/** 内置主题名走宿主文案，插件主题名在注册时已按插件自己的 catalog 解析好。 */
export function themeLabel(theme: ThemeDef, t: (key: (typeof BUILTIN_LABEL_KEYS)[BuiltinThemeId]) => string): string {
	return isBuiltinThemeId(theme.id) ? t(BUILTIN_LABEL_KEYS[theme.id]) : theme.label;
}

/** 主题卡片用哪一套颜色画预览：默认深色，只有浅色的主题画浅色。 */
export function previewPalette(theme: ThemeDef): TokenSet {
	return theme.onlyMode === "light" ? theme.light : theme.dark;
}

export function findTheme(id: string): ThemeDef | undefined {
	return THEME_MAP[THEME_ID_ALIASES[id] ?? id] ?? findPluginTheme(id);
}

/** 解析存储/入参中的主题 id：别名迁移 + 当前不可用的 id 回落默认。 */
export function resolveThemeId(id: string): string {
	return findTheme(id)?.id ?? DEFAULT_THEME_ID;
}

export function getTheme(id: string): ThemeDef {
	return findTheme(id) ?? monoTheme;
}
