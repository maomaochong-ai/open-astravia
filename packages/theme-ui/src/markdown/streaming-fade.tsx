import type { JSX, ReactNode } from "react";
import { useLayoutEffect, useRef } from "react";
import type { HastElement, HastRoot, HastText } from "./nodes";

/**
 * 流式新文字的淡入。
 *
 * 放字只有约 10Hz：文字一次性全亮上屏像「闪出来」，按放字节奏分级变亮又像掉帧。这里给每次新放出的
 * 那段文字挂一段平滑的 opacity 淡入，由合成器按屏幕刷新率插值。实测（M4，毛玻璃开关均测）：平滑
 * 淡入与 30fps 分格淡入的 WindowServer 开销几乎相同，只比直接上屏多约 7 个百分点，且只在有字流出时发生。
 *
 * 动画起点锁在「放出那一刻」的绝对时间上：尾块每次重渲染都可能重建这些 span，新建的动画会接着原进度
 * 播，而不是从 0 重播（那会让文字反复闪）。淡入结束后的放出记录会被丢弃，包裹随之撤掉。
 */

/** 单段新文字的淡入时长。 */
export const STREAMING_FADE_MS = 220;
const FADE_EASING = "cubic-bezier(0.2, 0, 0, 1)";
export const STREAMING_FADE_TAG = "astravia-reveal";

/** 一次放出：显示文本从 `start` 长到 `end`（UTF-16 下标），发生在 `at`（performance.now 时间基）。 */
export interface StreamingReveal {
	readonly start: number;
	readonly end: number;
	readonly at: number;
}

/** 丢掉已经淡入完的放出记录。 */
export function pruneReveals(reveals: readonly StreamingReveal[], now: number): StreamingReveal[] {
	return reveals.filter((reveal) => now - reveal.at < STREAMING_FADE_MS);
}

function isLiteralTag(tag: string): boolean {
	// 代码、表格、SVG 预览由各自组件按原文渲染，不能拆开包裹。
	return tag === "code" || tag === "pre" || tag === "table" || tag === "astravia-svg";
}

/**
 * 把仍在淡入期的放出区间包成 `<astravia-reveal data-reveal-at>`。区间是文档源码坐标，按 hast 文本节点的
 * position 对齐；节点源码长度与文字长度不一致（转义、实体）时整段按其末尾归属，不做逐字映射。
 * `offset` 是本文档在整段显示文本中的起始下标（尾块前面还有已冻结的块）。
 */
export function rehypeStreamingFade(reveals: readonly StreamingReveal[], offset: number) {
	return () =>
		(tree: HastRoot): void => {
			if (reveals.length === 0) return;
			const local = reveals
				.map((reveal) => ({ start: reveal.start - offset, end: reveal.end - offset, at: reveal.at }))
				.filter((reveal) => reveal.end > 0);
			if (local.length === 0) return;
			const firstStart = Math.max(0, Math.min(...local.map((reveal) => reveal.start)));

			const split = (node: HastText): Array<HastText | HastElement> | null => {
				const start = node.position?.start.offset;
				const end = node.position?.end.offset;
				if (start === undefined || end === undefined || end <= firstStart) return null;
				const value = node.value;
				const exact = value.length === end - start;
				const pieces: Array<HastText | HastElement> = [];
				let cursor = 0;
				for (const reveal of local) {
					let from: number;
					let to: number;
					if (exact) {
						from = Math.max(0, reveal.start - start);
						to = Math.min(value.length, reveal.end - start);
					} else {
						const owns = end > reveal.start && end <= reveal.end;
						from = 0;
						to = owns ? value.length : 0;
					}
					const pieceStart = Math.max(cursor, from);
					if (to <= pieceStart) continue;
					if (pieceStart > cursor) pieces.push({ type: "text", value: value.slice(cursor, pieceStart) } as HastText);
					pieces.push({
						type: "element",
						tagName: STREAMING_FADE_TAG,
						properties: { dataRevealAt: String(reveal.at) },
						children: [{ type: "text", value: value.slice(pieceStart, to) } as HastText],
					} as HastElement);
					cursor = to;
				}
				if (pieces.length === 0) return null;
				if (cursor < value.length) pieces.push({ type: "text", value: value.slice(cursor) } as HastText);
				return pieces;
			};

			const visit = (node: HastRoot | HastElement): void => {
				const next: Array<(typeof node.children)[number]> = [];
				let changed = false;
				for (const child of node.children) {
					if (child.type === "text") {
						const pieces = split(child as HastText);
						if (pieces) {
							next.push(...(pieces as typeof next));
							changed = true;
							continue;
						}
					} else if (child.type === "element" && !isLiteralTag(child.tagName)) {
						visit(child);
					}
					next.push(child);
				}
				if (changed) node.children = next as typeof node.children;
			};
			visit(tree);
		};
}

function prefersReducedMotion(): boolean {
	return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** 正在淡入的一段文字。起点锁在放出时刻，重建也不会重播。 */
export function StreamingFadeSpan({
	children,
	"data-reveal-at": revealAt,
}: {
	children?: ReactNode;
	"data-reveal-at"?: string;
}): JSX.Element {
	const ref = useRef<HTMLSpanElement>(null);
	useLayoutEffect(() => {
		const element = ref.current;
		const at = Number(revealAt);
		if (!element || !Number.isFinite(at) || typeof element.animate !== "function") return;
		if (performance.now() - at >= STREAMING_FADE_MS || prefersReducedMotion()) return;
		const animation = element.animate([{ opacity: 0 }, { opacity: 1 }], {
			duration: STREAMING_FADE_MS,
			easing: FADE_EASING,
			fill: "backwards",
		});
		animation.startTime = at;
		return () => animation.cancel();
	}, [revealAt]);
	return (
		<span ref={ref} className="streaming-fade">
			{children}
		</span>
	);
}
