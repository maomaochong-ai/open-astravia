import type { HistoryEntry } from "@astravia/runtime-core";

/**
 * 增量同步会话历史用的游标：客户端已经看到了多少条、最后一条的 id 是什么。
 *
 * 为什么需要两个字段：只给长度无法判断「同一长度的内容被改写过」（分支切换、编辑重发都会
 * 改同一段），只给 id 无法定位切点。合起来才能既省传输又不漏改。
 */
export interface HistoryCursor {
	readonly length: number;
	readonly anchorEntryId: string | null;
}

export type HistoryDelta =
	/** 历史没变：客户端什么都不用做。 */
	| { readonly mode: "unchanged"; readonly length: number; readonly anchorEntryId: string | null }
	/** 只在尾部追加了内容：`items` 是新增的那几条。 */
	| {
			readonly mode: "delta";
			readonly items: HistoryEntry[];
			readonly length: number;
			readonly anchorEntryId: string | null;
	  }
	/** 无法用增量表达（被改写、变短、游标失效）：给全量。 */
	| {
			readonly mode: "full";
			readonly items: HistoryEntry[];
			readonly length: number;
			readonly anchorEntryId: string | null;
	  };

function entryIdOf(entry: HistoryEntry): string | null {
	const id = (entry as { entryId?: unknown }).entryId;
	return typeof id === "string" ? id : null;
}

export function historyCursorOf(history: readonly HistoryEntry[]): HistoryCursor {
	const last = history.at(-1);
	return { length: history.length, anchorEntryId: last ? entryIdOf(last) : null };
}

const cursorOf = historyCursorOf;

/**
 * 决定这次该传多少历史。
 *
 * 判定顺序（宁可多传，也不能让客户端拿着过期内容）：
 * 1. 没有游标 → 全量（首次打开）。
 * 2. 长度相同且最后一条 id 相同 → 没变，什么都不用传。
 * 3. 变长且第 `length` 条（客户端看到的最后一条）id 一致 → 只传后面新增的那些。
 * 4. 其余（变短、同位置 id 不同、超出长度）→ 全量。
 *
 * 第 3 条里 `length === 0` 时没有锚点可比，按「从头开始的追加」处理：空历史变出内容就是纯追加。
 */
export function historyDelta(history: readonly HistoryEntry[], cursor: HistoryCursor | null): HistoryDelta {
	const current = cursorOf(history);
	if (!cursor) return { mode: "full", items: [...history], ...current };
	if (cursor.length === current.length) {
		// 长度相同：只有锚点也相同才算「没变」，否则是原地改写，必须全量。
		return cursor.anchorEntryId === current.anchorEntryId
			? { mode: "unchanged", ...current }
			: { mode: "full", items: [...history], ...current };
	}
	if (cursor.length < current.length) {
		const boundary = cursor.length === 0 ? null : entryIdOf(history[cursor.length - 1] as HistoryEntry);
		const anchorMatches = cursor.length === 0 || boundary === cursor.anchorEntryId;
		if (anchorMatches) {
			return { mode: "delta", items: history.slice(cursor.length).map((entry) => entry), ...current };
		}
	}
	return { mode: "full", items: [...history], ...current };
}
