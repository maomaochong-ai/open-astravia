import type { SessionEvent } from "@astravia/runtime-core";
import { activeSessionStreamingAtom, retryProgressAtom } from "@shared/store/atoms";
import { useSetAtom } from "jotai";
import { type MutableRefObject, useCallback, useEffect, useRef } from "react";
import type { HistoryCursor } from "@/shared/history-delta";
import { fullHistoryToChat, getChatStreamOwner } from "../services/chat-service";
import type { ConversationFeedAction } from "../services/conversation-feed";
import { dispatchConversationFeed, nextConversationHistoryRevision } from "../services/conversation-feed-store";
import { isPagedHistoryActive, restartHistoryPagerFromEntries } from "../services/session-history-pager";
import { routeSessionEvent } from "./session-event-routes";
import type { ActiveSessionHandle } from "./session-manager-types";
import { usePromptPrediction } from "./usePromptPrediction";
import { useSessionStateEvents } from "./useSessionStateEvents";

// 约 25fps：100ms 一批在快速生成时肉眼可见地一格一格跳；再快会让长回复的
// Markdown 尾块解析跟随 60/120Hz 提交。稳定块冻结后只重解析尾块，40ms 足够流畅。
const DELTA_FLUSH_INTERVAL_MS = 40;

export interface SessionEventController {
	bumpSuggestionToken: (runtimeId: string) => void;
	createSessionEventHandler: (runtimeId: string) => (event: SessionEvent) => void;
	resetEventBuffers: () => void;
	/** Queue this Runtime's feed writes, in order, until its attach snapshot is applied. */
	holdFeedWrites: (runtimeId: string) => void;
	releaseFeedWrites: (runtimeId: string) => void;
	/** Seed the durable-history cursor from the attach snapshot so the first terminal event is incremental. */
	seedHistoryCursor: (runtimeId: string, cursor: HistoryCursor) => void;
}

interface SessionEventControllerOptions {
	activeSessionRef: MutableRefObject<ActiveSessionHandle | null>;
}

/** High-frequency stream fragments are batched; everything else is applied in order immediately. */
function isDeferrableFeedEvent(event: SessionEvent): boolean {
	return (
		event.channel === "assistant" &&
		(event.type === "text_delta" || event.type === "thinking_delta" || event.type === "toolcall_delta")
	);
}

/**
 * `start` 可能先于可用连接到达，`error` 是又一次失败；其余事件都意味着真的收到了输出。
 */
function provesModelReconnected(event: SessionEvent): boolean {
	return event.channel === "assistant" && event.type !== "start" && event.type !== "error";
}

/**
 * Routes one active session's Runtime events: message list events to the
 * conversation feed (batched), session-wide state to its atoms, and Turn
 * lifecycle facts to streaming state, history sync and prompt prediction.
 */
export function useSessionEventController({ activeSessionRef }: SessionEventControllerOptions): SessionEventController {
	const setActiveSessionStreaming = useSetAtom(activeSessionStreamingAtom);
	const setRetryProgress = useSetAtom(retryProgressAtom);
	const { bumpSuggestionToken, predictNextPrompts } = usePromptPrediction(activeSessionRef);
	const pendingFeedEventsRef = useRef<{ runtimeId: string; events: SessionEvent[] } | null>(null);
	const flushTimerRef = useRef<number | null>(null);
	const heldWritesRef = useRef<{ runtimeId: string; actions: ConversationFeedAction[] } | null>(null);
	const activeTurnIdRef = useRef<string | null>(null);
	// 历史重载是 O(历史长度) 的构建（IPC 反序列化 + fullHistoryToChat），Turn 密集收尾
	// 时两次同时在飞，大上下文下两份峰值叠在一起正是渲染进程被打崩的那条路径。
	// 同一 Runtime 串行化：在飞期间只记「还要再来一次」，回来后再跑最新一份。
	// `cursor` 是「已经看到哪里」，有了它每回合只收新增条目。
	const historySyncRef = useRef(new Map<string, HistorySyncEntry>());
	/** 每个 Runtime 的历史同步状态：飞行中的节流 + 已看到的游标。 */
	interface HistorySyncEntry {
		inFlight: boolean;
		queued: boolean;
		cursor: HistoryCursor | null;
	}

	const writeFeed = useCallback((action: ConversationFeedAction & { readonly runtimeId: string }) => {
		const held = heldWritesRef.current;
		if (held?.runtimeId === action.runtimeId) {
			held.actions.push(action);
			return;
		}
		dispatchConversationFeed(action);
	}, []);

	const flushFeedEvents = useCallback(() => {
		if (flushTimerRef.current !== null) {
			window.clearTimeout(flushTimerRef.current);
			flushTimerRef.current = null;
		}
		const pending = pendingFeedEventsRef.current;
		pendingFeedEventsRef.current = null;
		if (!pending || pending.events.length === 0) return;
		// The feed only accepts events of the Runtime it is bound to, so a stale
		// subscription cannot write into the session now on screen.
		writeFeed({ type: "runtime.events", runtimeId: pending.runtimeId, events: pending.events });
	}, [writeFeed]);

	const enqueueFeedEvent = useCallback(
		(runtimeId: string, event: SessionEvent) => {
			if (pendingFeedEventsRef.current && pendingFeedEventsRef.current.runtimeId !== runtimeId) flushFeedEvents();
			const pending = pendingFeedEventsRef.current ?? { runtimeId, events: [] };
			pending.events.push(event);
			pendingFeedEventsRef.current = pending;
			if (!isDeferrableFeedEvent(event)) {
				flushFeedEvents();
			} else if (flushTimerRef.current === null) {
				flushTimerRef.current = window.setTimeout(flushFeedEvents, DELTA_FLUSH_INTERVAL_MS);
			}
		},
		[flushFeedEvents],
	);

	const resetEventBuffers = useCallback(() => {
		if (flushTimerRef.current !== null) {
			window.clearTimeout(flushTimerRef.current);
			flushTimerRef.current = null;
		}
		pendingFeedEventsRef.current = null;
		heldWritesRef.current = null;
		activeTurnIdRef.current = null;
		historySyncRef.current.clear();
	}, []);

	const seedHistoryCursor = useCallback((runtimeId: string, cursor: HistoryCursor) => {
		const existing = historySyncRef.current.get(runtimeId);
		if (existing) {
			existing.cursor = cursor;
			return;
		}
		historySyncRef.current.set(runtimeId, { inFlight: false, queued: false, cursor });
	}, []);

	useEffect(() => resetEventBuffers, [resetEventBuffers]);

	const holdFeedWrites = useCallback(
		(runtimeId: string) => {
			flushFeedEvents();
			heldWritesRef.current = { runtimeId, actions: [] };
		},
		[flushFeedEvents],
	);

	const releaseFeedWrites = useCallback(
		(runtimeId: string) => {
			if (heldWritesRef.current?.runtimeId !== runtimeId) return;
			flushFeedEvents();
			const held = heldWritesRef.current;
			heldWritesRef.current = null;
			for (const action of held.actions) dispatchConversationFeed(action);
		},
		[flushFeedEvents],
	);

	/** Durable history supplies entry ids, branches and timing that live events do not carry. */
	const syncDurableHistory = useCallback(
		(runtimeId: string, context: string) => {
			const entry =
				historySyncRef.current.get(runtimeId) ??
				({ inFlight: false, queued: false, cursor: null } satisfies HistorySyncEntry);
			historySyncRef.current.set(runtimeId, entry);
			if (entry.inFlight) {
				// 已经有一次重载在飞：它落地时读的就是最新持久化结果，这里只确保「再来一次」。
				entry.queued = true;
				return;
			}
			const run = (reason: string): void => {
				entry.inFlight = true;
				const revision = nextConversationHistoryRevision();
				// 带游标要增量：每回合结束都全量重传会让「历史越长、每轮越慢」不可摊薄。
				// 主进程无法用增量表达时（改写/变短/游标失效）会回 full，那条依旧是快照语义。
				void window.astravia.session
					.getHistorySince(runtimeId, entry.cursor)
					.then((delta) => {
						if (delta.mode === "unchanged") {
							entry.cursor = { length: delta.length, anchorEntryId: delta.anchorEntryId };
							return;
						}
						let items: ReturnType<typeof fullHistoryToChat>;
						if (delta.mode === "full" && isPagedHistoryActive(runtimeId)) {
							// 分页会话遇到整份历史回传（编辑重发/分支切换/压缩）：只保留最新一页，
							// 其余继续按需加载，避免把整份大历史一次性提交回渲染进程。历史变短时
							// 也必须重启窗口，否则旧分页条目与 nextBefore 会让向上滚动把过期历史拼回来。
							const page = restartHistoryPagerFromEntries(runtimeId, delta.items);
							items = page ? fullHistoryToChat(page.items, page.turnSegments) : [];
						} else {
							items = fullHistoryToChat(delta.items);
						}
						if (delta.mode === "delta") writeFeed({ type: "history.appended", runtimeId, items, revision });
						else writeFeed({ type: "history.loaded", runtimeId, items, revision });
						entry.cursor = { length: delta.length, anchorEntryId: delta.anchorEntryId };
					})
					.catch((error) => {
						// 失败时丢掉游标：下一次争取一次性对齐，而不是沿着一个可疑的切点继续增量。
						entry.cursor = null;
						console.warn(`[useSessionManager] history refresh after ${reason} failed`, error);
					})
					.finally(() => {
						if (entry.queued) {
							entry.queued = false;
							run("a later terminal event");
							return;
						}
						entry.inFlight = false;
					});
			};
			run(context);
		},
		[writeFeed],
	);

	const applySessionStateEvent = useSessionStateEvents({ activeSessionRef, syncDurableHistory });

	const applyTurnLifecycle = useCallback(
		(runtimeId: string, event: SessionEvent) => {
			if (event.channel === "assistant") return;
			switch (event.type) {
				case "conversation.turn.started":
					// 新一轮开始：让上一轮的输入预测生成（若仍在飞）回填时作废。
					bumpSuggestionToken(runtimeId);
					activeTurnIdRef.current = event.turnId;
					setActiveSessionStreaming(true);
					return;
				case "conversation.turn.completed":
				case "conversation.turn.cancelled":
				case "conversation.turn.failed":
					setRetryProgress(null);
					// Only the running Turn's terminal fact ends streaming; a late one for an older Turn does not.
					if (activeTurnIdRef.current === null || activeTurnIdRef.current === event.turnId) {
						activeTurnIdRef.current = null;
						setActiveSessionStreaming(false);
					}
					syncDurableHistory(runtimeId, "Turn terminal");
					if (event.type === "conversation.turn.completed") predictNextPrompts(runtimeId);
					return;
				case "error":
					setRetryProgress(null);
					return;
				default:
					return;
			}
		},
		[bumpSuggestionToken, predictNextPrompts, setActiveSessionStreaming, setRetryProgress, syncDurableHistory],
	);

	const createSessionEventHandler = useCallback(
		(sessionId: string) => (event: SessionEvent) => {
			// Session-wide atoms hold only the session on screen: drop events once the user has
			// switched away. activeSessionRef is this instance's last opened session; the module
			// level owner is cleared the moment any openSession starts.
			if (activeSessionRef.current?.runtimeId !== sessionId) return;
			if (getChatStreamOwner() !== sessionId) return;
			switch (routeSessionEvent(event)) {
				case "conversation-feed":
					// retry.end 要等整个重试回合（含后续工具调用）跑完才到，界面不能只靠它收起提示。
					if (provesModelReconnected(event)) setRetryProgress(null);
					enqueueFeedEvent(sessionId, event);
					applyTurnLifecycle(sessionId, event);
					return;
				case "session-state":
					applySessionStateEvent(sessionId, event);
					return;
				case "both":
					enqueueFeedEvent(sessionId, event);
					applySessionStateEvent(sessionId, event);
					return;
				case "ignored":
					return;
			}
		},
		[activeSessionRef, applySessionStateEvent, applyTurnLifecycle, enqueueFeedEvent, setRetryProgress],
	);

	return {
		bumpSuggestionToken,
		createSessionEventHandler,
		resetEventBuffers,
		holdFeedWrites,
		releaseFeedWrites,
		seedHistoryCursor,
	};
}
