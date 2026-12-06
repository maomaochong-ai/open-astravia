import { useLayoutEffect } from "react";

/**
 * 侧栏切换的真实耗时埋点。
 *
 * 从点一下到看见内容之间隔着「路由提交 → 组件挂载 → 数据 IPC → 布局绘制」四段，
 * 只看代码分不清是哪一段慢。这里记下点击时刻，等新内容画出来后打一行日志，
 * 并带上这段窗口里主线程被长任务占住的时长：延迟来自渲染本身还是来自被抢占，一眼能分开。
 *
 * 只在开发构建里开启。正常使用不产生日志，也不装监听。
 */
const PREFIX = "[PERF-settings-tab]";

const ENABLED = import.meta.env.DEV;

/** 窗口被遮挡或挂着超过这个量级的帧间隔，就不是绘制慢，是 rAF 停发了。 */
const THROTTLED_MS = 5000;

interface PendingSwitch {
	readonly tab: string;
	readonly at: number;
}

let pending: PendingSwitch | null = null;

/** 侧栏把「用户点了哪个标签」记下来；没有这一步就只能从提交时刻开始算，丢掉点击到提交的等待。 */
export function markSettingsTabSwitch(tab: string): void {
	if (!ENABLED) return;
	if (typeof performance === "undefined") return;
	pending = { tab, at: performance.now() };
}

export interface LongTaskSample {
	readonly totalMs: number;
	readonly count: number;
}

/** 把一段时间窗口里的长任务按 Chromium 的定义合并：超过 50ms 的任务才计入，低于它的正常帧不算。 */
export function summarizeLongTasks(durations: readonly number[]): LongTaskSample {
	let totalMs = 0;
	let count = 0;
	for (const duration of durations) {
		if (!(duration >= 50)) continue;
		totalMs += duration;
		count += 1;
	}
	return { totalMs: Math.round(totalMs), count };
}

function watchLongTasks(): { stop: () => LongTaskSample } {
	const durations: number[] = [];
	if (typeof PerformanceObserver === "undefined") return { stop: () => summarizeLongTasks(durations) };
	const supported = PerformanceObserver.supportedEntryTypes ?? [];
	if (!supported.includes("longtask")) return { stop: () => summarizeLongTasks(durations) };

	let observer: PerformanceObserver | undefined;
	try {
		observer = new PerformanceObserver((list) => {
			for (const entry of list.getEntries()) durations.push(entry.duration);
		});
		observer.observe({ entryTypes: ["longtask"] });
	} catch {
		observer = undefined;
	}
	return {
		stop: () => {
			// 缓冲区里最后几条还没有投递，取一次留给下一轮。
			for (const entry of observer?.takeRecords() ?? []) durations.push(entry.duration);
			observer?.disconnect();
			return summarizeLongTasks(durations);
		},
	};
}

export interface SettingsTabPaintSample {
	readonly tab: string;
	/** 点击到新内容提交（挂载完成、DOM 已生成，但还没画到屏幕上）。 */
	readonly clickToCommitMs?: number;
	/** 提交到两帧之后：一帧等布局与样式，一帧等合成落地。 */
	readonly commitToPaintMs: number;
	readonly clickToPaintMs?: number;
	/** 窗口被遮挡时 rAF 会停发，两帧回来的间隔不再代表绘制耗时。 */
	readonly throttled?: boolean;
	readonly longTaskMs: number;
	readonly longTaskCount: number;
}

function round(value: number): number {
	return Math.round(value * 10) / 10;
}

export function formatSettingsTabPaint(sample: SettingsTabPaintSample): string {
	const fields: string[] = [`tab=${sample.tab}`];
	if (sample.clickToCommitMs !== undefined) fields.push(`clickToCommit=${round(sample.clickToCommitMs)}`);
	// 被节流时两帧间隔从秒到分钟都有可能，打出来只会误导；长任务那边仍然可信。
	fields.push(sample.throttled ? "commitToPaint=throttled" : `commitToPaint=${round(sample.commitToPaintMs)}`);
	if (sample.clickToPaintMs !== undefined) {
		fields.push(sample.throttled ? "clickToPaint=throttled" : `clickToPaint=${round(sample.clickToPaintMs)}`);
	}
	fields.push(`longTask=${sample.longTaskMs}ms/${sample.longTaskCount}`);
	return `${PREFIX} ${fields.join(" ")}`;
}

/** 新标签画出来之后打一行耗时；卸载或再次切换时丢弃没画完的取样。 */
export function useSettingsTabPaintTiming(tab: string): void {
	useLayoutEffect(() => {
		if (!ENABLED) return;
		if (typeof performance === "undefined") return;
		const clickAt = pending?.tab === tab ? pending.at : undefined;
		pending = null;
		const commitAt = performance.now();
		const longTasks = watchLongTasks();
		let secondFrame = 0;
		const firstFrame = requestAnimationFrame(() => {
			secondFrame = requestAnimationFrame(() => {
				const paintAt = performance.now();
				const sample = longTasks.stop();
				console.info(
					formatSettingsTabPaint({
						tab,
						clickToCommitMs: clickAt === undefined ? undefined : commitAt - clickAt,
						commitToPaintMs: paintAt - commitAt,
						clickToPaintMs: clickAt === undefined ? undefined : paintAt - clickAt,
						throttled: paintAt - commitAt > THROTTLED_MS,
						longTaskMs: sample.totalMs,
						longTaskCount: sample.count,
					}),
				);
			});
		});
		return () => {
			cancelAnimationFrame(firstFrame);
			if (secondFrame) cancelAnimationFrame(secondFrame);
			longTasks.stop();
		};
	}, [tab]);
}
