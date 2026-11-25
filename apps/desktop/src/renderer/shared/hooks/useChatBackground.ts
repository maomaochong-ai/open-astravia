import { useAtom } from "jotai";
import { useCallback, useEffect } from "react";
import {
	type ChatAppearanceBubbleColorId,
	type ChatAppearanceBubbleShapeId,
	type ChatAppearanceWeightId,
	type ChatBackgroundId,
	chatAppearanceAtom,
} from "../store/ui-atoms";
import {
	setStoredChatBackgroundId,
	setStoredChatBubbleColorId,
	setStoredChatBubbleShapeId,
	setStoredChatWeightId,
} from "../theme/chat-appearance";

/**
 * 聊天外观：背景 / 气泡形状 / 气泡配色 / 消息字重四组取值。
 *
 * 四组各自写 localStorage 再同步 atom，与纹理、装饰件的写法一致。合并成一个 hook
 * 是为了「改其中一项时不打断另一项」：每个 setter 只碰自己那一组。
 */
export function useChatAppearance() {
	const [appearance, setAppearance] = useAtom(chatAppearanceAtom);

	const setBackground = useCallback(
		(value: ChatBackgroundId) => {
			setStoredChatBackgroundId(value);
			setAppearance((prev) => ({ ...prev, background: value }));
		},
		[setAppearance],
	);

	const setBubbleShape = useCallback(
		(value: ChatAppearanceBubbleShapeId) => {
			setStoredChatBubbleShapeId(value);
			setAppearance((prev) => ({ ...prev, bubbleShape: value }));
		},
		[setAppearance],
	);

	const setBubbleColor = useCallback(
		(value: ChatAppearanceBubbleColorId) => {
			setStoredChatBubbleColorId(value);
			setAppearance((prev) => ({ ...prev, bubbleColor: value }));
		},
		[setAppearance],
	);

	const setWeight = useCallback(
		(value: ChatAppearanceWeightId) => {
			setStoredChatWeightId(value);
			setAppearance((prev) => ({ ...prev, weight: value }));
		},
		[setAppearance],
	);

	/*
	 * 把三组取值写到根节点上，由样式层统一驱动。
	 *
	 * 不给主题包的气泡组件加 props：那个组件是纯展示基础件，卡片与导出也会用它；
	 * 写属性可以让对话页、设置页预览同时换样，不用给每处传三层参数。
	 */
	useEffect(() => {
		const root = document.documentElement;
		root.dataset.chatBubbleShape = appearance.bubbleShape;
		root.dataset.chatBubbleColor = appearance.bubbleColor;
		root.dataset.chatWeight = appearance.weight;
	}, [appearance.bubbleColor, appearance.bubbleShape, appearance.weight]);

	return { appearance, setBackground, setBubbleColor, setBubbleShape, setWeight };
}

/** 兼容旧调用点：只需要背景那一项时用它，行为与 `useChatAppearance().setBackground` 一致。 */
export function useChatBackground() {
	const { appearance, setBackground } = useChatAppearance();
	return { backgroundId: appearance.background, setBackground };
}
