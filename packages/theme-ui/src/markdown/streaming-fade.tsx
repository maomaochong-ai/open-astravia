import type { JSX, ReactNode } from "react";
import { useLayoutEffect, useRef } from "react";
import { getStreamingMotion } from "../shared/streaming-motion";
import type { HastElement, HastRoot, HastText } from "./nodes";

/**
 * 流式新文字的淡入。
 *
 * 放字只有约 10Hz：文字一次性全亮上屏像「闪出来」，按放字节奏分级变亮又像掉帧。这里给每次新放出的
 * 那段文字拆成几小段，依次错开平滑淡入，把一批字摊满整个放字间隔：React 仍只更新 10 次/秒，画面却每帧
 * 都在动。classic 动效（A/B 对照、掉帧时的退路）整批一起分 4 格变亮，见 shared/streaming-motion。
 *
 * 动画起点锁在「放出那一刻」的绝对时间上：尾块每次重渲染都可能重建这些 span，新建的动画会接着原进度
 * 播，而不是从 0 重播（那会让文字反复闪）。淡入结束后的放出记录会被丢弃，包裹随之撤掉。
 */

/**
 * 单段新文字的淡入时长。smooth 取得长：正在变亮的前沿拉到大半行宽，读起来是一行柔和地浮出来，
 * 而不是字一个个蹦出来。
 */
const FADE_MS = { smooth: 420, classic: 180 } as const;
/** 出字越快淡入越短：正在变亮的前沿保持约这么多字，否则快模型会有好几行字一直半透明，显得跟不上。 */
const FADE_FRONT_CHARS = 60;
const MIN_FADE_MS = 180;

/** 新文字的淡入时长；`ratePerMs` 为到达速率（字符/毫秒）。 */
export function streamingFadeMs(ratePerMs = 0): number {
	const motion = getStreamingMotion();
	if (motion === "classic" || ratePerMs <= 0) return FADE_MS[motion];
	return Math.round(Math.min(FADE_MS.smooth, Math.max(MIN_FADE_MS, FADE_FRONT_CHARS / ratePerMs)));
}
/** 一批新文字的淡入起点摊开在这么久之内，与放字间隔一致，前后两批首尾相接。 */
export const REVEAL_SPREAD_MS = 100;
const CHARS_PER_PIECE = 3;
const MAX_PIECES = 8;
export const STREAMING_FADE_TAG = "astravia-reveal";

/** 一次放出：显示文本从 `start` 长到 `end`（UTF-16 下标），发生在 `at`（performance.now 时间基）。 */
export interface StreamingReveal {
	readonly start: number;
	readonly end: number;
	readonly at: number;
	/** 淡入时长（毫秒），放出时定下，之后速率变化不改正在播的动画。 */
	readonly fadeMs: number;
}

/** 把一次放出拆成依次淡入的小段；`snap` 把切点对齐到词边界，不从单词中间切开。 */
export function staggerReveal(
	{ start, end, at, fadeMs }: StreamingReveal,
	snap: (index: number) => number = (index) => index,
): StreamingReveal[] {
	const count = Math.min(MAX_PIECES, Math.max(1, Math.ceil((end - start) / CHARS_PER_PIECE)));
	const pieces: StreamingReveal[] = [];
	let cursor = start;
	for (let index = 0; index < count && cursor < end; index++) {
		const target = index === count - 1 ? end : Math.min(end, snap(start + Math.round(((index + 1) * (end - start)) / count)));
		if (target <= cursor) continue;
		pieces.push({ start: cursor, end: target, at: at + (index * REVEAL_SPREAD_MS) / count, fadeMs });
		cursor = target;
	}
	return pieces;
}

/** 丢掉已经淡入完的放出记录。 */
export function pruneReveals(reveals: readonly StreamingReveal[], now: number): StreamingReveal[] {
	return reveals.filter((reveal) => now - reveal.at < reveal.fadeMs);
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
				.map((reveal) => ({ ...reveal, start: reveal.start - offset, end: reveal.end - offset }))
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
						properties: { dataRevealAt: String(reveal.at), dataFadeMs: String(reveal.fadeMs) },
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
	"data-fade-ms": fadeMs,
}: {
	children?: ReactNode;
	"data-reveal-at"?: string;
	"data-fade-ms"?: string;
}): JSX.Element {
	const ref = useRef<HTMLSpanElement>(null);
	useLayoutEffect(() => {
		const element = ref.current;
		const at = Number(revealAt);
		if (!element || !Number.isFinite(at) || typeof element.animate !== "function") return;
		const duration = Number(fadeMs) || streamingFadeMs();
		if (performance.now() - at >= duration || prefersReducedMotion()) return;
		const animation = element.animate([{ opacity: 0 }, { opacity: 1 }], {
			duration,
			easing: getStreamingMotion() === "smooth" ? "ease-out" : "steps(4, end)",
			fill: "backwards",
		});
		animation.startTime = at;
		return () => animation.cancel();
	}, [revealAt, fadeMs]);
	return (
		<span ref={ref} className="streaming-fade">
			{children}
		</span>
	);
}
