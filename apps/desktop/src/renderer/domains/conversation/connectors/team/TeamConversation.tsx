import type { ConversationParticipantViewModel } from "@shared/conversation";
import type { ChatConversationItem } from "@shared/store/chat-atoms";
import type { ActivityWorkspace } from "@shared/workspace/activity-workspace";
import { useMemo } from "react";
import { AnnotationScope } from "../../components/annotations/AnnotationScope";
import type { AnnotationSessionRef } from "../../components/annotations/useAnnotationModel";
import { SessionSelection } from "../../components/message-list/SessionSelection";
import { type ConversationCapabilities, Conversation, useSnapshotConversationFeed } from "../../conversation-view";
import { TeamUserMessage } from "./TeamUserMessage";

export interface TeamConversationProps {
	readonly feedKey: string;
	readonly messages: readonly ChatConversationItem[];
	readonly workspace: ActivityWorkspace;
	readonly isStreaming: boolean;
	readonly participants: readonly ConversationParticipantViewModel[];
	readonly pendingLabel?: string;
	readonly onOpenMember: (memberId: string) => void;
	/** 与单会话一致：选中文本后右键可复制或加入输入框。 */
	readonly onInsertText?: (text: string) => void;
	/** 批注作用在协调会话上；缺省时右键菜单不出「问问 AI」（与单会话同一能力）。 */
	readonly annotationSession?: AnnotationSessionRef;
	readonly capabilities?: ConversationCapabilities;
}

/**
 * A Team timeline: replies under each member's name and avatar, member reply
 * cards that open the member's conversation, and the question index.
 */
export function TeamConversation({
	feedKey,
	messages,
	workspace,
	isStreaming,
	participants,
	pendingLabel,
	onOpenMember,
	onInsertText,
	annotationSession,
	capabilities,
}: TeamConversationProps) {
	const feed = useSnapshotConversationFeed({
		key: feedKey,
		messages,
		isStreaming,
		workspace,
		participants,
		...(pendingLabel ? { pendingLabel } : {}),
		openTeamMember: onOpenMember,
		...(capabilities ? { capabilities } : {}),
	});
	const sourceEntryIds = useMemo(
		() => messages.flatMap((message) => (message.entryId ? [message.entryId] : [])),
		[messages],
	);
	return (
		<Conversation.Root feed={feed}>
			<AnnotationScope session={annotationSession ?? null} sourceEntryIds={sourceEntryIds}>
				<SessionSelection {...(onInsertText ? { onAddToInput: onInsertText } : {})}>
				<Conversation.Viewport>
					<Conversation.Messages>
						<Conversation.UserMessage>
							<TeamUserMessage />
						</Conversation.UserMessage>
					</Conversation.Messages>
					<Conversation.Footer />
					<Conversation.TimelineRail />
					<Conversation.ScrollToBottom />
				</Conversation.Viewport>
				</SessionSelection>
			</AnnotationScope>
		</Conversation.Root>
	);
}
