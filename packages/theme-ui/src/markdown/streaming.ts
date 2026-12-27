import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { getStreamingMotion, watchStreamingFrames } from "../shared/streaming-motion";
import { pruneReveals, REVEAL_SPREAD_MS, type StreamingReveal, staggerReveal, streamingFadeMs } from "./streaming-fade";
import {
	DEFAULT_RATE_PER_MS,
	planReveal,
	REVEAL_TICK_MS,
	STREAMING_STALL_FLUSH_MS,
	snapToTokenBoundary,
} from "./streaming-reveal";

/**
 * 逐字 reveal 的长度上限。超过这个长度（上下文压缩摘要能到 20k–72k 字符）不再逐字推进：
 * reveal 每 100ms 推进一次就等于把整篇 markdown 重新解析、重新提交一次，长文本压缩卡片
 * 在这条路径上会把渲染推成嵌套更新循环（React error #185，Maximum update depth exceeded）。
 * 旁路后仍然走快照节流，长文本按帧到达而不是逐字浮现。
 */
export const STREAM_ANIMATE_MAX_CHARS = 12_000;

/** 这段尾块是否走逐字 reveal：流式中，且文本没超过上限。 */
export function shouldRevealStreamingTail(text: string, isStreamingTail: boolean): boolean {
	return isStreamingTail && text.length <= STREAM_ANIMATE_MAX_CHARS;
}

/** 超过这个长度先按 200ms 节流，再超过大阈值放宽到 400ms。 */
export const STREAM_RENDER_INTERVAL_SMALL_CHARS = 12_000;
export const STREAM_RENDER_INTERVAL_LARGE_CHARS = 50_000;

/**
 * 流式渲染的节流间隔。
 *
 * 只看尾块长度不工作：尾块是“最后一个空行之后的部分”，写一段就归零、写完一段又长回来，所以它大多时候很小，
 * 间隔实际几乎一直是 0——拿一份真实的 52k 压缩摘要模拟 130 次增量，旧规则只有 14 次开了节流，其余 89% 仍是无节流的整篇解析，
 * 正是 #185 需要的压力。整体长度在流式期间只增不减，用它兜底后间隔一旦抬上去就不再落回；
 * 短回复（整体也不长）仍然即时渲染，保持逐字手感。
 */
export function resolveStreamRenderInterval(streamLength: number, tailLength: number): number {
	const longest = Math.max(streamLength, tailLength);
	if (longest >= STREAM_RENDER_INTERVAL_LARGE_CHARS) return 400;
	if (longest >= STREAM_RENDER_INTERVAL_SMALL_CHARS) return 200;
	return 0;
}

function clearTimeoutRef(ref: { current: number | null }): void {
	if (ref.current !== null) {
		window.clearTimeout(ref.current);
		ref.current = null;
	}
}

/** 不超过这么多字算短回复。 */
const BRIEF_TEXT_CHARS = 40;

/** 到达速率的采样窗口：只看最近这么久。 */
const RATE_WINDOW_MS = 1500;

interface ArrivalSample {
	readonly at: number;
	readonly length: number;
}

/** 最近窗口内的到达速率（字符/毫秒）；样本不够时用默认值。 */
function estimateRate(samples: readonly ArrivalSample[], now: number): number {
	const first = samples.find((sample) => now - sample.at <= RATE_WINDOW_MS) ?? samples[0];
	const last = samples.at(-1);
	if (!first || !last || last.at - first.at < 50 || last.length <= first.length) return DEFAULT_RATE_PER_MS;
	return (last.length - first.length) / (last.at - first.at);
}

export interface StreamingDisplay {
	readonly text: string;
	/** 仍在淡入期的放出区间，供尾块给新文字挂淡入（见 streaming-fade）。 */
	readonly reveals: readonly StreamingReveal[];
}

const NO_REVEALS: readonly StreamingReveal[] = [];

/**
 * 流式尾块：把显示文本匀速追向宿主文本（节奏见 streaming-reveal），并记下每次放出的区间与时刻，
 * 让新文字平滑淡入（streaming-fade）。
 * 放出由 `text` 变化（宿主约每 40ms 一次的增量刷新）驱动，在布局效果里同步更新，与那次渲染落在同一帧；
 * 没有新文本时由约 32ms 的兜底 tick 收尾。尾部未写完的词、未闭合的行内语法先扣着；流结束后一次放完。
 *
 * 从未作为尾块流式过的实例（历史消息、产品故事等由宿主自己驱动逐字的场景）直接镜像 `text`，不淡入。
 */
export function useStreamingDisplayText(text: string, active: boolean): StreamingDisplay {
	const [display, setDisplay] = useState<StreamingDisplay>(() => ({ text: active ? "" : text, reveals: NO_REVEALS }));
	const displayRef = useRef(active ? "" : text);
	const targetRef = useRef(text);
	const activeRef = useRef(active);
	const streamedRef = useRef(active);
	const samplesRef = useRef<ArrivalSample[]>([]);
	/** 显示文本上次实际推进的时间：扣留、等词写完期间预算按它累计，闭合后能一次放出整段。 */
	const lastAdvanceAtRef = useRef(0);
	const lastArrivalAtRef = useRef(0);
	/** 扣留开始的时间；null 表示当前没有扣留。 */
	const heldSinceRef = useRef<number | null>(null);
	const tickTimerRef = useRef<number | null>(null);
	/** 最后一段淡入结束后撤掉包裹，让尾块回到纯文本节点。 */
	const fadeClearTimerRef = useRef<number | null>(null);

	const reveal = useCallback(function reveal(): void {
		clearTimeoutRef(tickTimerRef);
		const now = Date.now();
		const target = targetRef.current;
		const shown = displayRef.current.length;
		const final = !activeRef.current;
		const stalled = !final && now - lastArrivalAtRef.current >= STREAMING_STALL_FLUSH_MS;
		const ratePerMs = estimateRate(samplesRef.current, now);
		const step = planReveal({
			text: target,
			revealed: shown,
			final,
			ratePerMs,
			elapsedMs: lastAdvanceAtRef.current ? now - lastAdvanceAtRef.current : REVEAL_TICK_MS,
			stalled,
			heldMs: heldSinceRef.current === null ? 0 : now - heldSinceRef.current,
		});
		if (step?.held) heldSinceRef.current ??= now;
		else heldSinceRef.current = null;
		if (step && step.end > shown) {
			const next = target.slice(0, step.end);
			displayRef.current = next;
			const at = performance.now();
			// 几个字的回复和最后一批字没有后续要衔接，用最短的淡入，不拖沓。
			const brief = final || target.length <= BRIEF_TEXT_CHARS;
			const fadeMs = streamingFadeMs(brief ? Number.POSITIVE_INFINITY : ratePerMs);
			const batch = { start: shown, end: next.length, at, fadeMs };
			const added =
				getStreamingMotion() === "smooth"
					? staggerReveal(batch, (index) => snapToTokenBoundary(next, index))
					: [batch];
			setDisplay((current) => ({
				text: next,
				reveals: [...pruneReveals(current.reveals, at), ...added],
			}));
			clearTimeoutRef(fadeClearTimerRef);
			fadeClearTimerRef.current = window.setTimeout(() => {
				fadeClearTimerRef.current = null;
				// 计时从最后一次放出算起，按最长的淡入等，到点时所有记录都已淡入完。
				setDisplay((current) =>
					current.reveals.length === 0 ? current : { text: current.text, reveals: NO_REVEALS },
				);
			}, streamingFadeMs() + REVEAL_SPREAD_MS);
			lastAdvanceAtRef.current = now;
		}
		if (displayRef.current.length >= target.length) lastAdvanceAtRef.current = now;
		if (displayRef.current.length < target.length) {
			tickTimerRef.current = window.setTimeout(reveal, REVEAL_TICK_MS);
		} else if (final) {
			// 流已结束且已放完：之后的文本变化直接镜像。
			streamedRef.current = false;
		}
	}, []);

	useEffect(() => (active ? watchStreamingFrames() : undefined), [active]);

	useEffect(
		() => () => {
			clearTimeoutRef(tickTimerRef);
			clearTimeoutRef(fadeClearTimerRef);
		},
		[],
	);

	// 用布局效果：放出后的 setState 会在浏览器绘制前同步重渲染，与宿主那次增量刷新落在同一帧。
	useLayoutEffect(() => {
		const textChanged = targetRef.current !== text;
		const wasActive = activeRef.current;
		targetRef.current = text;
		activeRef.current = active;
		if (active) streamedRef.current = true;

		const shown = displayRef.current;
		// 镜像态不写显示文本的 state，切回逐字 reveal 时先把 state 对齐到已放出文本，
		// 否则这一帧会渲染一份旧副本。只在切换这一次提交，不是每个增量。
		if (active && !wasActive) setDisplay({ text: displayRef.current, reveals: NO_REVEALS });
		if (!streamedRef.current || !text.startsWith(shown)) {
			// 从未流式过，或宿主改写了已显示内容（不是追加）：直接对齐，不做节奏。
			clearTimeoutRef(tickTimerRef);
			clearTimeoutRef(fadeClearTimerRef);
			samplesRef.current = [];
			heldSinceRef.current = null;
			displayRef.current = text;
			// 镜像态不提交 state：显示文本由渲染从 text 派生，这里再提交一份只会让同一屏渲染两次，
			// 正是把嵌套更新计数推向 React #185 的形态（长摘要能到 72k 字符）。
			if (active) setDisplay({ text, reveals: NO_REVEALS });
			streamedRef.current = active;
			return;
		}

		const now = Date.now();
		if (textChanged || lastArrivalAtRef.current === 0) {
			lastArrivalAtRef.current = now;
			const samples = samplesRef.current.filter((sample) => now - sample.at <= RATE_WINDOW_MS);
			samples.push({ at: now, length: text.length });
			samplesRef.current = samples;
		}
		reveal();
	}, [text, active, reveal]);

	// 镜像态（不逐字 reveal）由宿主文本直接派生：此时布局相不再推进副本，读 state 会滞后一帧。
	if (!active) return { text, reveals: NO_REVEALS };
	return display;
}
