import { DEFAULT_THEME_ID, resolveThemeId } from "@shared/theme/themes";
import { atom } from "jotai";
import type { ReactNode } from "react";
import { type AppIconChoice, normalizeAppIconChoice } from "@/shared/app-icon";
import {
	type AppLanguage,
	DEFAULT_LANGUAGE,
	DEFAULT_LANGUAGE_PREFERENCE,
	isLanguagePreference,
	isSupportedLanguage,
	type LanguagePreference,
} from "@/shared/i18n/config";
import { type ChatBackgroundId, getStoredChatBackgroundId } from "../theme/chat-appearance";
import { type CursorStyle, getStoredCursorStyle } from "../theme/cursor";
import { getStoredNewSessionTextureId, type NewSessionTextureId } from "../theme/new-session-texture";
import { getStoredOrnamentId, type OrnamentId, syncWinterOrnament } from "../theme/ornament";
import type { PluginDecor, PluginDecorId } from "../theme/plugin-decor";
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
/** 标题右侧的 info 说明（如设置页的页面描述），悬停展开。 */
export const pageHeaderInfoAtom = atom<ReactNode | null>(null);
/** 设置内容区底部的悬浮层（如已归档的多选操作条），由页面写入、设置页渲染。 */
export const settingsOverlayAtom = atom<ReactNode | null>(null);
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
	| "launcher"
	| "usage"
	| "storage"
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
	| "farsight"
	| "archive"
	| "team"
	| "context"
	| "knowledge"
	| "pet"
	| "remote"
	| "sshHosts"
	| "experimental"
	| "swarm"
	| "spaces"
	| "about";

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
syncWinterOrnament();
/** 新会话页装饰件位当前挂着谁。 */
export const heroOrnamentAtom = atom<OrnamentId | PluginDecorId>(getStoredOrnamentId());
export type { NewSessionTextureId };
/** 新会话页背后当前铺着哪层纹理。 */
export const newSessionTextureAtom = atom<NewSessionTextureId | PluginDecorId>(getStoredNewSessionTextureId());

/** 新会话页问候语末尾的「给 Astravia 点 Star」是否显示；默认显示，关了记住。 */
const GITHUB_STAR_STORAGE_KEY = "astravia-new-session-github-star";
// 非浏览器环境（node 里的纯逻辑测试）没有 localStorage：默认显示，不让导入阶段就抛。
const githubStarVisibleAtom = atom<boolean>(
	typeof localStorage === "undefined" ? true : localStorage.getItem(GITHUB_STAR_STORAGE_KEY) !== "off",
);
export const newSessionGithubStarVisibleAtom = atom(
	(get) => get(githubStarVisibleAtom),
	(_get, set, visible: boolean) => {
		localStorage.setItem(GITHUB_STAR_STORAGE_KEY, visible ? "on" : "off");
		set(githubStarVisibleAtom, visible);
	},
);
export type { ChatBackgroundId };
/**
 * 聊天外观的四组取值。
 *
 * 合成一个 atom 而不是四个：四处改的是同一张卡片的预览，分开存会让设置页的
 * 每次渲染都订阅四个 atom；订阅粒度换来的是更复杂的选择器，这里不值得。
 */
export const chatBackgroundAtom = atom<ChatBackgroundId | PluginDecorId>(getStoredChatBackgroundId());
/** 已启用插件携带的背景、装饰件与应用图标；插件列表还没加载时为 null。 */
export const pluginDecorAtom = atom<PluginDecor | null>(null);

const appIconMirrorAtom = atom<AppIconChoice | null>(null);
appIconMirrorAtom.onMount = (setIcon) => {
	let active = true;
	const accept = (value: unknown) => {
		if (active) setIcon(normalizeAppIconChoice(value));
	};
	void window.astravia.appIcon.get().then(accept);
	const off = window.astravia.appIcon.onChanged(accept);
	return () => {
		active = false;
		off();
	};
};
/**
 * 应用图标的选择；还没从主进程取到时为 null。事实源在主进程（它负责换 Dock / 窗口图标并落盘），
 * 这里只镜像：点选立即更新本地值，主进程广播（含其他窗口触发的）再同步回来。
 */
export const appIconIdAtom = atom(
	(get) => get(appIconMirrorAtom),
	(_get, set, id: AppIconChoice) => {
		set(appIconMirrorAtom, id);
		void window.astravia.appIcon.set(id);
	},
);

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

/** 每个会话当前要展示的沙箱审批抽屉；按会话 runtimeId 索引，互不阻塞。 */
export const sandboxPermissionDrawersAtom = atom<Record<string, SandboxPermissionDrawerState>>({});

/**
 * 全局 Command Menu（⌘K）的开合。放 atom 而非组件内部 state：唤起点有两个
 * ——全局快捷键与侧栏顶部的入口按钮，而面板本身挂在 RootGlobalOverlays 下。
 */
export const commandMenuOpenAtom = atom<boolean>(false);
