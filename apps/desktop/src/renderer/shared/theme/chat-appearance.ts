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

export type { ChatBackgroundId } from "./chat-background";
export {
	CHAT_BACKGROUND_CATALOG,
	CHAT_BACKGROUND_COMPONENTS,
	DEFAULT_CHAT_BACKGROUND_ID,
	getStoredChatBackgroundId,
	isChatBackgroundId,
	setStoredChatBackgroundId,
} from "./chat-background";

const STORAGE_KEY = "astravia-chat-background";

function storage(): Storage | null {
	return typeof localStorage === "undefined" ? null : localStorage;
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
