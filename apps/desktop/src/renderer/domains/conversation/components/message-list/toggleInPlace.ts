import type { ToggleInPlace } from "@shared/components/message-feed/useMessageFeedScrollModel";
import { createContext, useCallback, useContext } from "react";

/** Outside a scrolled conversation (export, previews) there is no position to keep. */
const toggleDirectly: ToggleInPlace = (_trigger, _opening, change) => change();

export const ToggleInPlaceContext = createContext<ToggleInPlace>(toggleDirectly);

/** Wraps a fold's toggle so the pressed row stays where it is while the feed changes height. */
export function useToggleInPlace(expanded: boolean, toggle: () => void): (trigger: HTMLElement) => void {
	const toggleInPlace = useContext(ToggleInPlaceContext);
	return useCallback((trigger) => toggleInPlace(trigger, !expanded, toggle), [expanded, toggle, toggleInPlace]);
}
