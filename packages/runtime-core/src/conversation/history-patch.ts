import type { HistoryEntry } from "../contracts.js";

/**
 * 历史的一次变化：保留前 `start` 条，其后全部换成 `entries`。整份快照就是 `start` 为 0。
 *
 * 追加时 `start` 等于原有条数；投影改写了已有的尾部（例如切换分支）时，`start` 落在改写开始的位置。
 */
export interface HistoryPatch {
	readonly start: number;
	readonly entries: readonly HistoryEntry[];
}

/**
 * 按引用比较两份历史，给出把 `previous` 变成 `next` 的最小尾部替换；没有变化时返回 undefined。
 *
 * 只有在 `next` 复用了 `previous` 中未变的条目对象时，结果才是最小的（见 `projectConversationHistory`）；
 * 不复用时退化为整份替换，仍然正确。
 */
export function diffHistory(
	previous: readonly HistoryEntry[],
	next: readonly HistoryEntry[],
): HistoryPatch | undefined {
	if (previous === next) return undefined;
	const limit = Math.min(previous.length, next.length);
	let start = 0;
	while (start < limit && previous[start] === next[start]) start++;
	if (start === previous.length && start === next.length) return undefined;
	return { start, entries: next.slice(start) };
}
