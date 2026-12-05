import type { HistoryEntry } from "@astravia/runtime-core";
import { vi } from "vitest";
import type { HistoryDelta } from "@/shared/history-delta";

/**
 * 把一份固定历史包成「全量」增量回包。
 *
 * 会话历史的同步入口是 `getHistorySince`（带游标），测试只关心「这次给我什么」，
 * 用这个函数把固定历史包成全量，避免每个 mock 都手写 mode / length / anchorEntryId。
 */
export function fullHistoryDelta(items: readonly HistoryEntry[]): HistoryDelta {
	const last = items.at(-1) as { entryId?: unknown } | undefined;
	const anchorEntryId = typeof last?.entryId === "string" ? last.entryId : null;
	return { mode: "full", items: [...items], length: items.length, anchorEntryId };
}

/** 增量回包：只带尾部新增的几条，游标推进到 `length`。 */
export function appendedHistoryDelta(items: readonly HistoryEntry[], length: number): HistoryDelta {
	const last = items.at(-1) as { entryId?: unknown } | undefined;
	const anchorEntryId = typeof last?.entryId === "string" ? last.entryId : null;
	return { mode: "delta", items: [...items], length, anchorEntryId };
}

/** 用一份可变历史造 `getHistorySince` mock：每次调用都读当前值并回全量。 */
export function historySourceMock(read: () => readonly HistoryEntry[]) {
	return vi.fn(async (_sessionId: string, _cursor: unknown) => fullHistoryDelta(read()));
}
