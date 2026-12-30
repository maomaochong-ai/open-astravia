import { useAppIcon } from "@shared/hooks/useAppIcon";
import { useChatBackground } from "@shared/hooks/useChatBackground";
import { useColorThemes } from "@shared/hooks/useColorThemes";
import { useCursorStyle } from "@shared/hooks/useCustomCursor";
import { useHeroOrnament } from "@shared/hooks/useHeroOrnament";
import { useLanguage } from "@shared/hooks/useLanguage";
import { useNarrowScreen } from "@shared/hooks/useNarrowScreen";
import { useNewSessionTexture } from "@shared/hooks/useNewSessionTexture";
import { useTheme } from "@shared/hooks/useTheme";
import { useUiFont } from "@shared/hooks/useUiFont";
import { useUiZoom } from "@shared/hooks/useUiZoom";
import { newSessionGithubStarVisibleAtom, pluginDecorAtom, type ThemeMode } from "@shared/store/atoms";
import { CHAT_BACKGROUND_CATALOG, type ChatBackgroundId } from "@shared/theme/chat-appearance";
import { type CursorStyle, STOAT_CURSOR_PREVIEW_URL } from "@shared/theme/cursor";
import { NEW_SESSION_TEXTURE_CATALOG, type NewSessionTextureId } from "@shared/theme/new-session-texture";
import { ORNAMENT_CATALOG, type OrnamentId } from "@shared/theme/ornament";
import { type PluginBackground, type PluginDecorId, pluginBackgroundsFor } from "@shared/theme/plugin-decor";
import { useThemeRuntime } from "@shared/theme/runtime";
import { isThemePairingIntactAtom, restoreThemePairingAtom } from "@shared/theme/theme-pairing";
import { THEME_MAP } from "@shared/theme/themes";
import type { ThemeDef } from "@shared/theme/tokens";
import type { UiFontFamily } from "@shared/theme/ui-font";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { APP_ICON_GROUPS, type AppIconChoice, type AppIconGroupId } from "@/shared/app-icon";
import { isAppearanceUiThemeEnabled } from "@/shared/feature-flags";
import type { LanguagePreference } from "@/shared/i18n/config";
import { UI_ZOOM_DEFAULT, UI_ZOOM_STEPS, uiZoomStepIndex } from "@/shared/ui-zoom";

import { APP_ICON_PREVIEWS } from "../app-icon-previews";
import { SETTINGS_SECTION } from "../registry";
import { recordSettingsUsage } from "./recordSettingsUsage";

export interface AppearancePoint {
	x: number;
	y: number;
}

export interface AppearanceModeOption {
	hint: string;
	icon: string;
	label: string;
	value: ThemeMode;
}

export interface AppearanceLanguageOption {
	alt: string;
	native: string;
	value: LanguagePreference;
}

/** 主题卡片画预览时要用的那几个颜色；不必是整套 TokenSet（圆角与阴影跟预览无关）。 */
export interface AppearanceThemePreviewPalette {
	background: string;
	foreground: string;
	card: string;
	mutedForeground: string;
	border: string;
	primary: string;
	accent: string;
	ring: string;
}

export interface AppearanceColorThemeOption extends ThemeDef {
	/** 主题来自哪个插件、是否只有一种明暗；内置主题没有。 */
	hint?: string;
}

export interface AppearanceUiThemeOption {
	active: boolean;
	disabled: boolean;
	hint: string;
	id: string;
	label: string;
	/**
	 * 主题自己的调色板。卡片用它画一块迷你窗口：预览随主题定义变，不是一张固定截图。
	 * 拿不到调色板时退回一格中性底纹——不再读那张带着别的应用品牌的上游截图。
	 */
	palette?: AppearanceThemePreviewPalette;
	unavailable: boolean;
}

export interface AppearanceOrnamentOption {
	active: boolean;
	hint: string;
	id: OrnamentId | PluginDecorId;
	label: string;
	/** 静态预览图；「无」没有预览，卡片改画空插槽。 */
	preview?: string;
}

export interface AppearanceTextureOption {
	active: boolean;
	hint: string;
	id: NewSessionTextureId | PluginDecorId;
	label: string;
	/** 插件随包的背景；内置的没有，按 id 找画法。 */
	pluginBackground?: PluginBackground;
}

export interface AppearanceCursorOption {
	active: boolean;
	hint: string;
	id: CursorStyle;
	label: string;
	/** 白鼬指针的预览图；默认档没有预览，卡片改画系统箭头图标。 */
	preview?: string;
}

/** 形状 / 配色 / 字重三组共用的选项形状：只有 id 不同。 */
export interface AppearanceChoiceOption<T extends string> {
	active: boolean;
	hint: string;
	id: T;
	label: string;
}

export interface AppearanceChatBackgroundOption {
	active: boolean;
	hint: string;
	id: ChatBackgroundId | PluginDecorId;
	label: string;
	/** 插件随包的背景；内置的没有，按 id 找画法。 */
	pluginBackground?: PluginBackground;
}

export interface AppearanceAppIconOption {
	active: boolean;
	id: AppIconChoice;
	label: string;
	/** 图标来自哪个插件；内置图标没有。 */
	pluginName?: string;
	preview: string;
}

export interface AppearanceAppIconGroup {
	id: AppIconGroupId | "plugins";
	label: string;
	options: AppearanceAppIconOption[];
}

export interface AppearanceFontOption<T extends string = UiFontFamily> {
	active: boolean;
	hint: string;
	id: T;
	label: string;
}
export interface AppearanceSettingsModel {
	actions: {
		changeLanguage: (language: LanguagePreference) => void;
		changeMode: (mode: ThemeMode, point: AppearancePoint) => void;
		changeThemeName: (id: string, point: AppearancePoint) => void;
		selectUiTheme: (id: string) => void;
		setOrnament: (id: OrnamentId | PluginDecorId) => void;
		setTexture: (id: NewSessionTextureId | PluginDecorId) => void;
		setCursor: (style: CursorStyle) => void;
		/** 全局字体：界面、消息正文、代码与终端一起换。 */
		setFont: (family: UiFontFamily) => void;
		/** 应用图标：主进程立即换 Dock / 窗口图标并落盘。 */
		setAppIcon: (id: AppIconChoice) => void;
		/** 界面大小：只接受档位表里的值，主进程负责套用到主窗口。 */
		setUiZoom: (factor: number) => void;
		resetUiZoom: () => void;
		/** 把背景、装饰件、气泡颜色与应用图标恢复成当前主题的默认搭配。 */
		restoreThemePairing: () => void;
		setChatBackground: (id: ChatBackgroundId | PluginDecorId) => void;
		/** 新会话页问候语末尾的「给 Astravia 点 Star」是否显示。 */
		setGithubStarVisible: (visible: boolean) => void;
	};
	activeUiThemeId: string;
	labels: {
		/** 「新会话页装饰」这块合并区域的说明，点明装饰件与纹理只影响新会话页。 */
		newSessionDecorHint: string;
		newSessionDecorTitle: string;
		ornamentHint: string;
		sections: {
			appIcon: string;
			uiZoom: string;
			language: string;
			mode: string;
			font: string;
			ornament: string;
			texture: string;
			cursor: string;
			chatBackground: string;
			theme: string;
			uiTheme: string;
		};
		colorThemes: { close: string; description: string; viewMore: string };
		themePairing: { intact: string; changed: string; restore: string };
		textureHint: string;
		cursorHint: string;
		chatBackgroundHint: string;
		title: string;
		githubStarPrompt: string;
		githubStarPromptHint: string;
		uiZoomSliderLabel: string;
		uiZoomReset: string;
	};
	/** 用户语言偏好（含 system），用于选择器高亮。 */
	language: LanguagePreference;
	languages: AppearanceLanguageOption[];
	mode: ThemeMode;
	modeOptions: AppearanceModeOption[];
	narrow: boolean;
	appIconGroups: AppearanceAppIconGroup[];
	ornamentId: OrnamentId | PluginDecorId;
	ornamentOptions: AppearanceOrnamentOption[];
	fontOptions: AppearanceFontOption[];
	font: UiFontFamily;
	/** 是否展示「界面主题」区段（`ASTRAVIA_SHOW_UI_THEME=true`） */
	showUiTheme: boolean;
	textureId: NewSessionTextureId | PluginDecorId;
	textureOptions: AppearanceTextureOption[];
	cursorStyle: CursorStyle;
	cursorOptions: AppearanceCursorOption[];
	chatBackgroundId: ChatBackgroundId | PluginDecorId;
	chatBackgroundOptions: AppearanceChatBackgroundOption[];
	/** 新会话页右上角是否显示「给 Astravia 点 Star」。 */
	githubStarVisible: boolean;
	themeName: string;
	/** 当前主题的搭配是否原样在用；主题没有搭配时为 null。 */
	themePairing: "changed" | "intact" | null;
	themes: AppearanceColorThemeOption[];
	uiThemes: AppearanceUiThemeOption[];
	/** 界面大小：六档吸附滑块与快捷键共用同一列档位。 */
	uiZoom: {
		factor: number;
		stepIndex: number;
		steps: readonly number[];
		default: number;
	};
}

type AppearanceSettingsActions = AppearanceSettingsModel["actions"];

const MODE_OPTIONS = [
	{
		value: "light",
		labelKey: "themeLight",
		icon: "icon-[mdi--white-balance-sunny]",
		hintKey: "appearanceLightHint",
	},
	{
		value: "dark",
		labelKey: "themeDark",
		icon: "icon-[mdi--moon-waning-crescent]",
		hintKey: "appearanceDarkHint",
	},
	{
		value: "auto",
		labelKey: "themeSystem",
		icon: "icon-[mdi--theme-light-dark]",
		hintKey: "appearanceAutoHint",
	},
] as const satisfies ReadonlyArray<{
	hintKey: "appearanceAutoHint" | "appearanceDarkHint" | "appearanceLightHint";
	icon: string;
	labelKey: "themeDark" | "themeLight" | "themeSystem";
	value: ThemeMode;
}>;

/** 固定语言名（语种自称，非 UI chrome 文案）；system 项 label 由 i18n 注入。 */
const FIXED_LANGUAGE_OPTIONS: ReadonlyArray<{
	value: Exclude<LanguagePreference, "system">;
	native: string;
	alt: string;
}> = [
	{ value: "zh", native: "中文", alt: "Chinese" },
	{ value: "en", native: "English", alt: "英文" },
];

/**
 * 仙侠主题的预览调色板。
 *
 * 它是外置主题包（Module Federation），设置页拿不到它的 tokens，而卡片只能用调色板画预览。
 * 这里按 `packages/themes/builtin/xianxia/src/appearance.ts` 的 `colors.common` 拄一份品牌色，
 * 换来一张不带任何上游应用截图的预览。主题包改色时两边要一起改。
 */
const XIANXIA_PREVIEW_PALETTE: AppearanceThemePreviewPalette = {
	background: "rgb(225, 230, 242)",
	foreground: "rgb(39, 45, 67)",
	card: "rgb(244, 245, 249)",
	mutedForeground: "rgb(99, 106, 128)",
	border: "rgb(196, 202, 219)",
	primary: "rgb(105, 117, 153)",
	accent: "rgb(219, 223, 236)",
	ring: "rgb(127, 139, 174)",
};

const UI_THEME_OPTIONS = [
	{
		id: "default",
		labelKey: "uiThemeDefault",
		hintKey: "uiThemeDefaultHint",
	},
	{
		id: "xianxia",
		labelKey: "uiThemeXianxia",
		hintKey: "uiThemeXianxiaHint",
		palette: XIANXIA_PREVIEW_PALETTE,
	},
] as const;

/**
 * 内置字族表。只有一档，选定后全局生效（界面、消息正文、代码块、diff、终端）。
 * 顺序按「读长文」到「写代码」排，每档都能在 macOS 与 Windows 落到近似字形。
 */
const FONT_FAMILY_OPTIONS = [
	{ id: "system" as const, labelKey: "uiFontSystemTitle", hintKey: "uiFontSystemHint" },
	{ id: "sans" as const, labelKey: "uiFontSansTitle", hintKey: "uiFontSansHint" },
	{ id: "humanist" as const, labelKey: "uiFontHumanistTitle", hintKey: "uiFontHumanistHint" },
	{ id: "geometric" as const, labelKey: "uiFontGeometricTitle", hintKey: "uiFontGeometricHint" },
	{ id: "rounded" as const, labelKey: "uiFontRoundedTitle", hintKey: "uiFontRoundedHint" },
	{ id: "serif" as const, labelKey: "uiFontSerifTitle", hintKey: "uiFontSerifHint" },
	{ id: "reading" as const, labelKey: "uiFontReadingTitle", hintKey: "uiFontReadingHint" },
	{ id: "song" as const, labelKey: "uiFontSongTitle", hintKey: "uiFontSongHint" },
	{ id: "kai" as const, labelKey: "uiFontKaiTitle", hintKey: "uiFontKaiHint" },
	{ id: "hei" as const, labelKey: "uiFontHeiTitle", hintKey: "uiFontHeiHint" },
	{ id: "mono" as const, labelKey: "uiFontMonoTitle", hintKey: "uiFontMonoHint" },
	{ id: "mono-code" as const, labelKey: "uiFontMonoCodeTitle", hintKey: "uiFontMonoCodeHint" },
] as const;

/** 原始表只有 id 与 i18n 键；这一层把当前选中态与译文并进渲染用的选项。 */
function toFontOption<T extends string>(id: T, active: boolean, label: string, hint: string): AppearanceFontOption<T> {
	return { id, active, label, hint };
}

export function useAppearanceSettingsModel(): AppearanceSettingsModel {
	const { mode, resolved: resolvedMode, themeName, setMode, setThemeName } = useTheme();
	const { activeThemeId, availableThemes, selectTheme, status: themeRuntimeStatus } = useThemeRuntime();
	const { languagePreference, setLanguage } = useLanguage();
	const { iconId: appIconId, setIcon: setAppIcon } = useAppIcon();
	const { ornament, setOrnament } = useHeroOrnament();
	const { texture, setTexture } = useNewSessionTexture();
	const decor = useAtomValue(pluginDecorAtom);
	const [githubStarVisible, setGithubStarVisible] = useAtom(newSessionGithubStarVisibleAtom);
	const { style: cursorStyle, setStyle: setCursorStyle } = useCursorStyle();
	const { background, setBackground } = useChatBackground();
	const { t } = useTranslation("settings");
	const narrow = useNarrowScreen();

	const { family: font, setFamily: setFont } = useUiFont();
	const { factor: uiZoomFactor, setFactor: setUiZoomFactor, reset: resetUiZoomFactor } = useUiZoom();
	const appIconGroups = useMemo<AppearanceAppIconGroup[]>(() => {
		const groups: AppearanceAppIconGroup[] = APP_ICON_GROUPS.map((group) => ({
			id: group.id,
			label: t(`appIconGroup_${group.id}`),
			options: group.icons.map((id) => ({
				id,
				active: appIconId === id,
				label: t(`appIcon_${id}`),
				preview: APP_ICON_PREVIEWS[id],
			})),
		}));
		if (decor && decor.appIcons.length > 0) {
			groups.push({
				id: "plugins",
				label: t("appIconGroup_plugins"),
				options: decor.appIcons.map(({ id, image, label, pluginName }) => ({
					id,
					active: appIconId === id,
					label,
					pluginName,
					preview: image,
				})),
			});
		}
		return groups;
	}, [appIconId, decor, t]);

	const languages = useMemo<AppearanceLanguageOption[]>(
		() => [
			{
				value: "system",
				native: t("languageSystem"),
				alt: t("languageSystemAlt"),
			},
			...FIXED_LANGUAGE_OPTIONS,
		],
		[t],
	);

	const modeOptions = useMemo<AppearanceModeOption[]>(
		() =>
			MODE_OPTIONS.map((option) => ({
				value: option.value,
				label: t(option.labelKey),
				icon: option.icon,
				hint: t(option.hintKey),
			})),
		[t],
	);

	const uiThemes = useMemo<AppearanceUiThemeOption[]>(
		() =>
			UI_THEME_OPTIONS.map((theme) => {
				const unavailable =
					theme.id !== "default" &&
					themeRuntimeStatus !== "loading" &&
					!availableThemes.some((availableTheme) => availableTheme.id === theme.id);
				return {
					id: theme.id,
					active: activeThemeId === theme.id,
					disabled: themeRuntimeStatus === "loading" || unavailable,
					label: t(theme.labelKey),
					hint: unavailable ? t("uiThemeUnavailable") : t(theme.hintKey),
					palette: THEME_MAP[theme.id]?.dark ?? ("palette" in theme ? theme.palette : undefined),
					unavailable,
				};
			}),
		[activeThemeId, availableThemes, t, themeRuntimeStatus],
	);

	const ornamentOptions = useMemo<AppearanceOrnamentOption[]>(
		() => [
			...ORNAMENT_CATALOG.map((entry) => ({
				id: entry.id,
				active: ornament.kind === "builtin" && ornament.id === entry.id,
				label: t(entry.labelKey),
				hint: t(entry.hintKey),
				preview: entry.preview,
			})),
			...(decor?.ornaments ?? []).map((item) => ({
				id: item.id,
				active: ornament.kind === "plugin" && ornament.id === item.id,
				label: item.label,
				hint: item.pluginName,
				preview: item.image[resolvedMode],
			})),
		],
		[decor, ornament, resolvedMode, t],
	);

	const chatBackgroundOptions = useMemo<AppearanceChatBackgroundOption[]>(
		() => [
			...CHAT_BACKGROUND_CATALOG.map((entry) => ({
				id: entry.id,
				active: background.kind === "builtin" && background.id === entry.id,
				label: t(entry.labelKey),
				hint: t(entry.hintKey),
			})),
			...(pluginBackgroundsFor(decor, "chat") ?? []).map((item) => ({
				id: item.id,
				active: background.kind === "plugin" && background.id === item.id,
				label: item.label,
				hint: item.pluginName,
				pluginBackground: item,
			})),
		],
		[background, decor, t],
	);

	const textureOptions = useMemo<AppearanceTextureOption[]>(
		() => [
			...NEW_SESSION_TEXTURE_CATALOG.map((entry) => ({
				id: entry.id,
				active: texture.kind === "builtin" && texture.id === entry.id,
				label: t(entry.labelKey),
				hint: t(entry.hintKey),
			})),
			...(pluginBackgroundsFor(decor, "new-session") ?? []).map((item) => ({
				id: item.id,
				active: texture.kind === "plugin" && texture.id === item.id,
				label: item.label,
				hint: item.pluginName,
				pluginBackground: item,
			})),
		],
		[decor, t, texture],
	);

	const cursorOptions = useMemo<AppearanceCursorOption[]>(
		() => [
			{
				id: "default",
				active: cursorStyle === "default",
				label: t("cursorDefaultTitle"),
				hint: t("cursorDefaultHint"),
			},
			{
				id: "stoat",
				active: cursorStyle === "stoat",
				label: t("cursorStoatTitle"),
				hint: t("cursorStoatHint"),
				preview: STOAT_CURSOR_PREVIEW_URL,
			},
		],
		[cursorStyle, t],
	);

	const fontOptions = useMemo<AppearanceFontOption[]>(
		() => FONT_FAMILY_OPTIONS.map((o) => toFontOption(o.id, font === o.id, t(o.labelKey), t(o.hintKey))),
		[t, font],
	);

	const colorThemes = useColorThemes();
	const themes = useMemo<AppearanceColorThemeOption[]>(
		() =>
			colorThemes.map((theme) => {
				if (!theme.pluginName) return theme;
				const modeHint =
					theme.onlyMode && t(theme.onlyMode === "dark" ? "colorThemeDarkOnly" : "colorThemeLightOnly");
				const pairingHint = theme.pairing && t("colorThemePairing.hint");
				return { ...theme, hint: [theme.pluginName, modeHint, pairingHint].filter(Boolean).join(" · ") };
			}),
		[colorThemes, t],
	);

	const pairing = colorThemes.find((theme) => theme.id === themeName)?.pairing;
	const isPairingIntact = useAtomValue(isThemePairingIntactAtom);
	const restorePairing = useSetAtom(restoreThemePairingAtom);

	const labels = useMemo(
		() => ({
			colorThemes: {
				close: t("colorThemePicker.close"),
				description: t("colorThemePicker.description"),
				viewMore: t("colorThemePicker.viewMore"),
			},
			themePairing: {
				intact: t("colorThemePairing.intact"),
				changed: t("colorThemePairing.changed"),
				restore: t("colorThemePairing.restore"),
			},
			newSessionDecorHint: t("newSessionDecorHint"),
			newSessionDecorTitle: t("newSessionDecorTitle"),
			ornamentHint: t("ornamentHint"),
			sections: {
				appIcon: t(SETTINGS_SECTION["appearance-app-icon"].titleKey),
				language: t(SETTINGS_SECTION["appearance-language"].titleKey),
				uiZoom: t(SETTINGS_SECTION["appearance-ui-zoom"].titleKey),
				mode: t(SETTINGS_SECTION["appearance-mode"].titleKey),
				font: t(SETTINGS_SECTION["appearance-font"].titleKey),
				ornament: t(SETTINGS_SECTION["appearance-ornament"].titleKey),
				texture: t(SETTINGS_SECTION["appearance-texture"].titleKey),
				cursor: t(SETTINGS_SECTION["appearance-cursor"].titleKey),
				chatBackground: t(SETTINGS_SECTION["appearance-chat-background"].titleKey),
				theme: t(SETTINGS_SECTION["appearance-theme"].titleKey),
				uiTheme: t(SETTINGS_SECTION["appearance-ui-theme"].titleKey),
			},
			githubStarPrompt: t("githubStarPrompt"),
			githubStarPromptHint: t("githubStarPromptHint"),
			textureHint: t("textureHint"),
			cursorHint: t("cursorHint"),
			chatBackgroundHint: t("chatBackgroundHint"),
			title: t("appearanceTitle"),
			uiZoomSliderLabel: t("uiZoomSliderLabel"),
			uiZoomReset: t("uiZoomReset"),
		}),
		[t],
	);
	const actions = useMemo<AppearanceSettingsActions>(
		() => ({
			changeLanguage: (nextLanguage) => {
				void setLanguage(nextLanguage);
				recordSettingsUsage({ tab: "appearance", action: "changed", target: "language", value: nextLanguage });
			},
			changeMode: (nextMode, point) => {
				void setMode(nextMode, point);
				recordSettingsUsage({ tab: "appearance", action: "changed", target: "mode", value: nextMode });
			},
			changeThemeName: (id, point) => {
				setThemeName(id, point);
				recordSettingsUsage({ tab: "appearance", action: "changed", target: "color-theme", value: id });
			},
			selectUiTheme: (id) => {
				void selectTheme(id);
				recordSettingsUsage({ tab: "appearance", action: "selected", target: "ui-theme", value: id });
			},
			setOrnament: (id) => {
				setOrnament(id);
				recordSettingsUsage({ tab: "appearance", action: "changed", target: "ornament", value: id });
			},
			setChatBackground: (id) => {
				setBackground(id);
				recordSettingsUsage({ tab: "appearance", action: "changed", target: "chat-background", value: id });
			},
			setGithubStarVisible: (visible) => {
				setGithubStarVisible(visible);
				recordSettingsUsage({
					tab: "appearance",
					action: "changed",
					target: "github-star",
					value: visible ? "shown" : "hidden",
				});
			},
			setTexture: (id) => {
				setTexture(id);
				recordSettingsUsage({ tab: "appearance", action: "changed", target: "new-session-texture", value: id });
			},
			setCursor: (style) => {
				setCursorStyle(style);
				recordSettingsUsage({ tab: "appearance", action: "changed", target: "cursor", value: style });
			},
			setAppIcon: (id) => {
				setAppIcon(id);
				recordSettingsUsage({ tab: "appearance", action: "changed", target: "app-icon", value: id });
			},
			setFont: (family) => {
				setFont(family);
				recordSettingsUsage({ tab: "appearance", action: "changed", target: "font", value: family });
			},
			setUiZoom: (factor) => {
				setUiZoomFactor(factor);
				recordSettingsUsage({ tab: "appearance", action: "changed", target: "ui-zoom", value: String(factor) });
			},
			resetUiZoom: () => {
				resetUiZoomFactor();
				recordSettingsUsage({
					tab: "appearance",
					action: "changed",
					target: "ui-zoom",
					value: String(UI_ZOOM_DEFAULT),
				});
			},
			restoreThemePairing: () => {
				if (!pairing) return;
				restorePairing(pairing);
				recordSettingsUsage({ tab: "appearance", action: "changed", target: "theme-pairing", value: "reset" });
			},
		}),
		[
			pairing,
			restorePairing,
			selectTheme,
			setAppIcon,
			setLanguage,
			setMode,
			setOrnament,
			setTexture,
			setCursorStyle,
			setBackground,
			setThemeName,
			setFont,
			setUiZoomFactor,
			resetUiZoomFactor,
			setGithubStarVisible,
		],
	);

	return {
		actions,
		activeUiThemeId: activeThemeId,
		labels,
		language: languagePreference,
		languages,
		mode,
		modeOptions,
		narrow,
		appIconGroups,
		ornamentId: ornament.id,
		ornamentOptions,
		showUiTheme: isAppearanceUiThemeEnabled(),
		textureId: texture.id,
		textureOptions,
		cursorStyle,
		cursorOptions,
		chatBackgroundId: background.id,
		chatBackgroundOptions,
		githubStarVisible,
		themeName,
		themePairing: pairing ? (isPairingIntact(pairing) ? "intact" : "changed") : null,
		themes,
		font,
		fontOptions,
		uiThemes,
		uiZoom: {
			factor: uiZoomFactor,
			stepIndex: uiZoomStepIndex(uiZoomFactor),
			steps: UI_ZOOM_STEPS,
			default: UI_ZOOM_DEFAULT,
		},
	};
}
