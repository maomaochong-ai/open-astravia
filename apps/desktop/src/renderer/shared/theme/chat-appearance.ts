import { ChatDoodleBackdrop, type ChatDoodleBackdropProps } from "@shared/components/chat-doodle/ChatDoodleBackdrop";
import type { ComponentType } from "react";
import type { UserBubbleColor } from "./user-bubble-appearance";
import { USER_BUBBLE_PALETTE, USER_BUBBLE_SHAPES, USER_BUBBLE_WEIGHTS } from "./user-bubble-appearance";

type UserBubbleShape = (typeof USER_BUBBLE_SHAPES)[number];
type UserBubbleWeight = (typeof USER_BUBBLE_WEIGHTS)[number];

/**
 * 聊天背景（对话页墙纸）。气泡的形状 / 配色 / 字重见 `user-bubble-appearance.ts`：
 * 那三组要成对维护前景色并写 CSS 变量，与「铺哪张墙纸」不是同一类东西。
 */

export type ChatBackgroundId = "doodle" | "none";

export const CHAT_BACKGROUND_CATALOG = [
	{ id: "none", labelKey: "chatBackgroundNoneTitle", hintKey: "chatBackgroundNoneHint" },
	{ id: "doodle", labelKey: "chatBackgroundDoodleTitle", hintKey: "chatBackgroundDoodleHint" },
] as const satisfies readonly { id: ChatBackgroundId; labelKey: string; hintKey: string }[];

export const DEFAULT_CHAT_BACKGROUND_ID: ChatBackgroundId = "none";

/** 实现表：id → 组件；`null` 表示什么都不画。预览与页面共用同一个组件。 */
export const CHAT_BACKGROUND_COMPONENTS: Record<ChatBackgroundId, ComponentType<ChatDoodleBackdropProps> | null> = {
	doodle: ChatDoodleBackdrop,
	none: null,
};

const STORAGE_KEY = "astravia-chat-background";

function storage(): Storage | null {
	return typeof localStorage === "undefined" ? null : localStorage;
}

export function isChatBackgroundId(value: string | null | undefined): value is ChatBackgroundId {
	return CHAT_BACKGROUND_CATALOG.some((entry) => entry.id === value);
}

export function getStoredChatBackgroundId(): ChatBackgroundId {
	const stored = storage()?.getItem(STORAGE_KEY);
	return isChatBackgroundId(stored) ? stored : DEFAULT_CHAT_BACKGROUND_ID;
}

export function setStoredChatBackgroundId(id: ChatBackgroundId): void {
	storage()?.setItem(STORAGE_KEY, id);
}

/* ─── 气泡三组目录：设置页唯一入口，取自实现模块 ─── */

export const CHAT_BUBBLE_SHAPE_CATALOG = [
	{ id: "default", labelKey: "chatBubbleShapeDefaultTitle", hintKey: "chatBubbleShapeDefaultHint" },
	{ id: "chat", labelKey: "chatBubbleShapeChatTitle", hintKey: "chatBubbleShapeChatHint" },
] as const satisfies readonly { id: UserBubbleShape; labelKey: string; hintKey: string }[];

export const CHAT_BUBBLE_COLOR_CATALOG = [
	{ id: "default", labelKey: "chatBubbleColorDefaultTitle", hintKey: "chatBubbleColorDefaultHint" },
	{ id: "blue", labelKey: "chatBubbleColorBlueTitle", hintKey: "chatBubbleColorBlueHint" },
	{ id: "yellow", labelKey: "chatBubbleColorYellowTitle", hintKey: "chatBubbleColorYellowHint" },
	{ id: "green", labelKey: "chatBubbleColorGreenTitle", hintKey: "chatBubbleColorGreenHint" },
	{ id: "purple", labelKey: "chatBubbleColorPurpleTitle", hintKey: "chatBubbleColorPurpleHint" },
	{ id: "pink", labelKey: "chatBubbleColorPinkTitle", hintKey: "chatBubbleColorPinkHint" },
] as const satisfies readonly { id: UserBubbleColor; labelKey: string; hintKey: string }[];

export const CHAT_WEIGHT_CATALOG = [
	{ id: "default", labelKey: "chatWeightDefaultTitle", hintKey: "chatWeightDefaultHint" },
	{ id: "medium", labelKey: "chatWeightMediumTitle", hintKey: "chatWeightMediumHint" },
	{ id: "semibold", labelKey: "chatWeightSemiboldTitle", hintKey: "chatWeightSemiboldHint" },
] as const satisfies readonly { id: UserBubbleWeight; labelKey: string; hintKey: string }[];

export type { UserBubbleColor, UserBubbleShape, UserBubbleWeight };
export { USER_BUBBLE_PALETTE, USER_BUBBLE_SHAPES, USER_BUBBLE_WEIGHTS };
