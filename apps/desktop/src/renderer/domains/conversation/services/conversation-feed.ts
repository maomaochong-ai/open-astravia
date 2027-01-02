import type { AssistantSessionEvent, SessionEvent } from "@astravia/runtime-core";
import {
	abortConversationAgentMessage,
	type ConversationUserMessageViewModel,
	createConversationAgentMessage,
	createConversationUserMessage,
	readConversationWakeReason,
	reduceConversationMessageEvent,
	settlePendingToolCalls,
} from "@shared/conversation";
import type {
	ChatConversationItem,
	ChatErrorDetails,
	CompactionBlock,
	ContentBlock,
	ConversationFeedState,
} from "@shared/store/atoms";
import {
	findToolCallMessageIndex,
	toChatErrorDetails,
	withToolCallEnded,
	withToolCallPhase,
	withToolCallStarted,
} from "./chat-service";
import { classifyChatError } from "./classifyChatError";
import { toCompactionDisplaySummary } from "./compaction-display-summary";
import { mergeAppendedHistory, mergeHistorySnapshot, withStableRenderKey } from "./conversation-feed-history";
import { conversationAssistantMessageId } from "./conversation-message-identity";

type AgentItem = Extract<ChatConversationItem, { readonly kind: "agent" }>;
type UserItem = Extract<ChatConversationItem, { readonly kind: "user" }>;

/** Renderer-local ids: drafts created before a Turn exists and errors that never reach the Runtime. */
const LOCAL_ITEM_PREFIX = "local:";
const FEED_CONVERSATION_ID = "conversation-feed";

/** Actions that only apply to the feed of the Runtime that produced them carry `runtimeId`. */
interface RuntimeScoped {
	readonly runtimeId?: string;
}

export type ConversationFeedAction =
	/** Replace every item, e.g. after a destructive history edit. All items become durable. */
	| { readonly type: "feed.replaced"; readonly items: readonly ChatConversationItem[] }
	/** Bind an unbound feed to its Runtime and restore that Runtime's unconfirmed sends. */
	| { readonly type: "feed.bound"; readonly runtimeId: string; readonly outbox?: ConversationFeedOutbox }
	/** A durable history snapshot. Merged by id; never removes items that are not yet durable. */
	| (RuntimeScoped & {
			readonly type: "history.loaded";
			readonly items: readonly ChatConversationItem[];
			readonly revision: number;
	  })
	/**
	 * 只在尾部追加的持久历史。与 `history.loaded` 的区别是**不丢弃**已有条目：
	 * 增量同步只带新增的那几条，若按快照语义合并会把前面所有消息当成已删除。
	 */
	| (RuntimeScoped & {
			readonly type: "history.appended";
			readonly items: readonly ChatConversationItem[];
			readonly revision: number;
	  })
	/** 分页回填更早的历史：插到当前列表前面，已存在的同一持久条目保留原地并按需补齐。 */
	| (RuntimeScoped & {
			readonly type: "history.prepended";
			readonly items: readonly ChatConversationItem[];
	  })
	/**
	 * History taken together with a new subscription. Messages of `runningTurnId` are
	 * left out: the subscription replays that Turn from its start, and rebuilding it
	 * from events alone is what keeps the snapshot free of gaps and duplicates.
	 */
	| (RuntimeScoped & {
			readonly type: "feed.attached";
			readonly items: readonly ChatConversationItem[];
			readonly revision: number;
			readonly runningTurnId?: string;
	  })
	| (RuntimeScoped & { readonly type: "runtime.events"; readonly events: readonly SessionEvent[] })
	/** The user sent a first prompt before the Runtime could start its Turn. */
	| { readonly type: "turn.pending"; readonly startedAt: number }
	| (RuntimeScoped & { readonly type: "user.sent"; readonly message: ConversationUserMessageViewModel })
	| (RuntimeScoped & { readonly type: "user.queued"; readonly message: ConversationUserMessageViewModel })
	/** 队列条目被引导到当前回合：立即从隐藏队列移到对话区，落盘事件复用同一 messageId 合并。 */
	| (RuntimeScoped & { readonly type: "user.guided"; readonly message: ConversationUserMessageViewModel })
	/** The Runtime queued a send that was shown optimistically; it reappears when appended. */
	| (RuntimeScoped & { readonly type: "user.deferred"; readonly id: string })
	| (RuntimeScoped & { readonly type: "user.failed"; readonly id: string })
	| (RuntimeScoped & { readonly type: "user.discarded"; readonly id: string })
	| (RuntimeScoped & {
			readonly type: "user.updated";
			readonly id: string;
			readonly patch: Partial<ConversationUserMessageViewModel>;
	  })
	| (RuntimeScoped & {
			readonly type: "error.appended";
			readonly message: string;
			readonly timestamp: number;
			readonly attempts?: number;
			readonly turnId?: string;
			readonly details?: ChatErrorDetails;
	  })
	/** Remove `fromId` and everything after it (failed-resend rollback). */
	| (RuntimeScoped & { readonly type: "items.truncated"; readonly fromId: string });

/** Sends that the Runtime has not confirmed yet; they survive switching away from the feed. */
export interface ConversationFeedOutbox {
	readonly visible: readonly ConversationUserMessageViewModel[];
	readonly queued: readonly ConversationUserMessageViewModel[];
}

export function reduceConversationFeed(
	state: ConversationFeedState,
	action: ConversationFeedAction,
): ConversationFeedState {
	if (isForeignWrite(state, action)) return state;
	switch (action.type) {
		case "feed.replaced":
			return {
				...state,
				items: action.items,
				durableIds: new Set(action.items.map((item) => item.id)),
				awaitingRetry: null,
				prependedCount: 0,
			};
		case "feed.bound":
			return bindFeed(state, action.runtimeId, action.outbox);
		case "history.loaded":
			// 空投影不是「对话被删光了」：删除、回退、编辑重发都走 feed.replaced（或
			// items.truncated），而历史同步读失败、文件信封没解开时会回一份空列表。
			// 按快照语义合并会把屏上整段对话抹掉——用户看到的就是断流后对话区空白。
			if (action.items.length === 0 && state.items.length > 0) return state;
			return mergeHistorySnapshot(state, action.items, action.revision);
		case "history.appended":
			return mergeAppendedHistory(state, action.items, action.revision);
		case "history.prepended":
			return prependHistory(state, action.items);
		case "feed.attached":
			return attachFeed(state, action.items, action.revision, action.runningTurnId);
		case "runtime.events": {
			let next = state;
			for (const event of action.events) next = applyRuntimeEvent(next, event);
			return next;
		}
		case "turn.pending":
			return startPendingTurn(state, action.startedAt);
		case "user.sent":
			return withItems(state, upsertItem(state.items, action.message));
		case "user.queued":
			return {
				...state,
				queuedUsers: [...state.queuedUsers.filter((user) => user.id !== action.message.id), action.message],
			};
		case "user.guided":
			return {
				...state,
				items: upsertItem(state.items, action.message),
				queuedUsers: state.queuedUsers.filter((user) => user.id !== action.message.id),
			};
		case "user.deferred": {
			const index = state.items.findIndex((item) => item.id === action.id && item.kind === "user");
			const item = state.items[index];
			if (item?.kind !== "user" || state.durableIds.has(item.id)) return state;
			return {
				...state,
				items: removeAt(state.items, index),
				queuedUsers: [...state.queuedUsers.filter((user) => user.id !== item.id), item],
			};
		}
		case "user.failed":
			return updateUser(state, action.id, { deliveryPhase: "failed" });
		case "user.discarded": {
			const index = state.items.findIndex((item) => item.id === action.id);
			const items = index >= 0 && !state.durableIds.has(action.id) ? removeAt(state.items, index) : state.items;
			const queuedUsers = state.queuedUsers.filter((user) => user.id !== action.id);
			if (items === state.items && queuedUsers.length === state.queuedUsers.length) return state;
			return { ...state, items, queuedUsers };
		}
		case "user.updated":
			return updateUser(state, action.id, action.patch);
		case "error.appended":
			return appendFeedError(state, action);
		case "items.truncated": {
			const index = state.items.findIndex((item) => item.id === action.fromId);
			if (index < 0) return state;
			const items = state.items.slice(0, index);
			const kept = new Set(items.map((item) => item.id));
			return { ...state, items, durableIds: new Set([...state.durableIds].filter((id) => kept.has(id))) };
		}
	}
}

/**
 * Runtime facts apply only to the feed of the Runtime that produced them. A local
 * action the user took on screen also applies while the feed is not bound yet, so
 * a send is never dropped during a session transition.
 */
function isForeignWrite(state: ConversationFeedState, action: ConversationFeedAction): boolean {
	if (action.type === "feed.bound" || !("runtimeId" in action) || action.runtimeId === undefined) return false;
	if (state.runtimeId === action.runtimeId) return false;
	if (state.runtimeId !== null) return true;
	// 未绑定的 feed 属于即将到来的会话：上一个会话在飞的增量历史/事件回包不能写进来，
	// 否则切换会话时旧会话新增的消息会先落进新会话，绑定后也清不掉。
	return (
		action.type === "runtime.events" ||
		action.type === "history.loaded" ||
		action.type === "history.appended" ||
		action.type === "feed.attached"
	);
}

/** Unconfirmed sends of this feed, to be restored when its Runtime is shown again. */
export function conversationFeedOutbox(state: ConversationFeedState): ConversationFeedOutbox {
	return {
		visible: state.items.filter(
			(item): item is UserItem =>
				item.kind === "user" && item.deliveryPhase === "pending" && !state.durableIds.has(item.id),
		),
		queued: state.queuedUsers,
	};
}

/** Start time of the assistant message that currently owns the tail of the feed. */
export function activeAssistantStartedAt(items: readonly ChatConversationItem[]): number | undefined {
	const last = items.at(-1);
	return last?.kind === "agent" && last.endedAt === undefined ? last.startedAt : undefined;
}

// ─── Runtime events ───

function applyRuntimeEvent(state: ConversationFeedState, event: SessionEvent): ConversationFeedState {
	if (event.sequence !== undefined) {
		// A subscriber may receive a buffered event again; each sequence applies once.
		if (event.sequence <= state.sequence) return state;
		state = { ...state, sequence: event.sequence };
	}
	if (event.channel === "assistant") return applyAssistantEvent(state, event);
	switch (event.type) {
		case "retry.start":
			return startRetry(state);
		case "retry.end":
			// 成功的重试已由它自己的 Turn 开头接走这条回复；这一次重试的开始没送到 feed 时，
			// 也必须在这里收尾，不能让回复一直停在「进行中」。
			return endRetry(state);
		case "conversation.turn.started": {
			const resolved = resolveTurnAssistant(
				continueRetriedReply(state, event.turnId),
				event.turnId,
				event.timestamp,
			);
			const item = resolved.items[resolved.index] as AgentItem;
			const active =
				item.phase === "streaming" && item.endedAt === undefined && item.startedAt !== undefined
					? item
					: {
							...item,
							phase: "streaming" as const,
							startedAt: item.startedAt ?? event.timestamp,
							timestamp: item.timestamp ?? event.timestamp,
							endedAt: undefined,
							durationSeconds: undefined,
						};
			return {
				...resolved.state,
				items: replaceAt(resolved.items, resolved.index, active),
				activeTurnId: event.turnId,
			};
		}
		case "conversation.message.appended":
			return event.message.role === "user" ? commitUserMessage(state, event) : state;
		case "conversation.context.appended":
			return recordWakeReason(state, event);
		case "model.request.started": {
			const resolved = resolveTurnAssistant(state, event.turnId, event.timestamp);
			const item = resolved.items[resolved.index] as AgentItem;
			if (item.modelRequestStartedAt !== undefined) return withItems(resolved.state, resolved.items);
			return withItems(
				resolved.state,
				replaceAt(resolved.items, resolved.index, { ...item, modelRequestStartedAt: event.timestamp }),
			);
		}
		case "conversation.turn.completed":
		case "conversation.turn.cancelled":
		case "conversation.turn.failed":
			return finishTurn(state, event);
		case "tool.start": {
			let index = findToolCallMessageIndex(state.items, event.toolCallId);
			let next = state;
			if (index < 0) {
				if (state.activeTurnId) {
					const resolved = resolveTurnAssistant(state, state.activeTurnId, event.timestamp);
					next = withItems(resolved.state, resolved.items);
					index = resolved.index;
				} else if (state.items.at(-1)?.kind === "agent") {
					index = state.items.length - 1;
				} else {
					return state;
				}
				const target = next.items[index] as AgentItem;
				if (target.endedAt !== undefined || target.phase !== "streaming") return next;
			}
			const item = next.items[index] as AgentItem;
			const args = (event.args as Record<string, unknown> | undefined) ?? {};
			return withItems(
				next,
				replaceAt(
					next.items,
					index,
					withToolCallStarted(item, event.toolCallId, event.toolName, args, event.startedAt),
				),
			);
		}
		case "tool.phase": {
			const index = findToolCallMessageIndex(state.items, event.toolCallId);
			if (index < 0) return state;
			const item = state.items[index] as AgentItem;
			return withItems(
				state,
				replaceAt(state.items, index, withToolCallPhase(item, event.toolCallId, event.label, event.atMs)),
			);
		}
		case "tool.end": {
			const index = findToolCallMessageIndex(state.items, event.toolCallId);
			if (index < 0) return state;
			const item = state.items[index] as AgentItem;
			return withItems(
				state,
				replaceAt(
					state.items,
					index,
					withToolCallEnded(item, event.toolCallId, event.result, event.isError, {
						startedAt: event.startedAt,
						durationMs: event.durationMs,
						phases: [...event.phases],
					}),
				),
			);
		}
		case "compaction.start":
		case "compaction.delta":
		case "compaction.end":
			return applyCompactionEvent(state, event);
		case "error":
			// The terminal error of a retry operation: no further attempt continues the reply.
			return appendFeedError(endRetry(state), {
				type: "error.appended",
				message: event.error.message,
				timestamp: event.timestamp,
				...(event.retryAttempts ? { attempts: event.retryAttempts } : {}),
				...(event.turnId ? { turnId: event.turnId } : {}),
				details: toChatErrorDetails(event.error),
			});
		default:
			return state;
	}
}

function applyAssistantEvent(state: ConversationFeedState, event: AssistantSessionEvent): ConversationFeedState {
	const turnId = event.turnId ?? state.activeTurnId;
	if (!turnId) return state;
	const resolved = resolveTurnAssistant(state, turnId, event.timestamp);
	const item = resolved.items[resolved.index] as AgentItem;
	if (item.endedAt !== undefined || item.phase !== "streaming") return state;
	const message = reduceConversationMessageEvent(
		{ conversationId: FEED_CONVERSATION_ID, sequence: -1, message: item },
		{
			type: "conversation.agent-message-event",
			conversationId: FEED_CONVERSATION_ID,
			messageId: item.id,
			turnId,
			author: { kind: "agent", id: item.authorId },
			sequence: 0,
			timestamp: event.timestamp,
			event,
		},
	).message;
	return withItems(resolved.state, replaceAt(resolved.items, resolved.index, { ...item, ...message }));
}

/**
 * Commit a durable user message by exact identity and keep the Turn draft
 * immediately after it. This handles optimistic sends and queue-promoted
 * messages alike, without inspecting queue snapshots or matching text.
 */
function commitUserMessage(
	state: ConversationFeedState,
	event: Extract<SessionEvent, { readonly type: "conversation.message.appended" }>,
): ConversationFeedState {
	const messages = state.items;
	const text = messageText(event.message.content);
	const userIndex = messages.findIndex((item) => item.kind === "user" && item.id === event.messageId);
	const assistantIndex = findLastIndex(messages, (item) => item.kind === "agent" && item.turnId === event.turnId);
	const assistant = assistantIndex >= 0 ? messages[assistantIndex] : undefined;
	// A draft that only shows Turn-start compaction still has no reply of its own: the
	// user message goes above it and the reply continues below the compaction step.
	const reusesEmptyDraft =
		assistant?.kind === "agent" &&
		assistant.endedAt === undefined &&
		assistant.blocks.every((block) => block.type === "compaction") &&
		!assistant.text;
	const queued = state.queuedUsers.find((user) => user.id === event.messageId);
	const existingUser = userIndex >= 0 ? messages[userIndex] : queued;
	const committedUser: UserItem =
		existingUser?.kind === "user"
			? {
					...existingUser,
					// 只记录真实的 ConversationDocument entryId，绝不回落到客户端/运行时的 messageId，
					// 分叉、删除、编辑都会把它当成未知节点拒绝。
					entryId: event.entryId ?? existingUser.entryId,
					turnId: event.turnId,
					deliveryPhase: "completed",
					// 真实消息已注入当前回合：撤下“已引导等待注入”的边界提示，保留用户气泡。
					guidePending: undefined,
					text,
					timestamp: existingUser.timestamp ?? event.message.timestamp ?? event.timestamp,
				}
			: createConversationUserMessage({
					id: event.messageId,
					...(event.entryId ? { entryId: event.entryId } : {}),
					turnId: event.turnId,
					deliveryPhase: "completed",
					text,
					timestamp: event.message.timestamp ?? event.timestamp,
				});
	// Each user message inside a Turn opens the next assistant segment, like history projection.
	const segment = countTurnUserMessages(messages, event.turnId, event.messageId) + 1;
	const nextAssistantId = conversationAssistantMessageId(event.turnId, segment);
	const draft: AgentItem =
		reusesEmptyDraft && assistant?.kind === "agent"
			? withStableRenderKey(assistant, { ...assistant, id: nextAssistantId, turnId: event.turnId })
			: createConversationAgentMessage({
					id: nextAssistantId,
					turnId: event.turnId,
					phase: "streaming",
					text: "",
					blocks: [],
					timestamp: event.timestamp,
					startedAt: event.timestamp,
				});
	const next = messages
		.map((item, index) =>
			index === assistantIndex && !reusesEmptyDraft && item.kind === "agent" && item.endedAt === undefined
				? finishSegment(item, event.timestamp)
				: item,
		)
		.filter((_item, index) => index !== userIndex && !(reusesEmptyDraft && index === assistantIndex));
	const insertionIndex =
		userIndex >= 0
			? messages.slice(0, userIndex).filter((_item, index) => !(reusesEmptyDraft && index === assistantIndex)).length
			: reusesEmptyDraft
				? Math.min(assistantIndex, next.length)
				: assistant?.kind === "agent"
					? next.findIndex((item) => item.kind === "agent" && item.id === assistant.id) + 1
					: next.length;
	next.splice(insertionIndex, 0, committedUser);
	// The durable user message may already be followed by this segment (restored history).
	if (!next.some((item) => item.id === nextAssistantId)) next.splice(insertionIndex + 1, 0, draft);
	return {
		...state,
		items: next,
		queuedUsers: queued ? state.queuedUsers.filter((user) => user.id !== queued.id) : state.queuedUsers,
	};
}

/**
 * 正在跑的压缩块属于哪一个 assistant 项。
 *
 * Turn 中途插入新的用户消息（steering）会改变段号，当前 assistant 项随之切换；
 * 只看最新项会把之前开始的压缩块弄丢，导致摘要不再增长、结束事件永远落不了地。
 */
function findRunningCompactionItem(
	items: readonly ChatConversationItem[],
	turnId: string,
): { readonly index: number; readonly blockIndex: number } | undefined {
	for (let index = items.length - 1; index >= 0; index -= 1) {
		const item = items[index];
		if (item.kind !== "agent" || item.turnId !== turnId) continue;
		const blockIndex = findRunningCompaction(item.blocks);
		if (blockIndex >= 0) return { index, blockIndex };
	}
	return undefined;
}

function findRunningCompaction(blocks: readonly ContentBlock[]): number {
	for (let index = blocks.length - 1; index >= 0; index -= 1) {
		const block = blocks[index];
		if (block.type === "compaction" && block.status === "running") return index;
	}
	return -1;
}
/**
 * Automatic compaction runs inside the active Turn and shows as a step of its reply.
 * Manual compaction is a session fact between Turns; history shows it as a boundary.
 */
function applyCompactionEvent(
	state: ConversationFeedState,
	event: Extract<SessionEvent, { readonly type: "compaction.start" | "compaction.delta" | "compaction.end" }>,
): ConversationFeedState {
	if (!state.activeTurnId) return state;
	// A delta belongs to a step that already started, so only start/end carry the manual reason.
	if (event.type !== "compaction.delta" && event.reason === "manual") return state;
	const resolved = resolveTurnAssistant(state, state.activeTurnId, event.timestamp);
	// 开始事件总落在当前段；delta/end 可能属于本 Turn 更早的 assistant 项。
	const located =
		event.type === "compaction.start" ? undefined : findRunningCompactionItem(resolved.items, state.activeTurnId);
	const itemIndex = located?.index ?? resolved.index;
	const item = resolved.items[itemIndex] as AgentItem;
	const blocks = [...item.blocks];
	if (event.type === "compaction.start") {
		const stepId = `${item.id}:compaction:${event.eventId}`;
		// 重连后 runtime 会重放已发生的事实。同一步的开始事件再来一次时，这一行已经在页面上：
		// 再 push 一个同 id 的块会造成 React key 冲突，而且 delta 只落到最后一块，
		// 先到的那一行会永远停在 running。
		if (blocks.some((block) => block.type === "compaction" && block.id === stepId)) return state;
		blocks.push({ type: "compaction", id: stepId, status: "running" });
	} else if (event.type === "compaction.delta") {
		// The summary streams while the step runs, so readers can follow it before it settles.
		const deltaIndex = located?.blockIndex ?? findRunningCompaction(blocks);
		if (deltaIndex < 0) return state;
		const streaming = blocks[deltaIndex] as CompactionBlock;
		blocks[deltaIndex] = { ...streaming, summary: `${streaming.summary ?? ""}${event.text}` };
	} else {
		const index = located?.blockIndex ?? findRunningCompaction(blocks);
		if (index < 0) {
			if (event.cancelled) return withItems(resolved.state, resolved.items);
			// 开始事件可能落在订阅建立之前或被重连丢掉；成功/失败结果本身就带着摘要与
			// token 数，直接补一条已落定的压缩步骤，避免用户完全看不到这次压缩。
			const isSkipped = !event.success && (event.errorMessage?.startsWith("compaction.skipped.") ?? false);
			const skipReason =
				isSkipped && event.errorMessage ? event.errorMessage.replace("compaction.skipped.", "") : undefined;
			const settledId = `${item.id}:compaction:${event.eventId}`;
			// 同一结束事件被重放，或自动压缩同时从两个生产者各来一条成功结束（同一次压缩、
			// 不同 eventId）：只能在对话流里留下一行，不能叠出两个「上下文已压缩」。
			const alreadySettled = blocks.some(
				(block) =>
					block.type === "compaction" &&
					(block.id === settledId ||
						(event.success &&
							event.tokensBefore !== undefined &&
							block.status === "success" &&
							block.tokensBefore === event.tokensBefore)),
			);
			if (alreadySettled) return withItems(resolved.state, resolved.items);
			// 同一轮里没有进展时每次模型调用都会报一次 skipped；同因只留一条，不刷屏。
			if (
				isSkipped &&
				skipReason &&
				blocks.some(
					(block) => block.type === "compaction" && block.status === "skipped" && block.skipReason === skipReason,
				)
			) {
				return withItems(resolved.state, resolved.items);
			}
			const settledSummary =
				event.success && event.summary !== undefined ? toCompactionDisplaySummary(event.summary) : undefined;
			blocks.push({
				type: "compaction",
				id: settledId,
				status: event.success ? "success" : isSkipped ? "skipped" : "error",
				...(settledSummary ? { summary: settledSummary } : {}),
				...(event.tokensBefore === undefined ? {} : { tokensBefore: event.tokensBefore }),
				...(!event.success && !isSkipped && event.errorMessage ? { errorMessage: event.errorMessage } : {}),
				...(skipReason ? { skipReason } : {}),
			});
			return withItems(resolved.state, replaceAt(resolved.items, itemIndex, { ...item, blocks }));
		}
		const running = blocks[index] as CompactionBlock;
		if (event.cancelled) {
			blocks.splice(index, 1);
		} else if (event.success) {
			// 结束事件自带完整摘要（prefire 命中时全程没有 delta）——有它就以它为准，
			// 没有才沿用流式拼起来的部分，否则已完成的那一行永远是空的、展不开。
			const settled = event.summary === undefined ? running.summary : toCompactionDisplaySummary(event.summary);
			blocks[index] = {
				...running,
				status: "success",
				...(settled ? { summary: settled } : {}),
				...(event.tokensBefore === undefined ? {} : { tokensBefore: event.tokensBefore }),
			};
		} else {
			// 判断是否是"跳过"状态（errorMessage 以 compaction.skipped. 开头）
			const isSkipped = event.errorMessage?.startsWith("compaction.skipped.") ?? false;
			const skipReason =
				isSkipped && event.errorMessage ? event.errorMessage.replace("compaction.skipped.", "") : undefined;
			blocks[index] = {
				...running,
				status: isSkipped ? "skipped" : "error",
				...(event.errorMessage ? { errorMessage: isSkipped ? undefined : event.errorMessage } : {}),
				...(skipReason ? { skipReason } : {}),
			};
		}
	}
	return withItems(resolved.state, replaceAt(resolved.items, itemIndex, { ...item, blocks }));
}

/**
 * 末尾那条回复的 Turn 失败了，自动重试即将把它重跑一遍。等待期间这一行照常显示「进行中」，
 * 不再让每次尝试都把失败闪一下；重试彻底停下时才把那次失败还原回来。
 */
function startRetry(state: ConversationFeedState): ConversationFeedState {
	const index = findLastIndex(state.items, (item) => item.kind === "agent");
	const reply = state.items[index];
	if (reply?.kind !== "agent" || reply.phase !== "failed") return state;
	const blocks = reply.blocks.filter((block) => block.type !== "error");
	const waiting: AgentItem = {
		...reply,
		phase: "streaming",
		text: blocks.flatMap((block) => (block.type === "text" ? [block.text] : [])).join(""),
		blocks,
		endedAt: undefined,
		durationSeconds: undefined,
		modelRequestStartedAt: undefined,
	};
	return { ...state, items: replaceAt(state.items, index, waiting), awaitingRetry: reply };
}

/**
 * 自动重试把失败的 Turn 当成新 Turn 重跑：失败那条回复换上新 Turn 的身份继续写在同一行，
 * 与历史投影把多次尝试合并成一条回复时的口径一致。
 */
function continueRetriedReply(state: ConversationFeedState, turnId: string): ConversationFeedState {
	if (!state.awaitingRetry) return state;
	const index = awaitingRetryIndex(state.items, state.awaitingRetry);
	if (index < 0) return { ...state, awaitingRetry: null };
	const waiting = state.items[index] as AgentItem;
	const continued = withStableRenderKey(waiting, { ...waiting, id: currentAssistantId(state.items, turnId), turnId });
	return { ...state, items: replaceAt(state.items, index, continued), awaitingRetry: null };
}

/**
 * 重试停下了，等待中的那一行就是它原本的失败。
 *
 * 通常重试的 Turn 一开始就把回复接走了（`retry.start` → `turn.started`），这里是空的；
 * 剩下的是「重试开始的事件没送到 feed」这一种情况——那时先还原成最后一次已知的失败，
 * 紧接着的 Turn 终态会触发持久历史同步，用真正的结果把它纠正过来。
 */
function endRetry(state: ConversationFeedState): ConversationFeedState {
	const failed = state.awaitingRetry;
	if (!failed) return state;
	const index = awaitingRetryIndex(state.items, failed);
	if (index < 0) return { ...state, awaitingRetry: null };
	return { ...state, items: replaceAt(state.items, index, failed), awaitingRetry: null };
}

function awaitingRetryIndex(items: readonly ChatConversationItem[], failed: AgentItem): number {
	return findLastIndex(items, (item) => item.kind === "agent" && item.id === failed.id);
}

function hasPendingToolCall(message: AgentItem): boolean {
	return message.blocks.some((block) => block.type === "tool_call" && block.status === "pending");
}

/** Settle pending tools on a segment that already ended when a new steering segment began. */
function settleFinishedSegment(
	message: AgentItem,
	status: "success" | "error" | "cancelled",
	timestamp: number,
): AgentItem {
	const blocks = hasPendingToolCall(message) ? settlePendingToolCalls(message, status).blocks : message.blocks;
	if (message.endedAt !== undefined) {
		return blocks === message.blocks ? message : { ...message, blocks };
	}
	return {
		...message,
		blocks,
		phase: status === "cancelled" ? "aborted" : status === "error" ? "failed" : "completed",
		endedAt: timestamp,
		...(message.startedAt === undefined
			? {}
			: { durationSeconds: Math.max(0, timestamp - message.startedAt) / 1_000 }),
	};
}

/** Settle every assistant segment owned by the terminal Turn. */
function finishTurn(
	state: ConversationFeedState,
	event: Extract<
		SessionEvent,
		{ readonly type: "conversation.turn.completed" | "conversation.turn.cancelled" | "conversation.turn.failed" }
	>,
): ConversationFeedState {
	const activeTurnId = state.activeTurnId === event.turnId ? null : state.activeTurnId;
	const indexes: number[] = [];
	for (let index = 0; index < state.items.length; index++) {
		const candidate = state.items[index];
		if (candidate?.kind === "agent" && candidate.turnId === event.turnId) indexes.push(index);
	}
	const index = indexes.at(-1);
	const item = index === undefined ? undefined : state.items[index];
	if (index === undefined || item?.kind !== "agent") {
		return activeTurnId === state.activeTurnId ? state : { ...state, activeTurnId };
	}
	// A repeated or late terminal fact for a Turn that is already settled changes nothing.
	if (state.activeTurnId !== event.turnId && item.endedAt !== undefined) return state;
	let nextItems = state.items;
	let awaitingRetry = state.awaitingRetry;
	for (const segmentIndex of indexes) {
		const segment = nextItems[segmentIndex] as AgentItem;
		const isLast = segmentIndex === index;
		let settled: AgentItem;
		if (event.type === "conversation.turn.cancelled") {
			settled = isLast
				? abortConversationAgentMessage(segment, event.timestamp)
				: settleFinishedSegment(segment, "cancelled", event.timestamp);
		} else {
			const sourceBlocks =
				isLast && event.type === "conversation.turn.completed"
					? segment.blocks.filter(
							(block) => block.type !== "error" || block.attempts === undefined || block.turnId !== event.turnId,
						)
					: segment.blocks;
			const failed =
				event.type === "conversation.turn.failed" || sourceBlocks.some((block) => block.type === "error");
			const status = failed ? "error" : "success";
			const blocks = sourceBlocks.some((block) => block.type === "tool_call" && block.status === "pending")
				? settlePendingToolCalls({ ...segment, blocks: sourceBlocks }, status).blocks
				: sourceBlocks;
			if (!isLast && segment.endedAt !== undefined) {
				settled = blocks === segment.blocks ? segment : { ...segment, blocks };
			} else {
				settled = {
					...segment,
					blocks,
					phase: failed ? "failed" : "completed",
					endedAt: event.timestamp,
					...(segment.startedAt === undefined
						? {}
						: { durationSeconds: Math.max(0, event.timestamp - segment.startedAt) / 1_000 }),
				};
			}
		}
		if (segment.id === awaitingRetry?.id) awaitingRetry = null;
		if (settled !== segment) nextItems = replaceAt(nextItems, segmentIndex, settled);
	}
	// 正在等待自动重试的那一行被终态事件收尾了（另一个实例取消了这一轮就会这样），等待也随之结束；
	// 否则历史合并会一直跳过它，界面停在一条再也不会更新的回复上。
	return { ...state, items: nextItems, activeTurnId, awaitingRetry };
}

function finishSegment(message: AgentItem, endedAt: number): AgentItem {
	return {
		...message,
		phase: message.blocks.some((block) => block.type === "error") ? "failed" : "completed",
		endedAt,
		...(message.startedAt === undefined ? {} : { durationSeconds: Math.max(0, endedAt - message.startedAt) / 1_000 }),
	};
}

/**
 * The assistant message of a Turn's current segment. It is found by identity;
 * only a renderer-local draft at the tail may be adopted, and otherwise a new
 * message is appended.
 */
function resolveTurnAssistant(
	state: ConversationFeedState,
	turnId: string,
	timestamp: number,
): { readonly state: ConversationFeedState; readonly items: readonly ChatConversationItem[]; readonly index: number } {
	const items = state.items;
	const id = currentAssistantId(items, turnId);
	const index = findLastIndex(items, (item) => item.kind === "agent" && item.id === id);
	if (index >= 0) return { state, items, index };
	const tail = items.at(-1);
	if (isLocalDraft(tail)) {
		const adopted = withStableRenderKey(tail, { ...tail, id, turnId });
		return { state, items: replaceAt(items, items.length - 1, adopted), index: items.length - 1 };
	}
	const created = createConversationAgentMessage({
		id,
		turnId,
		phase: "streaming",
		text: "",
		blocks: [],
		timestamp,
		startedAt: timestamp,
	});
	return { state, items: [...items, created], index: items.length };
}

/**
 * Context committed before a reply produced anything is what started its Turn. Context the
 * running reply takes in between tool calls changes nothing on screen.
 */
function recordWakeReason(
	state: ConversationFeedState,
	event: Extract<SessionEvent, { readonly type: "conversation.context.appended" }>,
): ConversationFeedState {
	const resolved = resolveTurnAssistant(state, event.turnId, event.timestamp);
	const item = resolved.items[resolved.index] as AgentItem;
	if (item.blocks.length > 0 || item.text) return state;
	const wakeReasons = [...(item.wakeReasons ?? []), readConversationWakeReason(event.contextType, event.text)];
	return withItems(resolved.state, replaceAt(resolved.items, resolved.index, { ...item, wakeReasons }));
}

/** Count user messages of a Turn without allocating a filtered array on every streamed delta. */
function countTurnUserMessages(items: readonly ChatConversationItem[], turnId: string, excludeId?: string): number {
	let count = 0;
	for (const item of items) {
		if (item.kind === "user" && item.turnId === turnId && item.id !== excludeId) count += 1;
	}
	return count;
}

/** Segment numbering matches history projection: one segment per user message in the Turn. */
function currentAssistantId(items: readonly ChatConversationItem[], turnId: string): string {
	return conversationAssistantMessageId(turnId, countTurnUserMessages(items, turnId));
}

function isLocalDraft(item: ChatConversationItem | undefined): item is AgentItem {
	return (
		item?.kind === "agent" &&
		item.id.startsWith(LOCAL_ITEM_PREFIX) &&
		item.phase === "streaming" &&
		item.endedAt === undefined
	);
}

// ─── Local actions ───

function startPendingTurn(state: ConversationFeedState, startedAt: number): ConversationFeedState {
	const tail = state.items.at(-1);
	if (tail?.kind === "agent" && tail.phase === "streaming" && tail.endedAt === undefined) return state;
	const localSequence = state.localSequence + 1;
	const draft = createConversationAgentMessage({
		id: `${LOCAL_ITEM_PREFIX}${localSequence}`,
		phase: "streaming",
		text: "",
		blocks: [],
		timestamp: startedAt,
		startedAt,
	});
	return { ...state, items: [...state.items, draft], localSequence };
}

function attachFeed(
	state: ConversationFeedState,
	items: readonly ChatConversationItem[],
	revision: number,
	runningTurnId: string | undefined,
): ConversationFeedState {
	if (revision < state.historyRevision) return state;
	const inRunningTurn = (item: ChatConversationItem): boolean =>
		runningTurnId !== undefined && (item.kind === "agent" || item.kind === "user") && item.turnId === runningTurnId;
	const durable = runningTurnId ? items.filter((item) => !inRunningTurn(item)) : items;
	// The replay appends the running Turn's user messages again, follow-ups promoted from the
	// queue included, and each opens its own reply segment. Shown up front, they would all
	// precede the replayed replies. Their history metadata waits for that append instead.
	const queuedIds = new Set(state.queuedUsers.map((user) => user.id));
	const awaitingAppend = items.filter(
		(item): item is UserItem => item.kind === "user" && inRunningTurn(item) && !queuedIds.has(item.id),
	);
	// A new subscription restarts everything derived from Runtime events: agent messages
	// that history does not hold yet belong either to the replayed Turn or to a finished
	// Turn now in history. The running Turn's copy from a preview goes the same way.
	// What the user did locally (pending sends, local failures, a first-send draft) stays.
	const filtered = state.items.filter((item) => {
		if (item.kind !== "agent") return true;
		if (item.turnId === runningTurnId) return false;
		return state.durableIds.has(item.id) || item.id.startsWith(LOCAL_ITEM_PREFIX);
	});
	const kept = filtered.length === state.items.length ? state.items : filtered;
	const merged = mergeHistorySnapshot(
		{ ...state, items: kept, activeTurnId: null, awaitingRetry: null },
		durable,
		revision,
	);
	return {
		...merged,
		sequence: 0,
		awaitingRetry: null,
		prependedCount: 0,
		queuedUsers: awaitingAppend.length > 0 ? [...merged.queuedUsers, ...awaitingAppend] : merged.queuedUsers,
	};
}

function appendFeedError(
	state: ConversationFeedState,
	action: Extract<ConversationFeedAction, { readonly type: "error.appended" }>,
): ConversationFeedState {
	let next = state;
	let index: number;
	if (action.turnId) {
		const resolved = resolveTurnAssistant(state, action.turnId, action.timestamp);
		next = withItems(resolved.state, resolved.items);
		index = resolved.index;
	} else if (state.items.at(-1)?.kind === "agent") {
		index = state.items.length - 1;
	} else {
		const localSequence = state.localSequence + 1;
		const item = createConversationAgentMessage({
			id: `${LOCAL_ITEM_PREFIX}${localSequence}`,
			phase: "failed",
			text: "",
			blocks: [],
			timestamp: action.timestamp,
			startedAt: action.timestamp,
		});
		next = { ...state, items: [...state.items, item], localSequence };
		index = next.items.length - 1;
	}
	const target = next.items[index] as AgentItem;
	const blocks = [...target.blocks];
	const existingIndex = action.turnId
		? blocks.findIndex((block) => block.type === "error" && block.turnId === action.turnId)
		: -1;
	const existing = existingIndex >= 0 ? blocks[existingIndex] : undefined;
	if (existing?.type === "error") {
		blocks[existingIndex] = {
			...existing,
			text: action.message,
			// 持久化的 assistant 错误先到时只有原文，分类靠正则；turn.failed 随后把产品
			// 失败码补上，这时以码为准重算一次。
			...(action.details?.code ? { kind: classifyChatError(action.message, action.details.code) } : {}),
			...(action.attempts ? { attempts: action.attempts } : {}),
			...(action.details ? { details: { ...existing.details, ...action.details } } : {}),
		};
	} else {
		const last = blocks.at(-1);
		// The same local failure reported twice (IPC rejection and its error event) shows once.
		if (!action.turnId && last?.type === "error" && !last.turnId && last.text === action.message) return next;
		blocks.push({
			type: "error",
			id: `${target.id}:error:${blocks.length}`,
			...(action.turnId ? { turnId: action.turnId } : {}),
			text: action.message,
			kind: classifyChatError(action.message, action.details?.code),
			...(action.attempts ? { attempts: action.attempts } : {}),
			...(action.details ? { details: action.details } : {}),
		});
	}
	const settled: AgentItem =
		target.id.startsWith(LOCAL_ITEM_PREFIX) && !action.turnId ? { ...target, phase: "failed" } : target;
	return withItems(next, replaceAt(next.items, index, { ...settled, text: target.text || action.message, blocks }));
}

function updateUser(
	state: ConversationFeedState,
	id: string,
	patch: Partial<ConversationUserMessageViewModel>,
): ConversationFeedState {
	const index = state.items.findIndex((item) => item.kind === "user" && item.id === id);
	if (index >= 0) {
		const item = state.items[index] as UserItem;
		return withItems(state, replaceAt(state.items, index, { ...item, ...patch }));
	}
	const queuedIndex = state.queuedUsers.findIndex((user) => user.id === id);
	if (queuedIndex < 0) return state;
	const queuedUsers = [...state.queuedUsers];
	queuedUsers[queuedIndex] = { ...queuedUsers[queuedIndex], ...patch };
	return { ...state, queuedUsers };
}

function bindFeed(
	state: ConversationFeedState,
	runtimeId: string,
	outbox: ConversationFeedOutbox | undefined,
): ConversationFeedState {
	if (!outbox) return state.runtimeId === runtimeId ? state : { ...state, runtimeId };
	const present = new Set(state.items.map((item) => item.id));
	const queuedIds = new Set(state.queuedUsers.map((user) => user.id));
	return {
		...state,
		runtimeId,
		items: [...state.items, ...outbox.visible.filter((user) => !present.has(user.id))],
		queuedUsers: [...state.queuedUsers, ...outbox.queued.filter((user) => !queuedIds.has(user.id))],
	};
}

// ─── Helpers ───

function prependHistory(
	state: ConversationFeedState,
	incoming: readonly ChatConversationItem[],
): ConversationFeedState {
	if (incoming.length === 0) return state;
	const uniqueById = new Map<string, ChatConversationItem>();
	for (const item of incoming) if (!uniqueById.has(item.id)) uniqueById.set(item.id, item);
	const present = new Set(state.items.map((item) => item.id));
	const additions = [...uniqueById.values()].filter((item) => !present.has(item.id));
	let changed = false;
	const existing = state.items.map((item) => {
		const replacement = uniqueById.get(item.id);
		if (!replacement || !state.durableIds.has(item.id)) return item;
		// 分页窗口重新投影后，同一回复会包含更早一页补上的内容（更多块，或原有块补全了工具结果）。
		// 只在内容确实增长时替换，避免把随后增量同步到的更新版本退回旧投影。
		if (
			item.kind === "agent" &&
			replacement.kind === "agent" &&
			agentContentScore(replacement) > agentContentScore(item)
		) {
			changed = true;
			return withStableRenderKey(item, replacement);
		}
		return item;
	});
	if (additions.length === 0 && !changed) return state;
	const durableIds = new Set(state.durableIds);
	for (const item of uniqueById.values()) durableIds.add(item.id);
	const items = additions.length > 0 ? [...additions, ...existing] : existing;
	return { ...state, items, durableIds, prependedCount: state.prependedCount + additions.length };
}

/** 粗略的内容体量：块数与正文/工具结果文本长度，只用于判断新旧投影谁更完整。 */
function agentContentScore(item: AgentItem): number {
	let score = item.blocks.length + (item.text?.length ?? 0);
	for (const block of item.blocks) {
		if (block.type === "text" || block.type === "thinking") score += block.text?.length ?? 0;
		else if (block.type === "tool_call") score += (block.result?.length ?? 0) + (block.uiDetails?.diff?.length ?? 0);
	}
	return score;
}

function withItems(state: ConversationFeedState, items: readonly ChatConversationItem[]): ConversationFeedState {
	return items === state.items ? state : { ...state, items };
}

function upsertItem(items: readonly ChatConversationItem[], item: ChatConversationItem): ChatConversationItem[] {
	const index = items.findIndex((candidate) => candidate.id === item.id);
	return index >= 0 ? replaceAt(items, index, item) : [...items, item];
}

function replaceAt(
	items: readonly ChatConversationItem[],
	index: number,
	item: ChatConversationItem,
): ChatConversationItem[] {
	if (items[index] === item) return items as ChatConversationItem[];
	const next = [...items];
	next[index] = item;
	return next;
}

function removeAt(items: readonly ChatConversationItem[], index: number): ChatConversationItem[] {
	return [...items.slice(0, index), ...items.slice(index + 1)];
}

function findLastIndex(
	items: readonly ChatConversationItem[],
	predicate: (item: ChatConversationItem) => boolean,
): number {
	for (let index = items.length - 1; index >= 0; index--) if (predicate(items[index])) return index;
	return -1;
}

function messageText(
	content: Extract<SessionEvent, { readonly type: "conversation.message.appended" }>["message"]["content"],
): string {
	if (typeof content === "string") return content;
	return content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("");
}
