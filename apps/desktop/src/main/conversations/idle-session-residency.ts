/**
 * 交互式会话在主进程的驻留策略。
 *
 * 打开过的 Runtime 默认会一直留在 RuntimeHost 里，切走也不释放。这里只约束
 * **空闲**交互式会话的数量：正在跑的会话全部保留，最近用过的空闲会话保留一
 * 段热窗口，方便立刻切回去；更早的空闲会话走已有 dispose 路径，再打开时
 * 仍由 session.create 恢复。
 *
 * 不回收正在跑的会话，也不在每次切换时立刻 dispose，避免打断后台回合或打回
 * 已有会话的热恢复。
 *
 * 热窗口按「重新打开要重新装配 Agent」的成本定：命中的会话 create 只要 0.2–1ms，
 * 未命中要重建 Agent 实例与 MCP 连接，主进程 creation trace 实测 7s–24s。用户在
 * 多个会话间来回点是很常见的操作，所以热窗口要盖住这种来回切换，而不是只剩最近
 * 三次。代价是这些会话的 Runtime 会一直在内存里，超出窗口的仍会照常释放。
 */
export const IDLE_RESIDENT_SESSION_LIMIT = 8;
/** 非当前查看的空闲交互式会话驻留上限时间，超过后自动释放主进程会话内存。 */
export const IDLE_RESIDENT_SESSION_TTL_MS = 15 * 60_000;

export interface InteractiveSessionResidency {
	readonly sessionId: string;
	readonly lastUsedAt: number;
	readonly running: boolean;
}

export interface IdleSessionEvictionOptions {
	/** 超过该毫秒数未活动的空闲会话一并淘汰（不含 running 与 protectedIds）。 */
	readonly maxIdleMs?: number;
	/** 当前时间戳（毫秒），与 maxIdleMs 搭配使用。 */
	readonly nowMs?: number;
	/** 当前仍由可见渲染进程订阅展示的会话，TTL 淘汰时跳过；数量上限与显式排空不受影响。 */
	readonly protectedIds?: ReadonlySet<string>;
}

export function selectIdleSessionsToEvict(
	sessions: readonly InteractiveSessionResidency[],
	idleLimit: number = IDLE_RESIDENT_SESSION_LIMIT,
): string[] {
	if (idleLimit < 0) throw new Error("idle session residency limit must be >= 0");
	const idle = sessions.filter((session) => !session.running);
	if (idle.length <= idleLimit) return [];
	return [...idle]
		.sort((left, right) => {
			const byRecency = right.lastUsedAt - left.lastUsedAt;
			if (byRecency !== 0) return byRecency;
			return left.sessionId.localeCompare(right.sessionId);
		})
		.slice(idleLimit)
		.map((session) => session.sessionId);
}

export class InteractiveSessionResidencyTracker {
	private readonly lastUsedAt = new Map<string, number>();
	private readonly lastTouchedAtMs = new Map<string, number>();
	private nextUsedAt = 0;

	constructor(private readonly now: () => number = Date.now) {}

	touch(sessionId: string, at?: number): void {
		let value: number;
		if (at === undefined) {
			this.nextUsedAt += 1;
			value = this.nextUsedAt;
		} else {
			value = at;
			if (value >= this.nextUsedAt) this.nextUsedAt = value;
		}
		this.lastUsedAt.set(sessionId, value);
		this.lastTouchedAtMs.set(sessionId, this.now());
	}

	/** 重新开始空闲计时，不改变最近使用顺序：会话没人用，但还有后台工作，暂时不能释放。 */
	deferExpiry(sessionId: string): void {
		if (this.lastTouchedAtMs.has(sessionId)) this.lastTouchedAtMs.set(sessionId, this.now());
	}

	forget(sessionId: string): void {
		this.lastUsedAt.delete(sessionId);
		this.lastTouchedAtMs.delete(sessionId);
	}

	has(sessionId: string): boolean {
		return this.lastUsedAt.has(sessionId);
	}

	trackedIds(): string[] {
		return [...this.lastUsedAt.keys()];
	}

	idsToEvict(
		runningIds: ReadonlySet<string>,
		idleLimit: number = IDLE_RESIDENT_SESSION_LIMIT,
		options?: IdleSessionEvictionOptions,
	): string[] {
		const evicted = new Set(selectIdleSessionsToEvict(this.snapshot(runningIds), idleLimit));
		const maxIdleMs = options?.maxIdleMs;
		if (maxIdleMs !== undefined && maxIdleMs >= 0) {
			const nowMs = options?.nowMs ?? this.now();
			const protectedIds = options?.protectedIds;
			for (const [sessionId, touchedAt] of this.lastTouchedAtMs) {
				if (runningIds.has(sessionId) || protectedIds?.has(sessionId)) continue;
				if (nowMs - touchedAt >= maxIdleMs) evicted.add(sessionId);
			}
		}
		return [...evicted];
	}

	/** 返回最早到达空闲 TTL 的剩余毫秒数；没有可按 TTL 淘汰的会话时返回 undefined。 */
	nextExpiryDelayMs(
		runningIds: ReadonlySet<string>,
		ttlMs: number,
		options?: Pick<IdleSessionEvictionOptions, "nowMs" | "protectedIds">,
	): number | undefined {
		if (ttlMs < 0) return undefined;
		const nowMs = options?.nowMs ?? this.now();
		const protectedIds = options?.protectedIds;
		let earliest: number | undefined;
		for (const [sessionId, touchedAt] of this.lastTouchedAtMs) {
			if (runningIds.has(sessionId) || protectedIds?.has(sessionId)) continue;
			const remaining = Math.max(0, touchedAt + ttlMs - nowMs);
			if (earliest === undefined || remaining < earliest) earliest = remaining;
		}
		return earliest;
	}

	private snapshot(runningIds: ReadonlySet<string>): InteractiveSessionResidency[] {
		return [...this.lastUsedAt.entries()].map(([sessionId, lastUsedAt]) => ({
			sessionId,
			lastUsedAt,
			running: runningIds.has(sessionId),
		}));
	}
}

export function collectRunningInteractiveSessionIds(
	trackedIds: readonly string[],
	getSessionPath: (sessionId: string) => string | undefined,
	runningPaths: readonly string[],
): Set<string> {
	const running = new Set(runningPaths);
	const ids = new Set<string>();
	for (const sessionId of trackedIds) {
		const sessionPath = getSessionPath(sessionId);
		if (sessionPath && running.has(sessionPath)) ids.add(sessionId);
	}
	return ids;
}

export async function reconcileIdleInteractiveSessions(input: {
	readonly tracker: InteractiveSessionResidencyTracker;
	readonly runningIds: ReadonlySet<string>;
	readonly dispose: (sessionId: string) => Promise<void>;
	/** 释放前最后确认：会话仍有后台命令、子代理等工作时返回 true，本次跳过并重新计时。 */
	readonly isBusy?: (sessionId: string) => Promise<boolean>;
	readonly idleLimit?: number;
	readonly maxIdleMs?: number;
	readonly nowMs?: number;
	readonly protectedIds?: ReadonlySet<string>;
	readonly onDisposeError?: (sessionId: string, error: unknown) => void;
}): Promise<readonly string[]> {
	const evicted: string[] = [];
	const candidates = input.tracker.idsToEvict(input.runningIds, input.idleLimit, {
		maxIdleMs: input.maxIdleMs,
		nowMs: input.nowMs,
		protectedIds: input.protectedIds,
	});
	for (const sessionId of candidates) {
		try {
			if (await input.isBusy?.(sessionId)) {
				input.tracker.deferExpiry(sessionId);
				continue;
			}
			await input.dispose(sessionId);
			evicted.push(sessionId);
		} catch (error) {
			input.onDisposeError?.(sessionId, error);
		}
	}
	return evicted;
}
