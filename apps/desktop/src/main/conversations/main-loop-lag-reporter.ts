/**
 * 主线程阻塞日志的聚合器。
 *
 * 会话流式输出期间，探针每 1–2 秒就会命中一次阻塞，一天上万条；这些行占掉主日志六成，
 * 既是同步写盘的负担，也让人读不出「哪一段时间最糟」。改成按窗口聚合成一条：
 * 次数、最长一次、累计时长和被归因的阶段分布都在里面，噪声从每天上千行降到几十行。
 */
export interface LoopLagWindow {
	readonly count: number;
	readonly maxMs: number;
	readonly totalMs: number;
	/** 各阶段出现的次数；无标签的记为 `unlabeled`。 */
	readonly phases: Readonly<Record<string, number>>;
}

export interface LoopLagReporterOptions {
	readonly windowMs?: number;
	readonly onWindow: (window: LoopLagWindow) => void;
}

export interface LoopLagReporter {
	record(lagMs: number, tag: string | undefined): void;
	/** 立刻吐出当前窗口（退出前调用，避免丢掉最后一段）。 */
	flush(): void;
	dispose(): void;
}

const DEFAULT_WINDOW_MS = 10_000;

export function createLoopLagReporter(options: LoopLagReporterOptions): LoopLagReporter {
	const windowMs = options.windowMs ?? DEFAULT_WINDOW_MS;
	let count = 0;
	let maxMs = 0;
	let totalMs = 0;
	let phases = new Map<string, number>();
	let flushTimer: ReturnType<typeof setTimeout> | undefined;

	const emit = (): void => {
		if (flushTimer !== undefined) {
			clearTimeout(flushTimer);
			flushTimer = undefined;
		}
		if (count === 0) return;
		const summary: LoopLagWindow = {
			count,
			maxMs: Math.round(maxMs),
			totalMs: Math.round(totalMs),
			phases: Object.fromEntries(phases),
		};
		count = 0;
		maxMs = 0;
		totalMs = 0;
		phases = new Map();
		options.onWindow(summary);
	};

	return {
		record(lagMs: number, tag: string | undefined): void {
			count += 1;
			totalMs += lagMs;
			maxMs = Math.max(maxMs, lagMs);
			const key = tag ?? "unlabeled";
			phases.set(key, (phases.get(key) ?? 0) + 1);
			if (flushTimer !== undefined) return;
			// 窗口不清零也没关系：只在有事件时排一个定时器，安静下来就不会占用主线程。
			flushTimer = setTimeout(emit, windowMs);
			flushTimer.unref?.();
		},
		flush(): void {
			emit();
		},
		dispose(): void {
			emit();
		},
	};
}
