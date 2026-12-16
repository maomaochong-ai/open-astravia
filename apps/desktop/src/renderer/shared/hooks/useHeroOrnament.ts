import { useAtom, useAtomValue } from "jotai";
import { useCallback } from "react";
import { heroOrnamentAtom, pluginDecorAtom } from "../store/atoms";
import { DEFAULT_ORNAMENT_ID, type OrnamentId, setStoredOrnamentId } from "../theme/ornament";
import { type PluginDecorId, resolveDecorSelection } from "../theme/plugin-decor";

/** 新会话页装饰件位的选择；与 cursor/sidebar 一致：写 localStorage + 同步 atom。 */
export function useHeroOrnament() {
	const [ornamentId, setOrnamentAtom] = useAtom(heroOrnamentAtom);
	const decor = useAtomValue(pluginDecorAtom);

	const setOrnament = useCallback(
		(value: OrnamentId | PluginDecorId) => {
			setStoredOrnamentId(value);
			setOrnamentAtom(value);
		},
		[setOrnamentAtom],
	);

	return { ornament: resolveDecorSelection(ornamentId, decor?.ornaments ?? null, DEFAULT_ORNAMENT_ID), setOrnament };
}
