import { useEffect, useRef, useState } from "react";

export interface PatchState {
	/** Null until the first load finishes; a reload keeps the old text until the new one arrives. */
	patch: string | null;
	error: string | null;
}

/**
 * Load a file's diff once it is `enabled` (scrolled near, or picked), and again
 * whenever `load` changes. Keep `load` stable: its identity is what names the
 * version being shown.
 */
export function usePatch(load: () => Promise<string>, enabled: boolean): PatchState {
	const [state, setState] = useState<PatchState>({ patch: null, error: null });
	const requested = useRef<(() => Promise<string>) | null>(null);

	useEffect(() => {
		if (!enabled || requested.current === load) return;
		requested.current = load;
		load()
			.then((patch) => {
				// 只认最近一次请求：重叠的加载会乱序返回。
				if (requested.current === load) setState({ patch, error: null });
			})
			.catch((err: unknown) => {
				if (requested.current === load) setState({ patch: null, error: err instanceof Error ? err.message : String(err) });
			});
	}, [load, enabled]);

	return state;
}
