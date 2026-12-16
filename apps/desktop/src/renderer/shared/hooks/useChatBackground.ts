import { useAtom, useAtomValue } from "jotai";
import { useCallback } from "react";
import { chatBackgroundAtom, pluginDecorAtom } from "../store/ui-atoms";
import { type ChatBackgroundId, DEFAULT_CHAT_BACKGROUND_ID, setStoredChatBackgroundId } from "../theme/chat-background";
import { type PluginDecorId, pluginBackgroundsFor, resolveDecorSelection } from "../theme/plugin-decor";

/** 对话页背景的选择；与纹理/装饰件一致：写 localStorage + 同步 atom。 */
export function useChatBackground() {
	const [backgroundId, setBackgroundAtom] = useAtom(chatBackgroundAtom);
	const decor = useAtomValue(pluginDecorAtom);

	const setBackground = useCallback(
		(value: ChatBackgroundId | PluginDecorId) => {
			setStoredChatBackgroundId(value);
			setBackgroundAtom(value);
		},
		[setBackgroundAtom],
	);

	const background = resolveDecorSelection(
		backgroundId,
		pluginBackgroundsFor(decor, "chat"),
		DEFAULT_CHAT_BACKGROUND_ID,
	);
	return { background, setBackground };
}
