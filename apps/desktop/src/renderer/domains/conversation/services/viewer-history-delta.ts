import type { HistoryEntry } from "@astravia/runtime-core";
import type { ChatConversationItem } from "@shared/store/atoms";
import type { HistoryDelta } from "@/shared/history-delta";
import { fullHistoryToChat, historyEntriesOfChatItems } from "./chat-service";

/**
 * 只读会话视图的增量消费：`delta` 只带上一推之后新增的条目，所以调用方必须自己累积。
 *
 * 主进程算不出增量时（文件被改写/变短/游标失效）会回 `mode: "full"`，这里照旧整表替换，
 * 因此「拿不准」不会变成内容缺失。`mode: "unchanged"` 原样返回入参，让 React 拿到同一个
 * 引用、不触发一次整表重渲染。
 *
 * 关键点：不能把 `delta.items` 单独交给 `fullHistoryToChat`。历史投影里工具结果要合并进
 * 前面的 tool_call 块、assistant 分片要并进同一条回复、耗时/错误会回填前一条消息；只映射
 * 新条目会丢掉这些关系（同 id 的新回复还会被去重直接吞掉）。这里用 `fullHistoryToChat`
 * 登记的原始条目还原完整历史，再把累积后的整份历史重新投影。
 */
export function applyViewerHistoryDelta(previous: ChatConversationItem[], delta: HistoryDelta): ChatConversationItem[] {
	if (delta.mode === "unchanged") return previous;
	if (delta.mode === "full") return fullHistoryToChat(delta.items);
	const previousEntries = historyEntriesOfChatItems(previous);
	if (previousEntries) {
		const merged = appendMissingHistoryEntries(previousEntries, delta.items);
		if (merged.length === previousEntries.length) return previous;
		return fullHistoryToChat(merged);
	}
	// 旧调用方（或空首屏）没有登记原始条目：退回只映射新增条目的旧行为。
	const next = fullHistoryToChat(delta.items);
	if (previous.length === 0) return next;
	// 增量按「上一推之后新增」承诺，但订阅刚建立、主进程重算游标或两次推送交错时，
	// 回包可能把已有条目再带一次。按条目身份去重，否则同一条回复会在页面上出现两遍。
	const seen = new Set(previous.map((item) => item.id));
	const fresh = next.filter((item) => !seen.has(item.id));
	return fresh.length === 0 ? previous : [...previous, ...fresh];
}

function appendMissingHistoryEntries(
	previous: readonly HistoryEntry[],
	incoming: readonly HistoryEntry[],
): HistoryEntry[] {
	if (incoming.length === 0) return previous as HistoryEntry[];
	// 按出现次数抵消，而不是简单 Set：两条没有 id 且内容相同的合法条目（同一毫秒的
	// 错误/标记等）不能被后一条当成重复吞掉；同时仍能去掉订阅重连时重复带上的旧条目。
	const remaining = new Map<string, number>();
	for (const entry of previous) {
		const key = historyEntryKey(entry);
		remaining.set(key, (remaining.get(key) ?? 0) + 1);
	}
	const fresh: HistoryEntry[] = [];
	for (const entry of incoming) {
		const key = historyEntryKey(entry);
		const count = remaining.get(key) ?? 0;
		if (count > 0) {
			remaining.set(key, count - 1);
			continue;
		}
		fresh.push(entry);
	}
	return fresh.length === 0 ? (previous as HistoryEntry[]) : [...previous, ...fresh];
}

function historyEntryKey(entry: HistoryEntry): string {
	const entryId = (entry as { entryId?: unknown }).entryId;
	if (typeof entryId === "string") return `id:${entryId}`;
	if (entry.type === "message") {
		const messageId = (entry as { messageId?: unknown }).messageId;
		if (typeof messageId === "string") return `messageId:${messageId}`;
	}
	// 没有稳定 id 的标记/耗时/错误条目体量都很小，按内容判重足够。
	return `json:${JSON.stringify(entry)}`;
}
