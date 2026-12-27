import type { JSX, ReactNode } from "react";
import { useLayoutEffect, useRef, useState } from "react";
import { playTransition } from "./streaming-motion";

const DURATION_MS = 260;
/** 慢起慢收：收起的内容可能有大半屏高，起步太快看着就是跳了一下。 */
const EASING = "cubic-bezier(0.45, 0, 0.2, 1)";

/**
 * 收起后不渲染内容的一段；收起与展开时高度平滑变化，下面的内容跟着移动而不是跳一下。
 * 静止时不裁剪、不留样式：里面的宽表格可以探出阅读栏。首次挂载不播动画。
 */
export function FoldAway({
	folded,
	children,
}: {
	readonly folded: boolean;
	readonly children: ReactNode;
}): JSX.Element | null {
	const ref = useRef<HTMLDivElement>(null);
	const [closed, setClosed] = useState(folded);
	const previousRef = useRef(folded);
	/** 中途反向时从当前高度接着走。 */
	const interruptedHeightRef = useRef<number | null>(null);

	useLayoutEffect(() => {
		if (previousRef.current === folded) return;
		previousRef.current = folded;
		const element = ref.current;
		const settle = () => setClosed(folded);
		if (!element) return settle();
		const full = element.offsetHeight;
		const from = interruptedHeightRef.current ?? (folded ? full : 0);
		interruptedHeightRef.current = null;
		// 移除后父级的行间距也会少一份，一并收掉，否则末尾会再跳一下。
		const gap = Number.parseFloat(getComputedStyle(element.parentElement ?? element).rowGap) || 0;
		const animation = playTransition(
			element,
			[
				{ height: `${from}px`, marginBottom: folded ? "0px" : `${-gap}px`, opacity: folded ? 1 : 0 },
				{ height: `${folded ? 0 : full}px`, marginBottom: folded ? `${-gap}px` : "0px", opacity: folded ? 0 : 1 },
			],
			{ duration: DURATION_MS, easing: EASING, fill: "forwards" },
		);
		if (!animation) return settle();
		// flex 列里的子项默认不能小于内容高度，不归零高度动画不生效。
		element.style.minHeight = "0";
		element.style.overflow = "clip";
		let running = true;
		const release = () => {
			running = false;
			animation.cancel();
			element.style.removeProperty("min-height");
			element.style.removeProperty("overflow");
		};
		animation.onfinish = () => {
			settle();
			// 收起的留到卸载：提前撤掉会闪回完整高度。
			if (folded) running = false;
			else release();
		};
		return () => {
			if (!running) return;
			interruptedHeightRef.current = element.offsetHeight;
			release();
		};
	}, [folded]);

	if (folded && closed) return null;
	return <div ref={ref}>{children}</div>;
}
