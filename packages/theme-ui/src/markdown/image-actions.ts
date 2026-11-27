import { useEffect, useRef, useState } from "react";
import type { MarkdownHost } from "./host";

export type ImageActionState = "copy" | "save" | "failed" | "copied" | null;

/**
 * 通过宿主复制 / 另存图片。
 *
 * `resetKey` 变化（换了一张图）时，上一张图迟到的结果必须丢掉，否则按钮会在一张新图上
 * 停在「已复制」。用代次计数而不是取消口令：操作本身没法中断，只需判断结果是否还属于当前这一代。
 */
export function useImageActions(host: MarkdownHost | null | undefined, url: string | undefined, resetKey: string) {
	const [action, setAction] = useState<ImageActionState>(null);
	const generation = useRef(0);
	// biome-ignore lint/correctness/useExhaustiveDependencies: 换图时让在途结果失效就是这个 effect 的全部作用。
	useEffect(
		() => () => {
			generation.current++;
		},
		[resetKey],
	);
	const run = async (kind: "copy" | "save") => {
		if (!host || !url) return;
		const current = generation.current;
		setAction(kind);
		try {
			await (kind === "copy" ? host.copyImage(url) : host.saveImage(url));
			if (current === generation.current) setAction(kind === "copy" ? "copied" : null);
		} catch {
			if (current === generation.current) setAction("failed");
		}
	};
	return { action, setAction, run, busy: action === "copy" || action === "save" };
}
