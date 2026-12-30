import type { ConversationParticipantViewModel } from "@shared/conversation";
import type { ChatAgentMessageViewModel, ChatToolCallPresentationViewModel } from "@shared/store/chat-atoms";
import type { Usage } from "@astravia/ai/protocol";
import { useThemeSurface } from "@astravia-org/theme-sdk/appearance";
import { cn } from "@astravia-org/ui/utils";
import { ThemeSurface } from "@astravia-org/theme-ui/appearance/ThemeSurface";
import { AssistantMessage as AssistantMessagePrimitive } from "@astravia-org/theme-ui/chat/AssistantMessageView";
import { AgentAvatarView } from "@astravia-org/theme-ui/chat/AgentAvatarView";
import { Message } from "@astravia-org/theme-ui/chat/MessageView";
import { MessageLayout } from "@astravia-org/theme-ui/chat/MessageLayoutView";
import { ProgressGroup } from "@astravia-org/theme-ui/chat/ProgressGroupView";
import { FoldAway } from "@astravia-org/theme-ui/shared/FoldAway";
import { useAtomValue } from "jotai";
import { createContext, type ReactNode, useCallback, useContext, useId, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { MessageCardsHost } from "../components/MessageCardsHost";
import { CopyButton, formatTime, RelativeTimeLabel } from "../components/message-list/MessageActions";
import { SegmentRenderer } from "../components/message-list/MessageBlockSegments";
import { MessageTokenUsage } from "../components/message-list/MessageTokenUsage";
import { useExpansion } from "../components/message-list/expansionStore";
import { selectReplyActivity } from "../components/message-list/replyActivityModel";
import type { ReplySegment } from "../components/message-list/replySegments";
import { type BlockSegment, segmentKey } from "../components/message-list/messageBlockModel";
import { workSegmentKey } from "../components/message-list/progressGroupModel";
import { useToggleInPlace } from "../components/message-list/toggleInPlace";
import { formatTurnDuration } from "../components/message-list/turnDuration";
import type { AssistantMessageModel } from "../components/message-list/types";
import { WorkSegmentRenderer } from "../components/message-list/WorkSegmentRenderer";
import { useAssistantMessageModel } from "../hooks/useAssistantMessageModel";
import { AgentMessageWakeHeader } from "./agent-wake-header";
import { useConversationFeed } from "./feed";
import { useMessageRow } from "./message-scope";
import { ConversationUsagesContext } from "./usages";

/** What an agent message is rendered from, however its root obtained it. */
export interface AgentMessageInput {
	readonly message: ChatAgentMessageViewModel;
	readonly isTail: boolean;
	/** The user has sent another message since: only the conclusion stays in view. */
	readonly isEarlier?: boolean;
	/** The conversation has a running Turn. */
	readonly isStreaming: boolean;
	readonly exportMode?: boolean;
	readonly pendingLabel?: string;
	readonly participant?: ConversationParticipantViewModel;
	readonly predicting?: boolean;
	readonly openTeamMember?: (memberId: string) => void;
	readonly sessionUsages?: readonly Usage[];
	/** Place in a reply the agent resumed without a user message; absent for a reply of one message. */
	readonly replySegment?: ReplySegment;
}

interface FoldState {
	readonly count: number;
	readonly exportPanelId: string | undefined;
}

interface AgentMessageState {
	readonly input: AgentMessageInput;
	readonly model: AssistantMessageModel;
	readonly exportFoldPanelId: string | undefined;
	readonly labels: AgentMessageLabels;
	readonly isAwaitingFirstActivity: boolean;
	readonly fold: FoldState | null;
	/** Usage shown with the reply: the whole reply's on its last message. */
	readonly usages: readonly Usage[];
	readonly showTokenUsage: boolean;
	readonly hasActions: boolean;
	readonly presentationFor: (segment: BlockSegment) => ChatToolCallPresentationViewModel | undefined;
}

type AgentMessageLabels = ReturnType<typeof useAgentMessageLabels>;

function useAgentMessageLabels(stopped: boolean) {
	const { t } = useTranslation("chat");
	return useMemo(() => {
		const phrases = t("messageList.streamingPhrases", { returnObjects: true });
		return {
			processing: t("messageList.assistantMessage.processing"),
			stopped: t("messageList.assistantFoldTip.stopped"),
			predicting: t("messageList.assistantMessage.predicting"),
			// 被折走的过程里一个阶段都没有（例如只有零散的单次调用）时，不说数量。
			expandFold: (count: number) =>
				stopped
					? t("messageList.assistantFoldTip.stopped")
					: count === 0
					? t("messageList.assistantFoldTip.work.expandZero")
					: t("messageList.assistantFoldTip.work.expand", { count }),
			collapseFold: (count: number) =>
				stopped
					? t("messageList.assistantFoldTip.stopped")
					: count === 0
					? t("messageList.assistantFoldTip.work.collapseZero")
					: t("messageList.assistantFoldTip.work.collapse", { count }),
			doneFold: t("messageList.assistantFoldTip.done", { defaultValue: "完成" }),
			streamingPhrases: Array.isArray(phrases) ? (phrases as string[]) : [],
		};
	}, [t, stopped]);
}

function useAgentMessageInputState(input: AgentMessageInput): AgentMessageState {
	const { message, exportMode = false } = input;
	const generatedId = useId();
	const exportFoldPanelId = exportMode ? `export-assistant-fold-${generatedId}` : undefined;
	const model = useAssistantMessageModel({
		exportMode,
		isStreaming: input.isStreaming,
		isTailMessage: input.isTail,
		isEarlier: input.isEarlier ?? false,
		message,
		predicting: input.predicting ?? false,
	});
	const labels = useAgentMessageLabels(message.phase === "aborted" || message.phase === "failed");
	const hasBlocks = message.blocks.length > 0;
	const isAwaitingFirstActivity = model.isCurrentlyStreaming && !hasBlocks && (message.text?.length ?? 0) === 0;
	// 会话里没有整条回复的折叠条；导出的静态页面仍把过程收在它下面。
	const fold: FoldState | null =
		exportMode && model.foldData ? { count: model.workFoldCount, exportPanelId: exportFoldPanelId } : null;
	const toolCallPresentations = useMemo(
		() => new Map(message.toolCallPresentations?.map((presentation) => [presentation.toolCallId, presentation]) ?? []),
		[message.toolCallPresentations],
	);
	const presentationFor = useCallback(
		(segment: BlockSegment): ChatToolCallPresentationViewModel | undefined =>
			segment.type === "single" && segment.block.type === "tool_call"
				? toolCallPresentations.get(segment.block.toolCallId)
				: undefined,
		[toolCallPresentations],
	);
	const usages = input.replySegment?.replyUsages ?? message.usages ?? [];
	const showTokenUsage = !exportMode && usages.length > 0;
	return {
		input,
		model,
		exportFoldPanelId,
		labels,
		presentationFor,
		isAwaitingFirstActivity,
		fold,
		usages,
		showTokenUsage,
		hasActions: model.conclusionText.length > 0 || showTokenUsage,
	};
}

const AgentMessageContext = createContext<AgentMessageState | null>(null);

function useAgentMessagePart(part: string): AgentMessageState {
	const state = useContext(AgentMessageContext);
	if (!state) throw new Error(`${part} must be rendered inside <AgentMessage.Root>`);
	return state;
}

/**
 * Renders an agent message from explicit input, outside a conversation feed
 * (export, standalone previews). Inside `<Conversation.AgentMessage>` use
 * `<AgentMessage.Root>`, which takes the same input from the row and the feed.
 */
export function AgentMessageProvider({
	input,
	children,
}: {
	readonly input: AgentMessageInput;
	readonly children: ReactNode;
}) {
	const state = useAgentMessageInputState(input);
	const surface = useThemeSurface("chat.assistantMessage");
	return (
		<AgentMessageContext.Provider value={state}>
			<Message.Root>
				<MessageLayout.Incoming
					className={cn("group/agent-message", surface?.rootClassName)}
					data-theme-surface-root="chat.assistantMessage">
					<ThemeSurface slot="chat.assistantMessage" />
					<MessageLayout.IncomingSurface>{children}</MessageLayout.IncomingSurface>
				</MessageLayout.Incoming>
			</Message.Root>
		</AgentMessageContext.Provider>
	);
}

/** Whether the conversation's Runtime is predicting the next prompt; read only by the tail reply. */
function useFeedPredicting(isTail: boolean): boolean {
	const feed = useConversationFeed("AgentMessage.Root");
	const predicting = useAtomValue(feed.predicting);
	return isTail && predicting;
}

/** An agent reply in the row of the enclosing `<Conversation.AgentMessage>` template. */
function AgentMessageRoot({ children }: { readonly children?: ReactNode }) {
	const row = useMessageRow("AgentMessage.Root");
	const feed = useConversationFeed("AgentMessage.Root");
	const isStreaming = useAtomValue(feed.streaming);
	const predicting = useFeedPredicting(row.isTail);
	const sessionUsages = useContext(ConversationUsagesContext);
	const message = row.message.kind === "agent" ? row.message : null;
	if (!message) return null;
	const awaitingOutput =
		message.phase === "pending" || (message.phase === "streaming" && message.blocks.length === 0 && !message.text);
	return (
		<AgentMessageProvider
			input={{
				message,
				isTail: row.isTail,
				isEarlier: row.isEarlier ?? false,
				isStreaming,
				predicting,
				sessionUsages,
				...(awaitingOutput && feed.pendingLabel ? { pendingLabel: feed.pendingLabel } : {}),
				...(row.replySegment ? { replySegment: row.replySegment } : {}),
				...(row.participant ? { participant: row.participant } : {}),
				...(feed.capabilities.openTeamMember
					? { openTeamMember: feed.capabilities.openTeamMember }
					: {}),
			}}
		>
			{children}
		</AgentMessageProvider>
	);
}

/** What woke the agent, on a message that continues a reply; an ordinary reply starts with its content. */
function AgentMessageHeader() {
	const { input, model, labels } = useAgentMessagePart("AgentMessage.Header");
	const resumes = input.replySegment?.resumes;
	if (!resumes && !input.participant) return null;
	return (
		<>
			{input.participant ? (
				<MessageLayout.Header>
					<MessageLayout.HeaderLeading asChild>
						<AgentAvatarView
							name={input.participant.name}
							avatar={input.participant.avatar}
							active={model.isCurrentlyStreaming}
							size="lg"
						/>
					</MessageLayout.HeaderLeading>
					<Message.Author>{input.participant.name}</Message.Author>
				</MessageLayout.Header>
			) : null}
			{resumes ? (
				<AgentMessageWakeHeader
					message={input.message}
					previousEndedAt={resumes.previousEndedAt}
					durationAvailable={model.durationAvailable}
					status={model.isCurrentlyStreaming ? (input.pendingLabel ?? labels.processing) : undefined}
				/>
			) : null}
		</>
	);
}

/** In an export, the toggle for the process steps kept out of the answer; the page's own script opens it. */
function AgentMessageFold() {
	const { fold, labels } = useAgentMessagePart("AgentMessage.Fold");
	if (!fold) return null;
	return (
		<div className="flex flex-col">
			<AssistantMessagePrimitive.Fold
				count={fold.count}
				expanded={false}
				onToggle={() => {}}
				exportPanelId={fold.exportPanelId}
				labels={labels}
			/>
		</div>
	);
}

/** Stands for everything before the conclusion of an earlier reply; opens to show it again. */
function EarlierStepsToggle({
	durationSeconds,
	expanded,
	onToggle,
}: {
	readonly durationSeconds: number | undefined;
	readonly expanded: boolean;
	readonly onToggle: () => void;
}) {
	const { t } = useTranslation("chat");
	const toggleInPlace = useToggleInPlace(expanded, onToggle);
	const title = durationSeconds
		? t("messageList.progressGroup.workedFor", { duration: formatTurnDuration(durationSeconds, t) })
		: t("messageList.progressGroup.worked");
	return (
		<ProgressGroup.Root blockCount={1} done expanded={expanded} onToggle={toggleInPlace}>
			<ProgressGroup.Frame>
				<ProgressGroup.Trigger data-earlier-steps="">
					<ProgressGroup.Title>{title}</ProgressGroup.Title>
					<ProgressGroup.Chevron />
				</ProgressGroup.Trigger>
			</ProgressGroup.Frame>
		</ProgressGroup.Root>
	);
}

/**
 * The reply in the order it happened: every text stays visible, and the thinking and tool calls
 * between two texts share one row that opens to show the steps. Once the user has sent another
 * message, everything before the conclusion folds into one row.
 */
function AgentMessageContent() {
	const { input, model, exportFoldPanelId, isAwaitingFirstActivity, presentationFor } =
		useAgentMessagePart("AgentMessage.Content");
	const { message, exportMode = false } = input;
	const {
		segments,
		exportProcessSegments,
		streamingTailIndex,
		isCurrentlyStreaming,
		liveThinkingId,
		earlierSegmentKeys,
	} = model;
	const [earlierExpanded, toggleEarlier] = useExpansion(`earlier:${message.id}`);
	if (message.blocks.length === 0) {
		if (isAwaitingFirstActivity) return null;
		return (
			<div
				data-tail-content=""
				className="text-[14px] leading-[1.6] text-foreground"
				style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}
			>
				{message.text || "…"}
			</div>
		);
	}

	return (
		// 消息流据此让新行从状态标签上方逐渐露出（message-feed/tail-stage）。
		<div className="flex flex-col gap-0.5" data-tail-content="">
			{exportProcessSegments.length > 0 && (
				<div id={exportFoldPanelId} data-export-collapse-panel="" hidden className="flex flex-col gap-0.5">
					{exportProcessSegments.map((segment) => (
						<SegmentRenderer
							key={`export-${segmentKey(segment)}`}
							segment={segment}
							exportMode
						/>
					))}
				</div>
			)}
			{/* 与收起的内容同一条曲线：这一行长出来的同时下面在变矮，结论只往一个方向走。 */}
			{exportMode ? null : (
				<FoldAway key="earlier-toggle" folded={!earlierSegmentKeys}>
					<EarlierStepsToggle
						durationSeconds={message.durationSeconds}
						expanded={earlierExpanded}
						onToggle={toggleEarlier}
					/>
				</FoldAway>
			)}
			{segments.map((segment, index) => {
				const key = workSegmentKey(segment);
				const isLast = isCurrentlyStreaming && index === segments.length - 1;
				return (
					<FoldAway key={key} folded={!earlierExpanded && (earlierSegmentKeys?.has(key) ?? false)}>
						<WorkSegmentRenderer
							segment={segment}
							isStreamingTail={index === streamingTailIndex}
							isLiveActivity={isLast}
							liveThinkingId={liveThinkingId}
							presentation={presentationFor(segment as BlockSegment)}
							onTeamMemberOpen={input.openTeamMember}
							animateIn={isLast}
							exportMode={exportMode}
						/>
					</FoldAway>
				);
			})}
		</div>
	);
}

/** Status below the content: running from sending until the reply ends, or stopped by the user; a phase the host names comes first. */
function AgentMessageStreamingIndicator() {
	const { input, model, isAwaitingFirstActivity, labels } = useAgentMessagePart("AgentMessage.StreamingIndicator");
	if (!model.isCurrentlyStreaming) {
		// 被用户停下的回复没有收尾文字，在同一位置说明它为什么到此为止。
		if (input.message.phase !== "aborted" || input.exportMode) return null;
		return <div className="mt-2 text-[13px] text-muted-foreground/70">{labels.stopped}</div>;
	}
	const phrases = isAwaitingFirstActivity && input.pendingLabel ? [input.pendingLabel] : labels.streamingPhrases;
	return (
		// 独立成层：里面的头像与文字不随正文的小数行高重新取整（message-feed/tail-stage 只给它整像素位移）。
		<div className="mt-2 flex items-center will-change-transform">
			<AssistantMessagePrimitive.StreamingIndicator
				phrases={phrases}
				activity={selectReplyActivity(input.message.blocks, input.message.text)}
			/>
		</div>
	);
}

/**
 * Footer of a finished reply; hidden while it runs, when none of its parts apply, and on
 * a message the reply continues after (the reply's last message carries it).
 */
function AgentMessageActions({ children }: { readonly children?: ReactNode }) {
	const { model, input } = useAgentMessagePart("AgentMessage.Actions");
	if (model.isCurrentlyStreaming || input.replySegment?.continued) return null;
	return (
		<MessageLayout.Footer asChild>
			<div className="gap-2 [&:not(:has(>:not(:empty)))]:hidden">{children}</div>
		</MessageLayout.Footer>
	);
}

/** One row of reply actions (copy, usage, prediction, then time); collapses when empty. */
function AgentMessageActionBar({ children }: { readonly children?: ReactNode }) {
	return <div className="flex items-center gap-1 empty:hidden">{children}</div>;
}

/** Copies the reply's conclusion (its final text, without the process steps). */
function AgentMessageCopyAction() {
	const { model } = useAgentMessagePart("AgentMessage.CopyAction");
	if (model.conclusionText.length === 0) return null;
	return <CopyButton getText={() => model.conclusionText} />;
}

/** How long ago the reply ended, next to its other actions. */
function AgentMessageTime() {
	const { input, hasActions } = useAgentMessagePart("AgentMessage.Time");
	const endedAt = input.message.endedAt ?? input.message.timestamp;
	if (!hasActions || !endedAt) return null;
	return <RelativeTimeLabel endedAt={endedAt} />;
}

/**
 * When the reply started and how long it took. Shown only while the pointer (or focus) is on
 * the reply; it keeps its place, so nothing shifts. An export has no hover and always shows it.
 */
function AgentMessageTiming() {
	const { t } = useTranslation("chat");
	const { input, model } = useAgentMessagePart("AgentMessage.Timing");
	const { message, exportMode, replySegment } = input;
	const parts = [
		message.timestamp ? formatTime(message.timestamp) : "",
		// A resumed message already states its duration in the wake header.
		model.durationAvailable && !replySegment?.resumes ? formatTurnDuration(message.durationSeconds ?? 0, t) : "",
	].filter(Boolean);
	if (parts.length === 0) return null;
	return (
		<Message.Meta
			data-reply-timing=""
			className={cn(
				"whitespace-nowrap",
				!exportMode &&
					"opacity-0 transition-opacity duration-150 group-focus-within/agent-message:opacity-100 group-hover/agent-message:opacity-100",
			)}
		>
			{parts.join(" · ")}
		</Message.Meta>
	);
}

/** Tokens and cost of the reply, compared with the whole conversation. */
function AgentMessageTokenUsage() {
	const { input, usages, showTokenUsage } = useAgentMessagePart("AgentMessage.TokenUsage");
	if (!showTokenUsage) return null;
	return <MessageTokenUsage usages={usages} sessionUsages={input.sessionUsages} />;
}

/** Shown while the Runtime predicts the next prompt; sits before the hover-only timing, whose place looks empty. */
function AgentMessagePredictingStatus() {
	const { model, labels } = useAgentMessagePart("AgentMessage.PredictingStatus");
	if (!model.isPredicting) return null;
	return (
		<span className="mx-1 inline-flex whitespace-nowrap">
			<AssistantMessagePrimitive.PredictingStatus label={labels.predicting} />
		</span>
	);
}

/** Plugin and subagent cards produced by the reply. */
function AgentMessageCards() {
	const { input } = useAgentMessagePart("AgentMessage.Cards");
	return (
		<MessageLayout.AfterBody asChild>
			<div>
				<MessageCardsHost message={input.message} />
			</div>
		</MessageLayout.AfterBody>
	);
}

/** The standard layout of a reply, for templates that only add to or wrap it. */
export function AgentMessageBody() {
	return (
		<>
			<AgentMessageHeader />
			<AgentMessageFold />
			<div>
				<AgentMessageContent />
			</div>
			<AgentMessageStreamingIndicator />
			<AgentMessageActions>
				<AgentMessageActionBar>
					<AgentMessageCopyAction />
					<AgentMessageTokenUsage />
					<AgentMessagePredictingStatus />
					<AgentMessageTime />
					<AgentMessageTiming />
				</AgentMessageActionBar>
			</AgentMessageActions>
			<AgentMessageCards />
		</>
	);
}

/** Parts for `<Conversation.AgentMessage>` templates (ADR-0147). */
export const AgentMessage = {
	Root: AgentMessageRoot,
	Header: AgentMessageHeader,
	Fold: AgentMessageFold,
	Content: AgentMessageContent,
	StreamingIndicator: AgentMessageStreamingIndicator,
	Actions: AgentMessageActions,
	ActionBar: AgentMessageActionBar,
	CopyAction: AgentMessageCopyAction,
	Time: AgentMessageTime,
	Timing: AgentMessageTiming,
	TokenUsage: AgentMessageTokenUsage,
	PredictingStatus: AgentMessagePredictingStatus,
	Cards: AgentMessageCards,
	Body: AgentMessageBody,
} as const;

/** The reply rendered by the enclosing `<AgentMessage.Root>`, for custom parts. */
export function useAgentMessage(): ChatAgentMessageViewModel {
	return useAgentMessagePart("useAgentMessage").input.message;
}
