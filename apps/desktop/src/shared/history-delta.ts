import type { HistoryEntry } from "@astravia/runtime-core";

/**
 * 增量同步会话历史用的游标：客户端已经看到了多少条、最后一条的锚点是什么。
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

/**
 * 游标锚点：优先使用条目的 entryId；没有 entryId 的条目（耗时、错误、标记等）用其类型与
 * 关键字段合成稳定锚点。
 *
 * 为什么不能退回 null：`null` 无法证明「同一长度的内容一致」，也无法证明「某个长度的前缀
 * 仍是客户端看到的那一份」。若两侧恰好都是 null，就会把不同内容误判成未变或可增量，
 * 导致客户端沿用残缺历史或只收到尾部增量。只有真正的空历史才允许 null。
 */
function anchorOf(entry: HistoryEntry): string {
	const entryId = entryIdOf(entry);
	if (entryId !== null) return entryId;
	switch (entry.type) {
		case "assistant_turn_timing":
			return `timing:${entry.timing.startedAt}:${entry.timing.endedAt}:${entry.timing.durationMs}`;
		case "tool_timing":
			return `tool_timing:${entry.toolCallId}:${entry.startedAt}:${entry.durationMs}`;
		case "error":
			return `error:${entry.timestamp}:${entry.message}`;
		case "custom_marker":
			return `marker:${entry.customType}:${entry.timestamp}`;
		case "prompt_ref_marker":
			return `prompt_ref:${entry.promptRef.kind}:${entry.promptRef.name}:${entry.timestamp}`;
		case "prompt_attachments_marker":
			return `attachments:${entry.attachments.map((item) => `${item.kind}:${item.path}`).join(",")}:${entry.timestamp}`;
		case "message": {
			const messageId = (entry as { messageId?: unknown }).messageId;
			const message = entry.message as { role?: unknown; timestamp?: unknown } | undefined;
			return `message:${typeof messageId === "string" ? messageId : ""}:${String(message?.role ?? "")}:${String(message?.timestamp ?? "")}:${entry.turnId ?? ""}`;
		}
		default:
			return `${String((entry as { type?: unknown }).type)}:${String((entry as { timestamp?: unknown }).timestamp ?? "")}`;
	}
}

export function historyCursorOf(history: readonly HistoryEntry[]): HistoryCursor {
	const last = history.at(-1);
	return { length: history.length, anchorEntryId: last ? anchorOf(last) : null };
}

const cursorOf = historyCursorOf;

/**
 * 决定这次该传多少历史。
 *
 * 判定顺序（宁可多传，也不能让客户端拿着过期内容）：
 * 1. 没有游标 → 全量（首次打开）。
 * 2. 长度相同且最后一条锚点相同 → 没变，什么都不用传。
 * 3. 变长且第 `length` 条（客户端看到的最后一条）锚点一致 → 只传后面新增的那些。
 * 4. 其余（变短、同位置锚点不同、超出长度、游标锚点缺失）→ 全量。
 *
 * 第 3 条里 `length === 0` 时没有锚点可比，按「从头开始的追加」处理：空历史变出内容就是纯追加。
 * 非空历史的游标必须带锚点；锚点缺失的旧/异常游标无法证明前缀一致，一律退回全量。
 */
export interface HistoryPage {
	readonly items: HistoryEntry[];
	readonly start: number;
	readonly total: number;
	readonly nextBefore: number | null;
	readonly cursor: HistoryCursor;
}

function historyTurnId(entry: HistoryEntry | undefined): string | null {
	const turnId = (entry as { turnId?: unknown } | undefined)?.turnId;
	return typeof turnId === "string" ? turnId : null;
}

function isHistoryPageBoundary(history: readonly HistoryEntry[], index: number): boolean {
	if (index <= 0) return true;
	const entry = history[index];
	const previous = history[index - 1];
	if (!entry) return true;
	if (entry.type === "message" && (entry.message as { role?: unknown }).role === "user") {
		const turnId = historyTurnId(entry);
		const previousTurn = historyTurnId(previous);
		return turnId === null || turnId !== previousTurn;
	}
	const turnId = historyTurnId(entry);
	const previousTurn = historyTurnId(previous);
	return turnId !== null && previousTurn !== null && turnId !== previousTurn;
}

/**
 * 从历史末尾按页读取，页起点对齐到回合边界，确保单独映射一页时不会把同一回合的
 * 用户消息、助手回复和工具结果拆开。渲染端从新到旧逐页 prepend 到已显示尾部。
 */
export function historyPage(history: readonly HistoryEntry[], before?: number | null, limit = 160): HistoryPage {
	const total = history.length;
	const cursor = historyCursorOf(history);
	const end =
		typeof before === "number" && Number.isFinite(before) ? Math.max(0, Math.min(total, Math.floor(before))) : total;
	if (end <= 0) return { items: [], start: 0, total, nextBefore: null, cursor };
	const pageSize = Math.max(20, Math.min(500, Math.floor(Number.isFinite(limit) ? limit : 160)));
	let start = Math.max(0, end - pageSize);
	while (start > 0 && !isHistoryPageBoundary(history, start)) start -= 1;
	return {
		items: history.slice(start, end),
		start,
		total,
		nextBefore: start > 0 ? start : null,
		cursor,
	};
}

export function historyDelta(history: readonly HistoryEntry[], cursor: HistoryCursor | null): HistoryDelta {
	const current = cursorOf(history);
	if (!cursor) return { mode: "full", items: [...history], ...current };
	if (cursor.length === current.length) {
		// 长度相同：只有锚点也相同才算「没变」，否则是原地改写，必须全量。
		// 非空历史的锚点由 anchorOf 保证非空，因此旧游标的 null 锚点不会误判为未变。
		return cursor.anchorEntryId === current.anchorEntryId
			? { mode: "unchanged", ...current }
			: { mode: "full", items: [...history], ...current };
	}
	if (cursor.length < current.length) {
		const boundary = cursor.length === 0 ? null : (history[cursor.length - 1] as HistoryEntry);
		const anchorMatches =
			cursor.length === 0
				? cursor.anchorEntryId === null
				: cursor.anchorEntryId !== null &&
					boundary !== null &&
					boundary !== undefined &&
					anchorOf(boundary) === cursor.anchorEntryId;
		if (anchorMatches) {
			return { mode: "delta", items: history.slice(cursor.length).map((entry) => entry), ...current };
		}
	}
	return { mode: "full", items: [...history], ...current };
}
