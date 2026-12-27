import { useCallback, useState } from "react";
import type { ListMode } from "../git/fileTree";

/** 记住上次选择的列表样子，本轮、变更、历史三处保持一致。 */
const LIST_MODE_KEY = "astravia-git-commit-view-mode";

export function useListMode(): [ListMode, () => void] {
	const [mode, setMode] = useState<ListMode>(() => {
		try {
			return localStorage.getItem(LIST_MODE_KEY) === "tree" ? "tree" : "flat";
		} catch {
			return "flat";
		}
	});
	const toggle = useCallback(() => {
		const next: ListMode = mode === "tree" ? "flat" : "tree";
		setMode(next);
		try {
			localStorage.setItem(LIST_MODE_KEY, next);
		} catch {}
	}, [mode]);
	return [mode, toggle];
}
