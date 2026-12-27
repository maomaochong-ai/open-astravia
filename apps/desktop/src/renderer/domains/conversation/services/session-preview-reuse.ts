import type { HistoryEntry } from "@astravia/runtime-core";
import type { ChatConversationItem } from "@shared/store/chat-atoms";

/**
 * 打开已有会话时，同一份完整历史会被映射两次：
 * 1. 文件预览把完整历史投影成消息（首屏）；
 * 2. Runtime attach 的快照到达后再把同一份历史映射一遍（规范态）。
 *
 * 长会话（上万条记录）里这一步是渲染进程主线程上几百毫秒的同步计算，第二次映射完全
 * 可以在两份历史等价时复用第一次的结果。等价判定只用「长度 + 首尾条目标识」：
 * 会话文件只追加，期间没有新内容时这三项都不变；任何一项不同就照常重新映射。
 */
interface PreviewMapping {
	readonly sessionPath: string;
	readonly signature: string;
	readonly items: readonly ChatConversationItem[];
}

let previousMapping: PreviewMapping | undefined;

function entryKey(entry: HistoryEntry | undefined): string {
	if (!entry) return "";
	const entryId = "entryId" in entry && typeof entry.entryId === "string" ? entry.entryId : "";
	return `${entry.type}:${entryId}`;
}

export function historySignature(history: readonly HistoryEntry[]): string {
	return `${history.length}|${entryKey(history[0])}|${entryKey(history.at(-1))}`;
}

/** 记下预览阶段的完整历史映射，供随后到达的 attach 快照复用。 */
export function rememberPreviewMapping(
	sessionPath: string,
	history: readonly HistoryEntry[],
	items: readonly ChatConversationItem[],
): void {
	previousMapping = { sessionPath, signature: historySignature(history), items };
}

/**
 * 取出与这份快照等价的预览映射；取出后即清空，不再额外持有那份大对象图。
 * 不等价（或不是同一个会话）时返回 undefined，由调用方重新映射。
 */
export function takeReusablePreviewMapping(
	sessionPath: string,
	history: readonly HistoryEntry[],
): readonly ChatConversationItem[] | undefined {
	const mapping = previousMapping;
	previousMapping = undefined;
	if (!mapping || mapping.sessionPath !== sessionPath) return undefined;
	return mapping.signature === historySignature(history) ? mapping.items : undefined;
}

/** 切换会话开始时丢弃上一次的映射，避免旧会话的大对象图被多留一份。 */
export function forgetPreviewMapping(): void {
	previousMapping = undefined;
}
