import { useRef } from "react";

/**
 * Local stand-in for React 19.2 `useEffectEvent` — the plugin runs on React 19.1.1,
 * which does not export it. The returned callback keeps a stable identity while always
 * reading the latest handler closure.
 */
export function useEvent<F extends (...args: never[]) => unknown>(handler: F): F {
	const handlerRef = useRef(handler);
	handlerRef.current = handler;
	const stableRef = useRef<F | null>(null);
	if (!stableRef.current) {
		stableRef.current = ((...args: Parameters<F>) => handlerRef.current(...args)) as F;
	}
	return stableRef.current;
}
