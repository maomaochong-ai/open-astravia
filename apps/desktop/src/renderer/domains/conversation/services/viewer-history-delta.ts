import type { ChatConversationItem } from "@shared/store/atoms";
import type { HistoryDelta } from "@/shared/history-delta";
import { fullHistoryToChat } from "./chat-service";

/**
 * 只读会话视图的增量消费：`delta` 只带上一推之后新增的条目，所以调用方必须自己累积。
 *
 * 主进程算不出增量时（文件被改写/变短/游标失效）会回 `mode: "full"`，这里照旧整表替换，
 * 因此「拿不准」不会变成内容缺失。`mode: "unchanged"` 原样返回入参，让 React 拿到同一个
 * 引用、不触发一次整表重渲染。
 */
export function applyViewerHistoryDelta(previous: ChatConversationItem[], delta: HistoryDelta): ChatConversationItem[] {
	if (delta.mode === "unchanged") return previous;
	const next = fullHistoryToChat(delta.items);
	if (delta.mode === "full") return next;
	if (previous.length === 0) return next;
	// 增量按「上一推之后新增」承诺，但订阅刚建立、主进程重算游标或两次推送交错时，
	// 回包可能把已有条目再带一次。按条目身份去重，否则同一条回复会在页面上出现两遍。
	const seen = new Set(previous.map((item) => item.id));
	const fresh = next.filter((item) => !seen.has(item.id));
	return fresh.length === 0 ? previous : [...previous, ...fresh];
}
