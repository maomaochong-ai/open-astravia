import {
	type CompactionBlock,
	type ContentBlock,
	conversationItemRenderKey,
	type ErrorBlock,
	settlePendingToolCalls,
} from "@shared/conversation";
import type { ChatConversationItem, ConversationFeedState } from "@shared/store/atoms";
import { toCompactionDisplaySummary } from "./compaction-display-summary";

type AgentItem = Extract<ChatConversationItem, { readonly kind: "agent" }>;

/**
 * Merge a durable snapshot by id. Durable items take their persisted order and
 * metadata; items not yet durable stay right after the item that preceded them.
 * Items that were durable before and are missing now were deleted by history.
 */
export function mergeHistorySnapshot(
	state: ConversationFeedState,
	incoming: readonly ChatConversationItem[],
	revision: number,
): ConversationFeedState {
	if (revision < state.historyRevision) return state;
	// 一份投影里出现重复 id（历史重建的边界情况）会在列表里渲染两行同一个条目：按 id 收一次。
	const durableItems = dedupeById(incoming);
	const currentById = new Map<string, ChatConversationItem>(state.items.map((item) => [item.id, item]));
	for (const user of state.queuedUsers) if (!currentById.has(user.id)) currentById.set(user.id, user);
	const incomingIds = new Set(durableItems.map((item) => item.id));
	const merged = durableItems.map((durable) => {
		const current = currentById.get(durable.id);
		if (!current) return durable;
		// A reply waiting for an automatic retry stays in progress; history only holds the failed attempt.
		if (current.id === state.awaitingRetry?.id) return current;
		return mergeDurableItem(current, durable, state.activeTurnId);
	});

	const localsAfter = new Map<string | null, ChatConversationItem[]>();
	let anchor: string | null = null;
	for (const item of state.items) {
		if (incomingIds.has(item.id)) {
			anchor = item.id;
			continue;
		}
		if (state.durableIds.has(item.id)) continue;
		const locals = localsAfter.get(anchor) ?? [];
		locals.push(item);
		localsAfter.set(anchor, locals);
	}
	const items: ChatConversationItem[] = [];
	for (const item of merged) {
		items.push(item);
		const locals = localsAfter.get(item.id);
		if (locals) items.push(...locals);
	}
	items.push(...(localsAfter.get(null) ?? []));

	return {
		...state,
		items: sameItems(items, state.items) ? state.items : items,
		durableIds: incomingIds,
		historyRevision: revision,
		// 快照整份替换了列表窗口：旧窗口累计的 prepend 偏移不再对应新数据，回到基准。
		prependedCount: 0,
		queuedUsers: state.queuedUsers.filter((user) => !incomingIds.has(user.id)),
	};
}

/**
 * 合并「只在尾部追加」的持久历史。
 *
 * 与 {@link mergeHistorySnapshot} 的关键区别：快照把 `incoming` 当作全部持久内容（没出现的视为已删除），
 * 而增量只带新增的那几条。用快照语义合并增量会把前面所有消息当成已删除。
 *
 * 插入位置取「最后一条持久条目之后」：未落盘的本地草稿、失败条仍待在原处，不会被新增内容跨过去。
 */
export function mergeAppendedHistory(
	state: ConversationFeedState,
	incoming: readonly ChatConversationItem[],
	revision: number,
): ConversationFeedState {
	if (revision < state.historyRevision) return state;
	if (incoming.length === 0) return { ...state, historyRevision: revision };
	// 增量回包里重复的条目（游标重算、两次推送交错）只收一次，否则同一行会出现两遍。
	const unique = dedupeById(incoming);
	const byId = new Map(unique.map((item) => [item.id, item]));
	const seen = new Set<string>();
	const merged = state.items.map((item) => {
		const durable = byId.get(item.id);
		if (!durable) return item;
		seen.add(item.id);
		// 等待自动重试的回复保持进行中：增量里只有失败那一次，合进来会把它改回失败。
		if (item.id === state.awaitingRetry?.id) return item;
		return mergeDurableItem(item, durable, state.activeTurnId);
	});
	// 新条目保持 incoming 的相对顺序，追加到最后一条持久条目之后。
	const appended = unique.filter((item) => !seen.has(item.id));
	let insertAt = merged.length;
	for (let index = merged.length - 1; index >= 0; index -= 1) {
		const item = merged[index];
		if (item && state.durableIds.has(item.id)) {
			insertAt = index + 1;
			break;
		}
		insertAt = index;
	}
	const items = appended.length > 0 ? [...merged.slice(0, insertAt), ...appended, ...merged.slice(insertAt)] : merged;
	const durableIds = new Set(state.durableIds);
	for (const item of unique) durableIds.add(item.id);
	return {
		...state,
		items: sameItems(items, state.items) ? state.items : items,
		durableIds,
		historyRevision: revision,
		queuedUsers: state.queuedUsers.filter((user) => !byId.has(user.id)),
	};
}

/**
 * Durable metadata always wins. A message of the running Turn keeps its live
 * content; a settled message takes persisted content unless the snapshot is
 * older than what is already shown.
 */
function mergeDurableItem(
	current: ChatConversationItem,
	durable: ChatConversationItem,
	activeTurnId: string | null,
): ChatConversationItem {
	if (current.kind !== durable.kind) return durable;
	let merged: ChatConversationItem;
	if (current.kind === "user" && durable.kind === "user") {
		merged = {
			...durable,
			// Editor-only snapshot fields are never persisted; keep them from the send.
			...(current.inputSegments ? { inputSegments: current.inputSegments } : {}),
			...(current.images ? { images: current.images } : {}),
			...(current.appshot ? { appshot: current.appshot } : {}),
			...(current.mentionedFiles?.length && !durable.mentionedFiles?.length
				? { mentionedFiles: current.mentionedFiles }
				: {}),
			// Records written before Turn identity default turnId to their own id; the live fact wins then.
			turnId: durable.turnId !== durable.id ? durable.turnId : current.turnId,
			attachments: durable.attachments ?? current.attachments,
			settingsAssistTabId: durable.settingsAssistTabId ?? current.settingsAssistTabId,
			promptRef: durable.promptRef ?? current.promptRef,
			model: durable.model ?? current.model,
			timestamp: durable.timestamp ?? current.timestamp,
			deliveryPhase: "completed",
		};
	} else if (current.kind === "agent" && durable.kind === "agent") {
		merged = mergeAgentItem(current, durable, current.turnId === activeTurnId);
	} else {
		merged = durable;
	}
	merged = withStableRenderKey(current, merged);
	return sameValue(merged, current) ? current : merged;
}

function mergeAgentItem(current: AgentItem, durable: AgentItem, running: boolean): AgentItem {
	const liveContentCount = current.blocks.filter((block) => block.type !== "error").length;
	if (running || durable.blocks.length < liveContentCount) {
		const terminal = !running && (current.endedAt !== undefined || current.phase !== "streaming");
		const terminalStatus: "success" | "error" | "cancelled" | undefined = terminal
			? current.phase === "aborted" ||
				(current.phase !== "completed" && current.phase !== "failed" && durable.phase === "aborted")
				? "cancelled"
				: current.phase === "failed" || (current.phase !== "completed" && durable.phase === "failed")
					? "error"
					: "success"
			: undefined;
		const liveBlocks =
			terminalStatus && current.blocks.some((block) => block.type === "tool_call" && block.status === "pending")
				? settlePendingToolCalls(current, terminalStatus).blocks
				: current.blocks;
		return {
			...current,
			blocks: withDurableCompactionSummaries(liveBlocks, durable.blocks),
			entryId: durable.entryId ?? current.entryId,
			usages: current.usages ?? durable.usages,
			startedAt: current.startedAt ?? durable.startedAt,
			endedAt: current.endedAt ?? durable.endedAt,
			durationSeconds: current.durationSeconds ?? durable.durationSeconds,
		};
	}
	const currentErrors = current.blocks.filter((block): block is ErrorBlock => block.type === "error");
	// History keeps the failure but not the retry count and provider details seen live.
	const blocks = durable.blocks.map((block) => {
		if (block.type !== "error") return block;
		const live = currentErrors.find((candidate) => sameError(candidate, block));
		if (!live) return block;
		return {
			...block,
			...(block.attempts === undefined && live.attempts !== undefined ? { attempts: live.attempts } : {}),
			...(live.details ? { details: { ...live.details, ...block.details } } : {}),
		};
	});
	const liveErrors = currentErrors.filter(
		(block) => !durable.blocks.some((candidate) => candidate.type === "error" && sameError(candidate, block)),
	);
	return {
		...durable,
		...(current.toolCallPresentations ? { toolCallPresentations: current.toolCallPresentations } : {}),
		phase: current.phase,
		text: durable.text || current.text,
		blocks: liveErrors.length > 0 ? [...blocks, ...liveErrors] : blocks,
		startedAt: current.startedAt ?? durable.startedAt,
		endedAt: current.endedAt ?? durable.endedAt,
		durationSeconds: current.durationSeconds ?? durable.durationSeconds,
		modelRequestStartedAt: current.modelRequestStartedAt ?? durable.modelRequestStartedAt,
		usages: durable.usages ?? current.usages,
	};
}

/**
 * Live compaction events carry no summary; history has it, in the same order.
 * Persisted summaries pass the same display hygiene as the live path, so a
 * replayed session reads exactly like the one that produced it.
 */
function withDurableCompactionSummaries(live: ContentBlock[], durable: readonly ContentBlock[]): ContentBlock[] {
	const summaries = durable.filter((block): block is CompactionBlock => block.type === "compaction");
	if (summaries.length === 0) return live;
	let next = 0;
	let changed = false;
	const blocks = live.map((block) => {
		if (block.type !== "compaction" || block.status !== "success") return block;
		const persisted = summaries[next++];
		const summary = persisted?.summary === undefined ? undefined : toCompactionDisplaySummary(persisted.summary);
		if (!summary || block.summary === summary) return block;
		changed = true;
		return { ...block, summary, tokensBefore: block.tokensBefore ?? persisted?.tokensBefore };
	});
	return changed ? blocks : live;
}

function sameError(left: ErrorBlock, right: ErrorBlock): boolean {
	if (left.turnId && right.turnId) return left.turnId === right.turnId;
	return left.kind === right.kind && left.text === right.text;
}

/** Keep the DOM row when an item's identity fields change (draft adoption, durable entryId). */
export function withStableRenderKey<T extends ChatConversationItem>(previous: ChatConversationItem, next: T): T {
	const key = conversationItemRenderKey(previous);
	return conversationItemRenderKey(next) === key ? next : { ...next, renderKey: key };
}

function sameItems(left: readonly ChatConversationItem[], right: readonly ChatConversationItem[]): boolean {
	return left.length === right.length && left.every((item, index) => item === right[index]);
}

/** 投影可能把同一条目带多次：保留首次出现，后续同 id 的重复在列表里只会重复渲染。 */
function dedupeById(items: readonly ChatConversationItem[]): ChatConversationItem[] {
	const seen = new Set<string>();
	const unique: ChatConversationItem[] = [];
	for (const item of items) {
		if (seen.has(item.id)) continue;
		seen.add(item.id);
		unique.push(item);
	}
	return unique.length === items.length ? (items as ChatConversationItem[]) : unique;
}

/** Structural equality of JSON-like view models; undefined fields count as absent. */
function sameValue(left: unknown, right: unknown): boolean {
	if (left === right) return true;
	if (typeof left !== "object" || typeof right !== "object" || left === null || right === null) return false;
	if (Array.isArray(left) !== Array.isArray(right)) return false;
	if (Array.isArray(left) && Array.isArray(right)) {
		return left.length === right.length && left.every((value, index) => sameValue(value, right[index]));
	}
	const leftRecord = left as Record<string, unknown>;
	const rightRecord = right as Record<string, unknown>;
	const keys = new Set([...Object.keys(leftRecord), ...Object.keys(rightRecord)]);
	for (const key of keys) if (!sameValue(leftRecord[key], rightRecord[key])) return false;
	return true;
}
