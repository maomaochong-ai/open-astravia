import { type RefObject, useEffect, useRef, useState } from "react";

const DEFAULT_ROOT_MARGIN = "240px";

/**
 * Reports whether the returned ref has ever been near the viewport. Media elements (especially
 * remote video metadata) stay unmounted until then so opening a large template does not create
 * or fetch media for nodes the user is not looking at. Environments without IntersectionObserver
 * (tests, jsdom) render eagerly.
 */
export function useNearViewport<T extends HTMLElement = HTMLDivElement>(
	rootMargin = DEFAULT_ROOT_MARGIN,
): [RefObject<T | null>, boolean] {
	const ref = useRef<T | null>(null);
	const [near, setNear] = useState(() => typeof IntersectionObserver === "undefined");

	useEffect(() => {
		if (near) return;
		const element = ref.current;
		if (!element) {
			setNear(true);
			return;
		}
		if (typeof IntersectionObserver === "undefined") {
			setNear(true);
			return;
		}
		const observer = new IntersectionObserver(
			(entries) => {
				if (entries.some((entry) => entry.isIntersecting)) {
					observer.disconnect();
					setNear(true);
				}
			},
			{ rootMargin },
		);
		observer.observe(element);
		return () => observer.disconnect();
	}, [near, rootMargin]);

	return [ref, near];
}
