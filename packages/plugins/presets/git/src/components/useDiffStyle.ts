import { useCallback, useState } from "react";

export type DiffStyle = "unified" | "split";

/** 记住上次选择的 diff 版式，各视图、各会话保持一致。 */
const DIFF_STYLE_KEY = "astravia-git-diff-style";

export function useDiffStyle(): [DiffStyle, () => void] {
	const [style, setStyle] = useState<DiffStyle>(() => {
		try {
			return localStorage.getItem(DIFF_STYLE_KEY) === "split" ? "split" : "unified";
		} catch {
			return "unified";
		}
	});
	const toggle = useCallback(() => {
		const next: DiffStyle = style === "unified" ? "split" : "unified";
		setStyle(next);
		try {
			localStorage.setItem(DIFF_STYLE_KEY, next);
		} catch {}
	}, [style]);
	return [style, toggle];
}
