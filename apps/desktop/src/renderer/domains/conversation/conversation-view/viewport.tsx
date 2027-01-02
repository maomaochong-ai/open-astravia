import { PerfSessionSwitchProfiler } from "@shared/lib/perf-session-switch-profiler";
import { atom, useAtomValue } from "jotai";
import { type ReactNode, useMemo } from "react";
import { MessageCardsScope } from "../hooks/useMessageCardsHostModel";
import { useDeferredMessageEnhancements } from "../hooks/useDeferredMessageEnhancements";
import { useMessageListModel } from "../hooks/useMessageListModel";
import { useMessageListScrollModel } from "../hooks/useMessageListScrollModel";
import { useConversationFeed } from "./feed";
import { type ConversationViewportModel, ConversationViewportFrame } from "./viewport-frame";

/** Only the newest messages are derived until the first frame has settled. */
const INITIAL_DERIVATION_MESSAGE_COUNT = 4;
// 非分页会话保持 0 基索引（与 ADR-0147 的完整历史呈现一致）；只有按需分页窗口才用大索引基准。
const NO_FIRST_ITEM_INDEX = atom(0);

/**
 * Reads the conversation feed and prepares the viewport model: scroll following,
 * deferred derivations and model-switch boundaries. Its children are the parts
 * that make up the visible list (messages, footer, timeline, scroll button).
 */
export function ConversationViewport({ children }: { readonly children: ReactNode }) {
	const feed = useConversationFeed("Conversation.Viewport");
	const messages = useAtomValue(feed.items);
	const firstItemIndex = useAtomValue(feed.firstItemIndex ?? NO_FIRST_ITEM_INDEX);
	const isStreaming = useAtomValue(feed.streaming);
	const { hasEarlierHistory, loadEarlierHistory } = feed.capabilities;
	const scroll = useMessageListScrollModel({
		isStreaming,
		messages,
		sessionId: feed.key,
		initialTargetKey: feed.scrollTarget?.key,
		onInitialTargetHandled: feed.scrollTarget?.onReached,
	});
	const deferredContentReady = useDeferredMessageEnhancements(feed.key, messages.length > 0);
	const derivationMessages = useMemo(
		() => (deferredContentReady ? messages : messages.slice(-INITIAL_DERIVATION_MESSAGE_COUNT)),
		[deferredContentReady, messages],
	);
	const listModel = useMessageListModel(
		{
			messages,
			isStreaming,
			participants: feed.participants,
			onTeamMemberOpen: feed.capabilities.openTeamMember,
		},
		scroll,
		derivationMessages,
	);
	const model = useMemo<ConversationViewportModel>(
		() => ({
			...listModel,
			feedKey: feed.key,
			deferredContentReady,
			firstItemIndex,
			...(hasEarlierHistory !== undefined ? { hasEarlierHistory } : {}),
			...(loadEarlierHistory ? { loadEarlierHistory } : {}),
		}),
		[listModel, feed.key, deferredContentReady, firstItemIndex, hasEarlierHistory, loadEarlierHistory],
	);
	return (
		<MessageCardsScope scope={feed.key} messages={derivationMessages}>
			<PerfSessionSwitchProfiler id={`MessageList:${deferredContentReady ? "deferred-ready" : "tail-first"}`}>
				<ConversationViewportFrame model={model}>{children}</ConversationViewportFrame>
			</PerfSessionSwitchProfiler>
		</MessageCardsScope>
	);
}
