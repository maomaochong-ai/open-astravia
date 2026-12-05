import { useEffect, useState } from "react";

const REDUCED = "(prefers-reduced-motion: reduce)";

/**
 * 系统是否要求减少动态效果。
 * 首屏渲染时读一次，之后跟随切换——用户在系统设置里改完不用刷新页面。
 */
export function usePrefersReducedMotion(): boolean {
	const [reduced, setReduced] = useState(() => {
		if (typeof window === "undefined" || !window.matchMedia) return false;
		return window.matchMedia(REDUCED).matches;
	});

	useEffect(() => {
		if (typeof window === "undefined" || !window.matchMedia) return;
		const query = window.matchMedia(REDUCED);
		const onChange = () => setReduced(query.matches);
		query.addEventListener("change", onChange);
		return () => query.removeEventListener("change", onChange);
	}, []);

	return reduced;
}

export type AutoRotate = {
	/** 当前停在的序号，可直接喂给 `items[index]`。 */
	index: number;
	setIndex: (next: number) => void;
	/** 悬停或键盘聚焦时把自动轮播摁住，读的人不受打断。 */
	paused: boolean;
	setPaused: (next: boolean) => void;
	/** 自动轮播是否真的在跑：减少动效或只有一个条目时为 false。 */
	playing: boolean;
	/** 自动轮播的节拍，交给 CSS 画进度条用。 */
	dwell: number;
};

/**
 * 卡片组的自动轮播：到点往后走一格，走到末尾回到开头。
 *
 * 首屏用「自动切换」表达「这段面板一直在动」，但任何主动交互（焦点、悬停、
 * 点击）都要能停下来——所以节拍由 `paused` 控制，而不是写死一个 interval。
 */
export function useAutoRotate(count: number, dwell: number): AutoRotate {
	const [index, setIndex] = useState(0);
	const [paused, setPaused] = useState(false);
	const reduced = usePrefersReducedMotion();
	const playing = !reduced && !paused && count > 1;

	useEffect(() => {
		if (!playing) return;
		const timer = setTimeout(() => setIndex((prev) => (prev + 1) % count), dwell);
		return () => clearTimeout(timer);
	}, [playing, dwell, count, index]);

	// 条目变少时把序号收进合法范围，避免外部数据调整后读到 undefined
	useEffect(() => {
		if (index >= count) setIndex(0);
	}, [count, index]);

	return { index, setIndex, paused, setPaused, playing, dwell };
}

/**
 * 把「悬停/聚焦即暂停」打包成可直接铺在容器上的属性。
 * 用 focus capture 是为了键盘用户 Tab 到按钮上时也能停。
 */
export function pauseHandlers(rotate: AutoRotate) {
	return {
		onMouseEnter: () => rotate.setPaused(true),
		onMouseLeave: () => rotate.setPaused(false),
		onFocusCapture: () => rotate.setPaused(true),
		onBlurCapture: () => rotate.setPaused(false),
	};
}
