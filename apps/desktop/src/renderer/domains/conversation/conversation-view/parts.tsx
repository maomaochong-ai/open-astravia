import { type ConversationParticipantViewModel, conversationItemRenderKey } from "@shared/conversation";
import { PerfMessageScrollProfiler } from "@shared/lib/perf-message-scroll-profiler";
import {
	perfMessageScrollEnabled,
	perfMessageScrollRecordItemSize,
	perfMessageScrollRecordRange,
	perfMessageScrollRecordTotalHeight,
} from "@shared/lib/perf-message-scroll";
import type { ChatConversationItem } from "@shared/store/chat-atoms";
import type { Usage } from "@astravia/ai/protocol";
import { MessageFeed } from "@astravia-org/theme-ui/chat/MessageFeedView";
import { MessageFeedLayout } from "@astravia-org/theme-ui/chat/MessageFeedLayoutView";
import { GlassButton } from "@astravia-org/ui/glass-button";
import { useConversationFeed } from "./feed";
import { memo, type ReactNode, useCallback, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import type { ListRange, SizeFunction } from "react-virtuoso";
import { buildMessageHeightEstimates, createMessageItemSizeRecorder } from "../components/message-list/message-height-estimates";
import { collectAgentUsages } from "../components/message-list/message-list-derived";
import { GuideMessageBoundary, ModelSwitchBoundary } from "../components/message-list/MessageItem";
import { MessageTimeline } from "../components/message-list/MessageTimeline";
import { lastUserMessageIndex } from "../components/message-list/earlierReplyFold";
import type { ReplySegment } from "../components/message-list/replySegments";
import { DefaultAgentMessage, DefaultEventMessage, DefaultUserMessage } from "./defaults";
import { ConversationRowDecorations } from "./extensions";
import { MessageRowBoundary } from "./message-row-boundary";
import { ConversationMessageScope } from "./message-scope";
import { type MessageTemplates, useMessageTemplates } from "./templates";
import { ConversationUsagesContext } from "./usages";
import { useConversationViewport } from "./viewport-frame";

const VIEWPORT_BUFFER = { top: 320, bottom: 80 };
const DEFAULT_FIRST_ITEM_INDEX = 0;

/** Templates for kinds the composition does not declare: read-only content with a copy action. */
const DEFAULT_TEMPLATES: Readonly<Record<ChatConversationItem["kind"], ReactNode>> = {
	user: <DefaultUserMessage />,
	agent: <DefaultAgentMessage />,
	event: <DefaultEventMessage />,
};

/**
 * Spacing and scroll anchor of one row; the last user message keeps room for its actions.
 *
 * 正文渲染的异常由这里的边界拦住：冒出去会被 route errorElement 换成整页错误页。
 */
function MessageRow({
	message,
	isLast,
	children,
}: {
	readonly message: ChatConversationItem;
	readonly isLast: boolean;
	readonly children: ReactNode;
}) {
	return (
		<div
			tabIndex={-1}
			data-entry-id={message.entryId ?? message.id}
			className={isLast && message.kind === "user" ? "pb-9" : "pb-5"}
		>
			<MessageRowBoundary resetKey={message.entryId ?? message.id}>{children}</MessageRowBoundary>
		</div>
	);
}

interface VirtualizerIdentityState {
	readonly feedKey: string | null;
	readonly itemIdentity: string;
	readonly generation: number;
}

function messageCollectionIdentity(messages: readonly ChatConversationItem[]): string {
	const first = messages.at(0);
	const last = messages.at(-1);
	return `${messages.length}:${first ? conversationItemRenderKey(first) : ""}:${last ? conversationItemRenderKey(last) : ""}`;
}

function useMessageVirtualizerKey(feedKey: string | null, messages: readonly ChatConversationItem[]): number {
	const itemIdentity = messageCollectionIdentity(messages);
	const identityRef = useRef<VirtualizerIdentityState | null>(null);
	const previous = identityRef.current;
	if (previous === null) {
		identityRef.current = { feedKey, itemIdentity, generation: 0 };
		return 0;
	}
	if (previous.feedKey === feedKey) {
		identityRef.current = { ...previous, itemIdentity };
		return previous.generation;
	}
	// A newly created conversation first has no durable path. Resolving that path must not
	// remount the same visible rows; switching between two actual conversations must reset
	// Virtuoso's index-based size tree so measurements cannot leak across conversations.
	const resolvesPendingConversation =
		previous.feedKey === null && feedKey !== null && previous.itemIdentity === itemIdentity;
	const generation = resolvesPendingConversation ? previous.generation : previous.generation + 1;
	identityRef.current = { feedKey, itemIdentity, generation };
	return generation;
}

interface TemplateRowProps {
	readonly template: ReactNode;
	readonly message: ChatConversationItem;
	readonly index: number;
	readonly isTail: boolean;
	readonly isLastUserMessage: boolean;
	readonly isEarlier: boolean;
	readonly participant?: ConversationParticipantViewModel;
	readonly replySegment?: ReplySegment;
}

/** One row rendered from a message template; memoized so only rows whose message changed re-render. */
const TemplateRow = memo(function TemplateRow({ template, ...row }: TemplateRowProps) {
	return <ConversationMessageScope row={row}>{template}</ConversationMessageScope>;
});

/**
 * The virtualized message rows. Declare `<Conversation.UserMessage>`,
 * `<Conversation.AgentMessage>` or `<Conversation.EventMessage>` as children to
 * give a kind its own structure; kinds without a template render read-only.
 */
export function ConversationMessages({ children }: { readonly children?: ReactNode }) {
	const { model, onItemsRendered } = useConversationViewport("Conversation.Messages");
	const templates: MessageTemplates = useMessageTemplates(children);
	const {
		messages,
		modelSwitchLabels,
		replySegments,
		scroll,
		tailMessageId,
		participantsById,
		feedKey,
		deferredContentReady,
		firstItemIndex,
		hasEarlierHistory,
		loadEarlierHistory,
	} = model;
	const diagnosticsEnabled = perfMessageScrollEnabled();
	const virtualizerKey = useMessageVirtualizerKey(feedKey, messages);
	const indexOffset = firstItemIndex ?? DEFAULT_FIRST_ITEM_INDEX;
	const heightEstimates = useMemo(() => buildMessageHeightEstimates(messages, feedKey), [messages, feedKey]);
	const itemSize = useMemo<SizeFunction>(() => {
		const measure = createMessageItemSizeRecorder(messages, feedKey);
		if (!diagnosticsEnabled) return measure;
		return (element, field) => {
			const measured = measure(element, field);
			if (field !== "offsetHeight") return measured;
			const index = Number.parseInt(element.dataset.index ?? "", 10);
			const estimated = Number.isInteger(index) ? heightEstimates[index] : undefined;
			if (estimated !== undefined) perfMessageScrollRecordItemSize(index, estimated, measured);
			return measured;
		};
	}, [diagnosticsEnabled, heightEstimates, messages, feedKey]);
	const handleRangeChanged = useCallback(
		(range: ListRange) => {
			if (diagnosticsEnabled) perfMessageScrollRecordRange(range);
		},
		[diagnosticsEnabled],
	);
	const handleStartReached = useCallback(() => {
		if (hasEarlierHistory) loadEarlierHistory?.();
	}, [hasEarlierHistory, loadEarlierHistory]);
	const handleTotalListHeightChange = useCallback(
		(height: number) => {
			scroll.onTotalListHeightChange(height);
			if (diagnosticsEnabled) perfMessageScrollRecordTotalHeight(height);
		},
		[diagnosticsEnabled, scroll.onTotalListHeightChange],
	);
	const lastUserIndex = useMemo(() => lastUserMessageIndex(messages), [messages]);
	const lastUserMessageId = messages[lastUserIndex]?.id ?? null;
	const sessionUsagesRef = useRef<readonly Usage[]>([]);
	sessionUsagesRef.current = useMemo<readonly Usage[]>(
		() => collectAgentUsages(deferredContentReady ? messages : messages.slice(-4), sessionUsagesRef.current),
		[deferredContentReady, messages],
	);
	const itemContent = useCallback(
		(index: number, message: ChatConversationItem) => {
			// Virtuoso 传入的是带 firstItemIndex 偏移的绝对索引；行内逻辑按数组位置计算。
			const position = index - indexOffset;
			const modelSwitchLabel = modelSwitchLabels.get(message.id);
			const participant = message.kind === "agent" ? participantsById.get(message.authorId) : undefined;
			const isTail = message.id === tailMessageId;
			const isLastUserMessage = message.id === lastUserMessageId;
			const replySegment = replySegments.get(message.id);
			return (
				<MessageRow message={message} isLast={position === messages.length - 1}>
					{modelSwitchLabel && <ModelSwitchBoundary {...modelSwitchLabel} />}
					{message.kind === "user" && message.guidePending ? <GuideMessageBoundary /> : null}
					<ConversationRowDecorations message={message}>
						<TemplateRow
							template={templates[message.kind] ?? DEFAULT_TEMPLATES[message.kind]}
							message={message}
							index={position}
							isTail={isTail}
							isLastUserMessage={isLastUserMessage}
							isEarlier={position < lastUserIndex}
							{...(participant ? { participant } : {})}
							{...(replySegment ? { replySegment } : {})}
						/>
					</ConversationRowDecorations>
				</MessageRow>
			);
		},
		[
			indexOffset,
			lastUserIndex,
			lastUserMessageId,
			messages.length,
			modelSwitchLabels,
			replySegments,
			tailMessageId,
			participantsById,
			templates,
		],
	);

	return (
		<ConversationUsagesContext.Provider value={sessionUsagesRef.current}>
			<MessageFeedLayout.Viewport>
				<PerfMessageScrollProfiler>
					<MessageFeedLayout.Virtualizer asChild>
						<MessageFeed.VirtualList
							key={virtualizerKey}
							virtuosoRef={scroll.virtuosoRef}
							restoreStateFrom={scroll.restoreStateFrom}
							scrollerRef={scroll.scrollerRef}
							items={messages}
							getKey={conversationItemRenderKey}
							firstItemIndex={indexOffset}
							{...(hasEarlierHistory ? { startReached: handleStartReached } : {})}
							atBottomStateChange={scroll.onAtBottomChange}
							totalListHeightChanged={handleTotalListHeightChange}
							followOutput={scroll.followOutput}
							atBottomThreshold={80}
							itemsRendered={onItemsRendered}
							{...(diagnosticsEnabled ? { rangeChanged: handleRangeChanged } : {})}
							overscan={0}
							increaseViewportBy={VIEWPORT_BUFFER}
							{...(indexOffset > 0 ? {} : { heightEstimates })}
							itemSize={itemSize}
							initialTopMostItemIndex={scroll.initialTopMostItemIndex}
						>
							{(message, index) => itemContent(index, message)}
						</MessageFeed.VirtualList>
					</MessageFeedLayout.Virtualizer>
				</PerfMessageScrollProfiler>
			</MessageFeedLayout.Viewport>
		</ConversationUsagesContext.Provider>
	);
}

/** Content after the last message, inside the scrolled list (waiting state, suggestions). */
export function ConversationFooter({ children }: { readonly children?: ReactNode }) {
	const feed = useConversationFeed("Conversation.Footer");
	const pendingLabel = feed.pendingLabel;
	// pending/创建中态只有一行 indicator，不需要给最后一条消息留的 64px 输入栏避让，
	// 否则 indicator 会悬在半空、距输入栏过远。
	const bottomPad = pendingLabel ? "pb-6" : "pb-16";
	return (
		<MessageFeed.Footer>
			<div className={bottomPad}>{children}</div>
		</MessageFeed.Footer>
	);
}


/**
 * Floating question index on the left edge of the conversation. It needs no
 * message-column width; below 52rem the column fills the area and it hides.
 */
export function ConversationTimelineRail() {
	const { model, activeIndex } = useConversationViewport("Conversation.TimelineRail");
	if (!model.deferredContentReady) return null;
	return (
		<MessageFeedLayout.LeftRail>
			<MessageFeedLayout.RailContent>
				<MessageTimeline
					key={model.feedKey ?? "message-timeline"}
					activeMessageIndex={activeIndex}
					messages={model.messages}
					onNavigate={model.scroll.scrollToMessage}
				/>
			</MessageFeedLayout.RailContent>
		</MessageFeedLayout.LeftRail>
	);
}

/** Shown once the reader is far enough from the newest message. */
export function ConversationScrollToBottom() {
	const { t } = useTranslation("chat");
	const { model } = useConversationViewport("Conversation.ScrollToBottom");
	if (!model.scroll.showScrollToBottom) return null;
	return (
		<GlassButton
			data-message-feed-floating=""
			blur={false}
			className="absolute bottom-3 left-1/2 z-30 h-8 w-8 -translate-x-1/2 text-foreground/70 hover:text-foreground"
			aria-label={t("messageList.scrollToBottom")}
			title={t("messageList.scrollToBottom")}
			icon={<span className="icon-[solar--arrow-down-linear] h-3.5 w-3.5" aria-hidden="true" />}
			onClick={model.scroll.scrollToBottom}
		/>
	);
}
