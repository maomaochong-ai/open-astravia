import { useAtom } from "jotai";
import { useCallback, useState } from "react";
import { type ChatBackgroundId, getStoredChatBackgroundId, setStoredChatBackgroundId } from "../theme/chat-appearance";
import type { UserBubbleColorChoice } from "../theme/user-bubble-appearance";
import {
	type USER_BUBBLE_SHAPES,
	type USER_BUBBLE_WEIGHTS,
	userBubbleAppearanceAtom,
} from "../theme/user-bubble-appearance";

type UserBubbleShape = (typeof USER_BUBBLE_SHAPES)[number];
type UserBubbleWeight = (typeof USER_BUBBLE_WEIGHTS)[number];
type UserBubbleAppearance = { shape: UserBubbleShape; color: UserBubbleColorChoice; weight: UserBubbleWeight };

/**
 * 聊天外观：背景（对话页墙纸）+ 用户气泡（形状 / 配色 / 字重）。
 *
 * 气泡三组走 `userBubbleAppearanceAtom`：一次写一个对象，落存储、写根节点属性与
 * CSS 变量都在 atom 的写入侧完成，读取方不必各拿一层参数。
 * 背景只有「铺哪张墙纸」一件事，读写都是即时生效，不需要跨组件订阅，因此用本地状态。
 */
export function useChatAppearance() {
	const [bubble, setBubbleAppearance] = useAtom(userBubbleAppearanceAtom);
	const [background, setBackgroundState] = useState<ChatBackgroundId>(() => getStoredChatBackgroundId());

	const setBackground = useCallback((value: ChatBackgroundId) => {
		setStoredChatBackgroundId(value);
		setBackgroundState(value);
	}, []);
	const setBubbleShape = useCallback(
		(value: UserBubbleShape) => setBubbleAppearance({ shape: value }),
		[setBubbleAppearance],
	);
	const setBubbleColor = useCallback(
		(value: UserBubbleColorChoice) => setBubbleAppearance({ color: value }),
		[setBubbleAppearance],
	);
	const setWeight = useCallback(
		(value: UserBubbleWeight) => setBubbleAppearance({ weight: value }),
		[setBubbleAppearance],
	);

	return {
		appearance: { ...bubble, background } satisfies UserBubbleAppearance & { background: ChatBackgroundId },
		setBackground,
		setBubbleColor,
		setBubbleShape,
		setWeight,
	};
}

/** 兼容旧调用点：只需要背景那一项时用它。 */
export function useChatBackground() {
	const { appearance, setBackground } = useChatAppearance();
	return { backgroundId: appearance.background, setBackground };
}
