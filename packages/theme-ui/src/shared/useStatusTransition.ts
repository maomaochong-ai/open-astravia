import { type RefObject, useLayoutEffect, useRef } from "react";
import { playTransition } from "./streaming-motion";

/** 转圈变成结果图标时轻轻弹入，不再瞬间切换。 */
export function useStatusTransition(pending: boolean): RefObject<HTMLSpanElement | null> {
	const ref = useRef<HTMLSpanElement>(null);
	const wasPendingRef = useRef(pending);
	useLayoutEffect(() => {
		const settled = wasPendingRef.current && !pending;
		wasPendingRef.current = pending;
		if (!settled) return;
		playTransition(
			ref.current,
			[
				{ opacity: 0, transform: "scale(0.6)" },
				{ opacity: 1, transform: "none" },
			],
			{
				duration: 200,
				easing: "cubic-bezier(0.22, 1, 0.36, 1)",
			},
		);
	}, [pending]);
	return ref;
}
