import type { ConversationParticipantViewModel } from "@shared/conversation";
import {
	activeSessionAtom,
	chatMessagesAtom,
	conversationFeedAtom,
	isConversationBusyAtom,
	pendingScrollToEntryAtom,
	promptPredictingAtom,
} from "@shared/store/atoms";
import type { ActivityWorkspace } from "@shared/workspace/activity-workspace";
import { atom, useAtomValue, useSetAtom } from "jotai";
import { selectAtom } from "jotai/utils";
import { useCallback, useMemo } from "react";
import { type ConversationFeed, createConversationFeed } from "../conversation-view";
import { FIRST_HISTORY_ITEM_INDEX, historyPagerAtom, loadEarlierHistory } from "../services/session-history-pager";
import { sessionUserMessageCommands } from "./session-user-message-commands";

const activeRuntimeIdAtom = selectAtom(activeSessionAtom, (session) => session?.runtimeId ?? null);
const activeSessionPathAtom = selectAtom(activeSessionAtom, (session) => session?.sessionPath ?? null);
// 虚拟列表对未知总数列表用递减的 firstItemIndex 锚定顶部插入；随 prependedCount 递减。
const firstHistoryItemIndexAtom = selectAtom(
	conversationFeedAtom,
	(feed) => FIRST_HISTORY_ITEM_INDEX - feed.prependedCount,
);
// 非分页会话保持 0 基索引；只有按需分页窗口才使用可递减的大索引基准。
const NO_FIRST_ITEM_INDEX = atom(0);

interface SessionConversationFeedInput {
	/** The session shown, by durable path (or a pending open's target path). */
	readonly key: string | null;
	readonly workspace: ActivityWorkspace;
	readonly participants?: readonly ConversationParticipantViewModel[];
	readonly pendingLabel?: string;
	readonly abort?: () => void;
}

/**
 * The active session as a conversation feed. Messages and streaming state are
 * the session atoms themselves, so the composed view subscribes to them and the
 * composition above it does not re-render on every streamed delta.
 */
export function useSessionConversationFeed({
	key,
	workspace,
	participants,
	pendingLabel,
	abort,
}: SessionConversationFeedInput): ConversationFeed {
	const runtimeId = useAtomValue(activeRuntimeIdAtom);
	const sessionPath = useAtomValue(activeSessionPathAtom);
	const pager = useAtomValue(historyPagerAtom);
	const scrollEntry = useAtomValue(pendingScrollToEntryAtom);
	const setScrollEntry = useSetAtom(pendingScrollToEntryAtom);
	const loadEarlier = useCallback(() => {
		void loadEarlierHistory(runtimeId ?? undefined);
	}, [runtimeId]);
	const pagerForRuntime = runtimeId !== null && pager.runtimeId === runtimeId;
	const hasEarlierHistory = pagerForRuntime && pager.hasEarlier;
	const onScrollTargetReached = useCallback(() => setScrollEntry(null), [setScrollEntry]);
	// 断网把回合停在半路时，重连后要能就地续写；只对当前展示的会话给这个动作，
	// 避免在旧快照上误续一个别的会话。
	const resumeInterruptedTurn = useCallback(() => {
		if (!runtimeId) return;
		void window.astravia.session.continue(runtimeId).catch(() => undefined);
	}, [runtimeId]);
	const retryFailedTurn = useCallback(() => {
		if (!runtimeId) return;
		void window.astravia.session.retry(runtimeId).catch(() => undefined);
	}, [runtimeId]);
	const predicting = useMemo(
		() => selectAtom(promptPredictingAtom, (map) => (runtimeId ? Boolean(map[runtimeId]) : false)),
		[runtimeId],
	);
	// Subagent cards belong to the Runtime only once the shown session is that Runtime's.
	const subagentRuntimeId = key && key === sessionPath ? (runtimeId ?? undefined) : undefined;
	const canResume = key !== null && key === sessionPath && runtimeId !== null;
	return useMemo(
		() =>
			createConversationFeed({
				key,
				items: chatMessagesAtom,
				firstItemIndex: pagerForRuntime ? firstHistoryItemIndexAtom : NO_FIRST_ITEM_INDEX,
				streaming: isConversationBusyAtom,
				predicting,
				workspace,
				...(participants ? { participants } : {}),
				...(pendingLabel ? { pendingLabel } : {}),
				...(scrollEntry ? { scrollTarget: { key: scrollEntry.entryId, onReached: onScrollTargetReached } } : {}),
				capabilities: {
					userMessageCommands: sessionUserMessageCommands,
					...(abort ? { abort } : {}),
					...(canResume ? { resumeInterruptedTurn, retryFailedTurn } : {}),
					...(subagentRuntimeId ? { subagentRuntimeId } : {}),
					...(hasEarlierHistory ? { hasEarlierHistory, loadEarlierHistory: loadEarlier } : {}),
				},
			}),
		[
			key,
			predicting,
			workspace,
			participants,
			pendingLabel,
			scrollEntry,
			onScrollTargetReached,
			abort,
			subagentRuntimeId,
			canResume,
			resumeInterruptedTurn,
			retryFailedTurn,
			pagerForRuntime,
			hasEarlierHistory,
			loadEarlier,
		],
	);
}
