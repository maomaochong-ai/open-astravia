import { type RefObject, useEffect, useState } from "react";

// 切到窄屏抽屉、或 Chromium 跳过过渡时也用它兜底。
export const DOCKED_CONTENT_FALLBACK_MS = 260;

/**
 * 停靠内容是否可以挂载：面板已打开且滑出过渡已结束。
 *
 * 首次渲染就处于打开态时没有过渡可等，直接就绪；关闭时立刻回到未就绪，
 * 下次打开重新等一遍。
 *
 * 等的是**表面层的 transform 过渡**，不是外壳的宽度：外壳宽度现在瞬间吸附（布局只重排一次），
 * 动画在合成层上做，所以监听对象换成 `surfaceRef`。窄屏抽屉没有这层过渡，直接按兜底计时器走；
 * 系统开了「减少动效」时也直接就绪，否则要白等 260ms。
 */
export function useDockedContentReady(
	isOpen: boolean,
	narrowSheet: boolean,
	surfaceRef: RefObject<HTMLDivElement | null>,
): boolean {
	const [ready, setReady] = useState(isOpen);
	useEffect(() => {
		if (!isOpen) {
			setReady(false);
			return;
		}
		if (ready) return;
		const surface = narrowSheet ? null : surfaceRef.current;
		const settle = (): void => setReady(true);
		if (surface && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
			settle();
			return;
		}
		const onTransitionEnd = (event: TransitionEvent): void => {
			if (event.target === surface && event.propertyName === "transform") settle();
		};
		surface?.addEventListener("transitionend", onTransitionEnd);
		const timer = window.setTimeout(settle, DOCKED_CONTENT_FALLBACK_MS);
		return () => {
			surface?.removeEventListener("transitionend", onTransitionEnd);
			window.clearTimeout(timer);
		};
	}, [isOpen, narrowSheet, ready, surfaceRef]);
	return isOpen && ready;
}
