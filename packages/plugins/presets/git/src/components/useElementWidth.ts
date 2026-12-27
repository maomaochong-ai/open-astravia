import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Width of an element, tracked through a callback ref rather than a mount
 * effect: the measured element may only appear later (a list that starts empty),
 * and an effect that ran once against a null ref would never measure it.
 */
export function useElementWidth(): [(el: HTMLElement | null) => void, number] {
	const [width, setWidth] = useState(0);
	const observerRef = useRef<ResizeObserver | null>(null);
	const ref = useCallback((el: HTMLElement | null) => {
		observerRef.current?.disconnect();
		observerRef.current = null;
		if (!el) return;
		setWidth(el.getBoundingClientRect().width);
		const observer = new ResizeObserver((items) => {
			for (const item of items) setWidth(item.contentRect.width);
		});
		observer.observe(el);
		observerRef.current = observer;
	}, []);
	useEffect(() => () => observerRef.current?.disconnect(), []);
	return [ref, width];
}
