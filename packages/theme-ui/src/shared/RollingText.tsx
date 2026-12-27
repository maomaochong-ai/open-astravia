import type { JSX } from "react";
import { useLayoutEffect, useRef } from "react";
import { getStreamingMotion, playTransition } from "./streaming-motion";

const ROLL_MS = 240;
const ROLL_EASING = "cubic-bezier(0.22, 1, 0.36, 1)";
const ROLL_DISTANCE_PX = 9;
/** 比这更密的更新（例如思考内容每 100ms 刷新）是在续写，不是换标题，直接换字。 */
const MIN_ROLL_INTERVAL_MS = 250;

/** 单行标题换字：旧字上移淡出、新字接上，宽度跟着滑动，后面的箭头不会跳。 */
export function RollingText({ text }: { readonly text: string }): JSX.Element {
	const outerRef = useRef<HTMLSpanElement>(null);
	const innerRef = useRef<HTMLSpanElement>(null);
	const previousRef = useRef({ text, width: 0, at: Number.NEGATIVE_INFINITY });
	const cancelRef = useRef<(() => void) | null>(null);

	useLayoutEffect(() => {
		const outer = outerRef.current;
		const inner = innerRef.current;
		const previous = previousRef.current;
		if (!outer || !inner || previous.text === text) return;
		cancelRef.current?.();
		const now = performance.now();
		const settled = now - previous.at >= MIN_ROLL_INTERVAL_MS;
		previousRef.current = { text, width: 0, at: now };
		if (!settled || getStreamingMotion() !== "smooth") return;

		const timing = { duration: ROLL_MS, easing: ROLL_EASING };
		const entering = playTransition(
			inner,
			[
				{ transform: `translateY(${ROLL_DISTANCE_PX}px)`, opacity: 0 },
				{ transform: "none", opacity: 1 },
			],
			timing,
		);
		if (!entering) return;
		// 旧字只是一帧残影，不进 React 树，也不给读屏软件读。
		const ghost = document.createElement("span");
		ghost.textContent = previous.text;
		ghost.setAttribute("aria-hidden", "true");
		ghost.style.cssText = "position:absolute;left:0;top:0;white-space:nowrap;pointer-events:none";
		outer.append(ghost);
		const width = outer.getBoundingClientRect().width;
		const ghostWidth = Math.min(ghost.getBoundingClientRect().width, outer.parentElement?.clientWidth ?? width);
		const leaving = playTransition(
			ghost,
			[
				{ transform: "none", opacity: 1 },
				{ transform: `translateY(-${ROLL_DISTANCE_PX}px)`, opacity: 0 },
			],
			{ duration: ROLL_MS * 0.6, easing: "ease-out", fill: "forwards" },
		);
		const resizing = playTransition(outer, [{ width: `${ghostWidth}px` }, { width: `${width}px` }], timing);
		const finish = (): void => {
			ghost.remove();
			entering.cancel();
			leaving?.cancel();
			resizing?.cancel();
			if (cancelRef.current === finish) cancelRef.current = null;
		};
		cancelRef.current = finish;
		entering.onfinish = finish;
	}, [text]);

	useLayoutEffect(() => () => cancelRef.current?.(), []);

	return (
		<span ref={outerRef} className="relative inline-block max-w-full overflow-hidden align-bottom">
			<span ref={innerRef} className="block truncate">
				{text}
			</span>
		</span>
	);
}
