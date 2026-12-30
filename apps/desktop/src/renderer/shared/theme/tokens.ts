import type { ThemeColorTokens } from "@astravia-org/theme-sdk/appearance";
import type { PluginAppIconId } from "@/shared/app-icon";
import type { PluginDecorId } from "./plugin-decor";
import type { UserBubbleColorChoice } from "./user-bubble-appearance";

// 主题 token 定义。键名对应 styles.css 中 [data-mode] 块下的 CSS 变量名。
// 任意新增主题必须实现 TokenSet 完整字段，TS 会强制校验。
// 字体不是主题 token：默认栈只写在 styles.css，用户选择由 shared/theme/ui-font.ts
// 写到同一个元素的内联样式上。若这里也写 --font-sans，主题应用就会盖掉用户选的字体。

export interface TokenSet extends ThemeColorTokens {
	// 圆角
	radius: string;

	// 阴影
	shadow2xs: string;
	shadowXs: string;
	shadowSm: string;
	shadow: string;
	shadowMd: string;
	shadowLg: string;
	shadowXl: string;
	shadow2xl: string;
}

/** 主题搭配的外观；没写的项不受主题影响。 */
export interface ThemePairing {
	/** 新会话页的纹理。 */
	readonly newSession?: PluginDecorId;
	/** 对话页的聊天背景。 */
	readonly chat?: PluginDecorId;
	readonly ornament?: PluginDecorId;
	/** 用户气泡的颜色。 */
	readonly bubble?: UserBubbleColorChoice;
	readonly appIcon?: PluginAppIconId;
}

export interface ThemeDef {
	id: string;
	label: string;
	light: TokenSet;
	dark: TokenSet;
	/** 只为一种明暗设计的主题：另一种明暗沿用默认主题的颜色，选中它时会切到这一种。 */
	onlyMode?: "light" | "dark";
	/** 携带这个主题的插件名；内置主题没有。 */
	pluginName?: string;
	/** 选中主题时一起换上的外观，见 theme-pairing.ts。 */
	pairing?: ThemePairing;
}

// TokenSet 字段名 → CSS 变量名 的映射。
// 注入时按这张表把 TokenSet 写到 documentElement.style。
export const TOKEN_CSS_VAR: Record<keyof TokenSet, string> = {
	background: "--background",
	foreground: "--foreground",
	card: "--card",
	cardForeground: "--card-foreground",
	popover: "--popover",
	popoverForeground: "--popover-foreground",
	primary: "--primary",
	primaryForeground: "--primary-foreground",
	secondary: "--secondary",
	secondaryForeground: "--secondary-foreground",
	muted: "--muted",
	mutedForeground: "--muted-foreground",
	accent: "--accent",
	accentForeground: "--accent-foreground",
	destructive: "--destructive",
	destructiveForeground: "--destructive-foreground",
	border: "--border",
	input: "--input",
	inputBarBg: "--input-bar-bg",
	panel: "--panel",
	ring: "--ring",
	chart1: "--chart-1",
	chart2: "--chart-2",
	chart3: "--chart-3",
	chart4: "--chart-4",
	chart5: "--chart-5",
	radius: "--radius",
	shadow2xs: "--shadow-2xs",
	shadowXs: "--shadow-xs",
	shadowSm: "--shadow-sm",
	shadow: "--shadow",
	shadowMd: "--shadow-md",
	shadowLg: "--shadow-lg",
	shadowXl: "--shadow-xl",
	shadow2xl: "--shadow-2xl",
};
