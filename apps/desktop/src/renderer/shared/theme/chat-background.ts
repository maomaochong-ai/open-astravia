import { ChatDoodleBackdrop, type ChatDoodleBackdropProps } from "@shared/components/chat-doodle/ChatDoodleBackdrop";
import type { ComponentType } from "react";
import {
	CHAT_BACKGROUND_CATALOG,
	type ChatAppearanceBackgroundId,
	getStoredChatBackgroundId,
	isChatBackgroundId,
	setStoredChatBackgroundId,
} from "./chat-appearance";

/**
 * 聊天背景：对话页整页背后铺的那层底衬。
 *
 * 取值、目录与存取都在 `chat-appearance.ts`——背景是「聊天外观」这一组的其中一项，
 * 与气泡形状 / 配色 / 字重同处一个模块。这里只保留画法（实现表），因为它要 import
 * React 组件，而取值模块本身不该依赖渲染层。
 *
 * 默认是「无」：这层墙纸是可选的装饰，没选过的用户升级后对话页观感不变。
 */

export type ChatBackgroundId = ChatAppearanceBackgroundId;

export { CHAT_BACKGROUND_CATALOG };
export { isChatBackgroundId };

export const DEFAULT_CHAT_BACKGROUND_ID: ChatBackgroundId = "none";

/**
 * 实现表：id → 组件。`null` 表示这一档什么都不画（「无」）。
 *
 * 预览与页面共用同一个组件：设置页那方格是裁小了的一块真纹路，不是另画的示意图。
 */
export const CHAT_BACKGROUND_COMPONENTS: Record<ChatBackgroundId, ComponentType<ChatDoodleBackdropProps> | null> = {
	doodle: ChatDoodleBackdrop,
	none: null,
};

export const getStoredChatBackgroundIdForTest = getStoredChatBackgroundId;
export { getStoredChatBackgroundId, setStoredChatBackgroundId };
