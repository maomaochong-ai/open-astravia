import { useSyncExternalStore } from "react";

/**
 * 会话流动效的唯一开关。
 *
 * - `smooth`：新字按小段错开淡入，工具标题、状态、新行与折叠都有过渡。
 * - `classic`：旧效果，整批步进淡入、工具状态直接切换。用于 A/B 对比，也是掉帧时的退路。
 *
 * 显式指定（A/B）优先；没有指定时默认 smooth，持续掉帧才退回 classic。
 */
export type StreamingMotion = "smooth" | "classic";

/** 单帧超过这么久算卡（30Hz 屏与虚拟机的正常帧间隔约 33ms，不能算）。 */
const SLOW_FRAME_MS = 50;
/** 超过这么久是窗口被遮住或系统挂起，不是掉帧。 */
const SUSPENDED_FRAME_MS = 1000;
const WINDOW_MS = 2000;
/** 一个窗口里卡住的时间占比超过它就算坏窗口。 */
const SLOW_TIME_RATIO = 0.25;
/** 连续这么多个坏窗口才降级，偶发的一次停顿不算。 */
const BAD_WINDOWS_TO_DEGRADE = 2;
/** 降级后隔这么久再试一次平滑效果：负载往往只是暂时的。 */
const DEGRADE_MS = 5 * 60 * 1000;

let override: StreamingMotion | null = null;
let degradedUntil = 0;
let current: StreamingMotion = "smooth";
const listeners = new Set<() => void>();

function refresh(): void {
	const next = override ?? (degradedUntil > 0 ? "classic" : "smooth");
	if (next === current) return;
	current = next;
	for (const listener of listeners) listener();
}

export function getStreamingMotion(): StreamingMotion {
	return current;
}

/** 是否被 A/B 开关显式固定（区别于掉帧后的自动降级）。 */
export function isStreamingMotionForced(): boolean {
	return override !== null;
}

/** A/B 对比用：固定为某一种效果；`null` 恢复自动。 */
export function setStreamingMotionOverride(motion: StreamingMotion | null): void {
	override = motion;
	degradedUntil = 0;
	refresh();
}

function subscribe(listener: () => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function useStreamingMotion(): StreamingMotion {
	return useSyncExternalStore(subscribe, getStreamingMotion, getStreamingMotion);
}

export interface FrameMonitor {
	/** 喂入一次帧间隔；返回 true 表示已持续掉帧，该降级了。 */
	readonly push: (gapMs: number) => boolean;
}

export function createFrameMonitor(): FrameMonitor {
	let total = 0;
	let slow = 0;
	let badWindows = 0;
	return {
		push(gapMs) {
			if (gapMs <= 0 || gapMs >= SUSPENDED_FRAME_MS) return false;
			total += gapMs;
			if (gapMs > SLOW_FRAME_MS) slow += gapMs;
			if (total < WINDOW_MS) return false;
			badWindows = slow / total > SLOW_TIME_RATIO ? badWindows + 1 : 0;
			total = 0;
			slow = 0;
			return badWindows >= BAD_WINDOWS_TO_DEGRADE;
		},
	};
}

let watchers = 0;
let frame = 0;

function startMonitor(): void {
	const monitor = createFrameMonitor();
	let last = 0;
	const tick = (now: number): void => {
		frame = 0;
		if (watchers === 0 || override !== null || degradedUntil > 0) return;
		if (last > 0 && monitor.push(now - last)) {
			degradedUntil = Date.now() + DEGRADE_MS;
			refresh();
			return;
		}
		last = now;
		frame = requestAnimationFrame(tick);
	};
	frame = requestAnimationFrame(tick);
}

/** 流式出字期间调用：监测掉帧，必要时自动退回 classic。返回停止函数。 */
export function watchStreamingFrames(): () => void {
	if (typeof requestAnimationFrame !== "function") return () => {};
	watchers += 1;
	if (degradedUntil > 0 && Date.now() >= degradedUntil) {
		degradedUntil = 0;
		refresh();
	}
	if (frame === 0 && override === null && degradedUntil === 0) startMonitor();
	return () => {
		watchers -= 1;
		if (watchers > 0 || frame === 0) return;
		cancelAnimationFrame(frame);
		frame = 0;
	};
}

function prefersReducedMotion(): boolean {
	return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** 播一次过渡；classic、减少动态效果或不支持 Web Animations 时返回 null，元素直接停在最终状态。 */
export function playTransition(
	element: Element | null,
	keyframes: Keyframe[],
	options: KeyframeAnimationOptions,
): Animation | null {
	if (!element || current !== "smooth" || typeof element.animate !== "function" || prefersReducedMotion()) return null;
	return element.animate(keyframes, options);
}
