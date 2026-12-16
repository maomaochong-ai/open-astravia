import { useAtom, useAtomValue } from "jotai";
import { useCallback } from "react";
import { newSessionTextureAtom, pluginDecorAtom } from "../store/atoms";
import {
	DEFAULT_NEW_SESSION_TEXTURE_ID,
	type NewSessionTextureId,
	setStoredNewSessionTextureId,
} from "../theme/new-session-texture";
import { type PluginDecorId, pluginBackgroundsFor, resolveDecorSelection } from "../theme/plugin-decor";

/** 新会话页底纹的选择；与装饰件/指针一致：写 localStorage + 同步 atom。 */
export function useNewSessionTexture() {
	const [textureId, setTextureAtom] = useAtom(newSessionTextureAtom);
	const decor = useAtomValue(pluginDecorAtom);

	const setTexture = useCallback(
		(value: NewSessionTextureId | PluginDecorId) => {
			setStoredNewSessionTextureId(value);
			setTextureAtom(value);
		},
		[setTextureAtom],
	);

	const texture = resolveDecorSelection(
		textureId,
		pluginBackgroundsFor(decor, "new-session"),
		DEFAULT_NEW_SESSION_TEXTURE_ID,
	);
	return { texture, setTexture };
}
