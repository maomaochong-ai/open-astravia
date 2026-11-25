import { DEFAULT_THEME_ID, resolveThemeId } from "@shared/theme/themes";
import { atom } from "jotai";
import type { ReactNode } from "react";
import {
	type AppLanguage,
	DEFAULT_LANGUAGE,
	DEFAULT_LANGUAGE_PREFERENCE,
	isLanguagePreference,
	isSupportedLanguage,
	type LanguagePreference,
} from "@/shared/i18n/config";
import {
	type ChatAppearanceBubbleColorId,
	type ChatAppearanceBubbleShapeId,
	type ChatAppearanceWeightId,
	getStoredChatBackgroundId,
	getStoredChatBubbleColorId,
	getStoredChatBubbleShapeId,
	getStoredChatWeightId,
} from "../theme/chat-appearance";
import type { ChatBackgroundId } from "../theme/chat-background";
import { type CursorStyle, getStoredCursorStyle } from "../theme/cursor";
import { getStoredNewSessionTextureId, type NewSessionTextureId } from "../theme/new-session-texture";
import { getStoredOrnamentId, type OrnamentId } from "../theme/ornament";
import { getStoredFont, type UiFontFamily } from "../theme/ui-font";

// ─── i18n ───
// 初值取主进程同步暴露的语言状态（preference + 解析后 language）。
// 切换写主进程，见 useLanguage。
const initialState = typeof window !== "undefined" ? window.astravia?.i18n?.initialState : undefined;
const initialPreference: LanguagePreference = isLanguagePreference(initialState?.preference)
	? initialState.preference
	: isLanguagePreference(typeof window !== "undefined" ? window.astravia?.i18n?.initialLanguagePreference : undefined)
		? (window.astravia!.i18n.initialLanguagePreference as LanguagePreference)
		: DEFAULT_LANGUAGE_PREFERENCE;
const initialResolved: AppLanguage = isSupportedLanguage(initialState?.language)
	? initialState.language
	: isSupportedLanguage(typeof window !== "undefined" ? window.astravia?.i18n?.initialLanguage : undefined)
		? (window.astravia!.i18n.initialLanguage as AppLanguage)
		: DEFAULT_LANGUAGE;

/** 用户语言偏好（含 system）；设置/引导页选中态。 */
export const languagePreferenceAtom = atom<LanguagePreference>(initialPreference);
/** 解析后的实际界面语言（i18next lng）。 */
export const languageAtom = atom<AppLanguage>(initialResolved);

// ─── Page header overrides ───
// Pages can set these to override the default route-based title and inject
// custom right-side action buttons into the global PageHeader.
export const pageHeaderTitleAtom = atom<string | null>(null);
export const pageHeaderRightSlotAtom = atom<ReactNode | null>(null);
/** 设为 true 时顶栏浮在页面内容之上（沉浸式 / soft titlebar）：内容占满全高，
 * 自己负责顶部留白与滚动时的渐隐。由会话页挂载期间置位，卸载时复位。 */
export const pageHeaderImmersiveAtom = atom<boolean>(false);
/** 顶栏左侧（侧边栏触发按钮之后、标题之前）的自定义插槽，如设置页的返回按钮。 */
export const pageHeaderLeftSlotAtom = atom<ReactNode | null>(null);
/**
 * 与「展开侧边栏」按钮合成按钮组的动作（会话页用它放「新会话」）。
 * 与 leftSlot 分开：leftSlot 在标题左侧独立成块，这一格在触发按钮可见时并进同一个胶囊。
 */
export const pageHeaderLeftActionsAtom = atom<ReactNode | null>(null);
/** 紧贴顶栏标题 label 右侧的徽标插槽（如知识库「正在建立索引…」）。 */
export const pageHeaderTitleBadgeAtom = atom<ReactNode | null>(null);
// 设为 true 时彻底隐藏顶栏标题（连路由兜底标题也不显示），用于 NewSessionPage 等。
export const pageHeaderTitleHiddenAtom = atom<boolean>(false);

// ─── Settings page ───

export type SettingsTab =
	| "general"
	| "appearance"
	| "account"
	| "models"
	| "mcp"
	| "environment"
	| "extensions"
	| "permissions"
	| "im"
	| "webhook"
	| "shortcuts"
	| "appshot"
	| "archive"
	| "team"
	| "context"
	| "knowledge"
	| "pet"
	| "remote"
	| "sshHosts";

// ─── Theme ───

export type ThemeMode = "light" | "dark" | "auto";
export const themeModeAtom = atom<ThemeMode>((localStorage.getItem("astravia-theme") as ThemeMode) || "dark");
export const resolvedThemeAtom = atom<"light" | "dark">("dark");
export const themeNameAtom = atom<string>(
	resolveThemeId(localStorage.getItem("astravia-color-theme") || DEFAULT_THEME_ID),
);
export type { CursorStyle };
export const cursorStyleAtom = atom<CursorStyle>(getStoredCursorStyle());
export type { UiFontFamily };
/**
 * 全局字体只有一个档位：界面、消息正文、代码块、diff 与终端共用同一份字体栈。
 */
export const fontAtom = atom<UiFontFamily>(getStoredFont());
export type { OrnamentId };
/** 新会话页装饰件位当前挂着谁。 */
export const heroOrnamentAtom = atom<OrnamentId>(getStoredOrnamentId());
export type { NewSessionTextureId };
/** 新会话页背后当前铺着哪层纹理。 */
export const newSessionTextureAtom = atom<NewSessionTextureId>(getStoredNewSessionTextureId());
export type { ChatAppearanceBubbleColorId, ChatAppearanceBubbleShapeId, ChatAppearanceWeightId, ChatBackgroundId };
/**
 * 聊天外观的四组取值。
 *
 * 合成一个 atom 而不是四个：四处改的是同一张卡片的预览，分开存会让设置页的
 * 每次渲染都订阅四个 atom；订阅粒度换来的是更复杂的选择器，这里不值得。
 */
export const chatAppearanceAtom = atom({
	background: getStoredChatBackgroundId(),
	bubbleShape: getStoredChatBubbleShapeId(),
	bubbleColor: getStoredChatBubbleColorId(),
	weight: getStoredChatWeightId(),
});

// ─── Confirm dialog ───

export interface ConfirmDialogState {
	title: string;
	message: string;
	confirmLabel?: string;
	cancelLabel?: string;
	checkbox?: {
		label: string;
		checked: boolean;
	};
	variant?: "danger" | "default";
	onConfirm: (checkboxChecked: boolean) => void;
	onCancel?: () => void;
}

export const confirmDialogAtom = atom<ConfirmDialogState | null>(null);

export interface SandboxPermissionDrawerState {
	requestId: string;
	/** Runtime session that owns this request; used to keep Chat and Team drawers scoped. */
	runtimeId: string;
	title: string;
	message: string;
	/** True when the request is for a sensitive deny-root path; UI must hide the "allow for session" button. */
	sensitive?: boolean;
	onConfirm: () => void;
	onCancel: () => void;
	onAllowSession?: () => void;
}

export const sandboxPermissionDrawerAtom = atom<SandboxPermissionDrawerState | null>(null);

/**
 * 全局 Command Menu（⌘K）的开合。放 atom 而非组件内部 state：唤起点有两个
 * ——全局快捷键与侧栏顶部的入口按钮，而面板本身挂在 RootGlobalOverlays 下。
 */
export const commandMenuOpenAtom = atom<boolean>(false);
