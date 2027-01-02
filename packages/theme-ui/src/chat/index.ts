import "../registry";
import type { ComponentType } from "react";
import type { InputBarBackground } from "./InputBarBackground";
import type { InputBarPlaceholder } from "./InputBarPlaceholder";
import type { NewSessionGuidingWordsProps, NewSessionHeroProps, NewSessionSkillBadgeRowProps } from "./NewSession";
import type { SkillCard } from "./SkillCard";
import type { TodoStatusBarView } from "./TodoStatusBarView";

declare module "@astravia-org/theme-sdk" {
	interface ThemeComponentRegistry {
		readonly "chat.inputBarBackground"?: typeof InputBarBackground;
		readonly "chat.inputBarPlaceholder"?: typeof InputBarPlaceholder;
		readonly "chat.newSessionGuidingWords"?: ComponentType<NewSessionGuidingWordsProps>;
		readonly "chat.newSessionHero"?: ComponentType<NewSessionHeroProps>;
		readonly "chat.newSessionSkillBadgeRow"?: ComponentType<NewSessionSkillBadgeRowProps>;
		readonly "chat.newSessionSkillCard"?: typeof SkillCard;
		readonly "chat.todoStatusBar"?: typeof TodoStatusBarView;
	}
}

export type { ActionButtonBarItem, ActionButtonBarViewProps } from "./ActionButtonBarView";
export { ActionButtonBarView } from "./ActionButtonBarView";
export type { AgentAvatarSize, AgentAvatarViewProps } from "./AgentAvatarView";
export { AgentAvatarView } from "./AgentAvatarView";
export {
	AnnotationAnswerPlaceholder,
	AnnotationComposer,
	AnnotationHistoryView,
	AnnotationQuoteView,
	AnnotationTurnView,
} from "./AnnotationViews";
export type { AppshotCardViewLabels, AppshotCardViewProps } from "./AppshotCardView";
export { AppshotCardView } from "./AppshotCardView";
export type {
	AskUserQuestionItem,
	AskUserQuestionOption,
	AskUserQuestionViewLabels,
	AskUserQuestionViewProps,
} from "./AskUserQuestionView";
export { AskUserQuestionView } from "./AskUserQuestionView";
export type { AssistantMessageFoldLabels } from "./AssistantMessageView";
export {
	AssistantMessage,
	AssistantMessageFold,
	AssistantMessagePredictingStatus,
	AssistantMessageProcessContainer,
	AssistantMessageStreamingStatus,
	StreamingIndicator,
} from "./AssistantMessageView";
export type {
	AtPanelClassNames,
	AtPanelEntryModel,
	AtPanelLabels,
	AtPanelViewProps,
} from "./AtPanelView";
export { AtPanelView } from "./AtPanelView";
export type { AnsiSpan, AnsiStyle } from "./ansi";
export { AnsiText, parseAnsi } from "./ansi";
export type { BackgroundTasksBadgeViewProps } from "./BackgroundTasksBadgeView";
export { BackgroundTasksBadgeView } from "./BackgroundTasksBadgeView";
export type {
	BashTerminalLabels,
	BashTerminalPrimitiveProps,
	BashTerminalRootProps,
	BashTerminalStatus,
} from "./BashTerminalCard";
export {
	BashTerminal,
	BashTerminalBackgroundTaskTail,
	BashTerminalCard,
	BashTerminalCommand,
	BashTerminalCopyAction,
	BashTerminalHeader,
	BashTerminalHeaderLabel,
	BashTerminalMeta,
	BashTerminalResult,
	BashTerminalRoot,
	BashTerminalStatusIcon,
} from "./BashTerminalCard";
export type { ChatExportHostViewProps } from "./ChatExportHostView";
export { ChatExportHostView } from "./ChatExportHostView";
export {
	ChatHeaderActionGroup,
	ChatHeaderActions,
	ChatHeaderBottomPanelAction,
	ChatHeaderExportAction,
	ChatHeaderPanelAction,
	ChatHeaderPinAction,
	ChatHeaderTerminalAction,
} from "./ChatHeaderActionsView";
export type { CompactionStepViewProps } from "./CompactionStepView";
export { CompactionStepView } from "./CompactionStepView";
export type { ComposerActionItem, ComposerActionRowViewProps } from "./ComposerActionRowView";
export { ComposerActionRowView } from "./ComposerActionRowView";
export type { ContextRingViewProps } from "./ContextRingView";
export { CIRCUMFERENCE as CONTEXT_RING_CIRCUMFERENCE, ContextRingView } from "./ContextRingView";
export type { CopyIconButtonLabels, CopyIconButtonProps } from "./CopyIconButton";
export { CopyIconButton } from "./CopyIconButton";
export {
	DefaultGuidingWords,
	NEW_SESSION_GUIDING_WORDS_SLOT_MIN_H_CLASS,
} from "./DefaultGuidingWords";
export {
	DefaultSkillBadgeRow,
	NEW_SESSION_SKILL_BADGE_SLOT_MIN_H_CLASS,
} from "./DefaultSkillBadgeRow";
export type { DrawerCardProps, DrawerTab } from "./DrawerCard";
export { DrawerCard } from "./DrawerCard";
export type {
	AnchorEditItemView,
	AnchorEditsFallbackViewProps,
	DiffLineKind,
	DiffLineView,
	DiffPreviewViewProps,
	EditTextFallbackViewProps,
} from "./EditDiffView";
export { AnchorEditsFallbackView, DiffPreviewView, EditTextFallbackView } from "./EditDiffView";
export type {
	ExecutionModeOptionView,
	ExecutionModeSelectorViewProps,
} from "./ExecutionModeSelectorView";
export { ExecutionModeSelectorView } from "./ExecutionModeSelectorView";
export type { ExportMessageListViewProps } from "./ExportMessageListView";
export { ExportMessageListView } from "./ExportMessageListView";
export type {
	GuideBadgeSwiperViewLabels,
	GuideBadgeSwiperViewProps,
	GuideBadgeViewItem,
} from "./GuideBadgeSwiperView";
export { GuideBadgeSwiperView } from "./GuideBadgeSwiperView";
export type {
	HeaderActionBarItem,
	HeaderActionBarLabels,
	HeaderActionBarViewProps,
	HeaderActionBehavior,
	HeaderActionPopoverApi,
	HeaderActionZone,
} from "./HeaderActionBarView";
export { HeaderActionBarView } from "./HeaderActionBarView";
export type { InlineTokenChipProps } from "./InlineTokenChip";
export { InlineTokenChip } from "./InlineTokenChip";
export type {
	InputActionBarItemView,
	InputActionBarViewModel,
	InputActionBarViewProps,
} from "./InputActionBarView";
export { InputActionBarView } from "./InputActionBarView";
export type { InputBarBackgroundProps } from "./InputBarBackground";
export { InputBarBackground } from "./InputBarBackground";
export type { InputBarCapsuleLabels, InputBarCapsuleProps } from "./InputBarCapsule";
export { InputBarCapsule } from "./InputBarCapsule";
export type {
	InputBarContextMenuViewLabels,
	InputBarContextMenuViewProps,
} from "./InputBarContextMenuView";
export { InputBarContextMenuView } from "./InputBarContextMenuView";
export type {
	InputBarPlaceholderClassNames,
	InputBarPlaceholderProps,
} from "./InputBarPlaceholder";
export { InputBarPlaceholder } from "./InputBarPlaceholder";
export type { InputBarToolbarButtonProps } from "./InputBarToolbarButton";
export { InputBarToolbarButton } from "./InputBarToolbarButton";
export type {
	KbFilterByTagsViewProps,
	KbFilterPageItem,
	KbListTagsViewProps,
	KbTagItem,
	KbWritePageViewProps,
} from "./KnowledgeToolViews";
export { KbFilterByTagsView, KbListTagsView, KbWritePageView } from "./KnowledgeToolViews";
export type { LiveThinkingViewProps } from "./LiveThinkingView";
export { LiveThinkingView } from "./LiveThinkingView";
export type { CopyButtonLabels } from "./MessageActions";
export {
	CopyButton,
	formatDuration,
	formatRelativeTime,
	formatTime,
	RelativeTimeLabel,
} from "./MessageActions";
export type { SegmentShellProps, ToolCallGroupViewProps } from "./MessageBlockSegmentsView";
export { ErrorBlockView, SegmentShell, ToolCallGroupView } from "./MessageBlockSegmentsView";
export type {
	CompactionBoundaryViewProps,
	DelegationNoticeViewProps,
	ForkOriginBannerViewProps,
	GuideMessageBoundaryViewProps,
	ModelSwitchBoundaryViewProps,
} from "./MessageBoundaryViews";
export {
	CompactionBoundaryView,
	DelegationNoticeView,
	ForkOriginBannerView,
	GuideMessageBoundaryView,
	ModelSwitchBoundaryView,
} from "./MessageBoundaryViews";
export type {
	MessageCardsTabItem,
	MessageCardsViewLabels,
	MessageCardsViewProps,
} from "./MessageCardsView";
export { MessageCardsView } from "./MessageCardsView";
export type {
	MessageFeedLayoutPrimitiveProps,
	MessageFeedListLayoutProps,
} from "./MessageFeedLayoutView";
export {
	MessageFeedLayout,
	MessageFeedLayoutFrame,
	MessageFeedLayoutLeftRail,
	MessageFeedLayoutList,
	MessageFeedLayoutRailContent,
	MessageFeedLayoutState,
	MessageFeedLayoutViewport,
	MessageFeedLayoutVirtualizer,
} from "./MessageFeedLayoutView";
export type {
	MessageFeedPrimitiveProps,
	MessageFeedRootProps,
	MessageFeedVirtualListProps,
} from "./MessageFeedView";
export {
	MessageFeed,
	MessageFeedFooter,
	MessageFeedRoot,
	MessageFeedVirtualList,
} from "./MessageFeedView";
export type {
	MessageInputDropZoneProps,
	MessageInputPrimitiveProps,
	MessageInputRootProps,
} from "./MessageInputView";
export {
	MessageInput,
	MessageInputContent,
	MessageInputDropZone,
	MessageInputRoot,
	MessageInputSurface,
	MessageInputToolbar,
	MessageInputToolbarLeading,
	MessageInputToolbarTrailing,
} from "./MessageInputView";
export type {
	MessageLayoutKind,
	MessageLayoutPrimitiveProps,
} from "./MessageLayoutView";
export {
	MessageLayout,
	MessageLayoutAfterBody,
	MessageLayoutBeforeBody,
	MessageLayoutEvent,
	MessageLayoutFooter,
	MessageLayoutHeader,
	MessageLayoutHeaderLeading,
	MessageLayoutIncoming,
	MessageLayoutIncomingSurface,
	MessageLayoutOutgoing,
	MessageLayoutOutgoingContent,
} from "./MessageLayoutView";
export type { MessageListFooterPrimitiveProps } from "./MessageListFooterView";
export {
	MessageListFooter,
	MessageListFooterCompacting,
	MessageListFooterPending,
	MessageListFooterPresence,
	MessageListFooterRetry,
	MessageListFooterRoot,
	MessageListFooterWaiting,
} from "./MessageListFooterView";
export type {
	MessageTimelineButtonProps,
	MessageTimelinePrimitiveProps,
	MessageTimelineTickProps,
} from "./MessageTimelineView";
export {
	MessageTimeline,
	MessageTimelineBody,
	MessageTimelineClose,
	MessageTimelineCount,
	MessageTimelineEmpty,
	MessageTimelineEntry,
	MessageTimelineEntryMatch,
	MessageTimelineEntryNumber,
	MessageTimelineEntryPreview,
	MessageTimelineEntryText,
	MessageTimelineNavigation,
	MessageTimelinePanel,
	MessageTimelinePanelHeader,
	MessageTimelinePanelHeading,
	MessageTimelinePanelPositioner,
	MessageTimelineRail,
	MessageTimelineRoot,
	MessageTimelineSearch,
	MessageTimelineSearchInput,
	MessageTimelineTick,
	MessageTimelineTickPreview,
	MessageTimelineTitle,
	MessageTimelineTrigger,
} from "./MessageTimelineView";
export type { MessageRootProps, MessageTextProps } from "./MessageView";
export {
	Message,
	MessageAuthor,
	MessageMeta,
	MessageRoot,
	MessageStatus,
} from "./MessageView";
export {
	MessageVisual,
	MessageVisualEventBubble,
	MessageVisualOutgoingBubble,
} from "./MessageVisualView";
export type {
	ModelSelectorLabels,
	ModelSelectorOptionView,
	ModelSelectorProviderGroup,
	ModelSelectorTargetItem,
	ModelSelectorTargets,
	ModelSelectorTriggerOverride,
	ModelSelectorTriggerVariant,
	ModelSelectorViewProps,
} from "./ModelSelectorView";
export { ModelSelectorView } from "./ModelSelectorView";
export type {
	NewSessionGuidingWordsGroup,
	NewSessionGuidingWordsProps,
	NewSessionHeroAvatar,
	NewSessionHeroIdentity,
	NewSessionHeroProps,
	NewSessionSelection,
	NewSessionSkillBadgeRowLabels,
	NewSessionSkillBadgeRowProps,
	NewSessionSkillItem,
	NewSessionSkillSelection,
} from "./NewSession";
export {
	NEW_SESSION_TEXTURE_MASK,
	NewSessionAmbientGlow,
	NewSessionBackground,
} from "./NewSessionBackground";
export type { NewSessionPageLayoutViewProps } from "./NewSessionPageLayoutView";
export { NewSessionPageLayoutView } from "./NewSessionPageLayoutView";
export type {
	NewSessionPickerRootProps,
	NewSessionPickerTriggerProps,
	NewSessionPickerValueProps,
} from "./NewSessionPicker";
export {
	NewSessionPicker,
	NewSessionPickerClear,
	NewSessionPickerContent,
	NewSessionPickerEmpty,
	NewSessionPickerError,
	NewSessionPickerFooter,
	NewSessionPickerGroup,
	NewSessionPickerItem,
	NewSessionPickerItemIcon,
	NewSessionPickerItemIndicator,
	NewSessionPickerItemText,
	NewSessionPickerLoading,
	NewSessionPickerRoot,
	NewSessionPickerSearch,
	NewSessionPickerTrigger,
	NewSessionPickerValue,
	NewSessionPickerViewport,
} from "./NewSessionPicker";
export type {
	ProgressGroupPrimitiveProps,
	ProgressGroupRootProps,
	ProgressGroupRowPrimitiveProps,
	ProgressGroupRowRootProps,
	ProgressGroupRowTriggerProps,
	ProgressGroupTriggerProps,
} from "./ProgressGroupView";
export {
	ProgressGroup,
	ProgressGroupChevron,
	ProgressGroupContent,
	ProgressGroupFrame,
	ProgressGroupRoot,
	ProgressGroupRowChevron,
	ProgressGroupRowContent,
	ProgressGroupRowFrame,
	ProgressGroupRowRoot,
	ProgressGroupRowStatus,
	ProgressGroupRowText,
	ProgressGroupRowTrigger,
	ProgressGroupStatus,
	ProgressGroupStickyHeader,
	ProgressGroupTitle,
	ProgressGroupTrigger,
} from "./ProgressGroupView";
export type {
	ProjectSelectorOptionView,
	ProjectSelectorViewLabels,
	ProjectSelectorViewProps,
} from "./ProjectSelectorView";
export { ProjectSelectorView } from "./ProjectSelectorView";
export type {
	QueueCardItem,
	QueueCardPausedBanner,
	QueueCardViewLabels,
	QueueCardViewProps,
} from "./QueueCardView";
export { QueueCardView } from "./QueueCardView";
export type { ReadImageViewProps } from "./ReadImageView";
export { ReadImageView } from "./ReadImageView";
export type { RemoteSessionBadgeViewProps } from "./RemoteSessionBadgeView";
export { RemoteSessionBadgeView } from "./RemoteSessionBadgeView";
export type {
	SandboxGrantsBadgeViewLabels,
	SandboxGrantsBadgeViewProps,
	SandboxGrantViewItem,
} from "./SandboxGrantsBadgeView";
export { SandboxGrantsBadgeView } from "./SandboxGrantsBadgeView";
export type {
	SandboxPermissionCardLabels,
	SandboxPermissionCardProps,
	SandboxPermissionRequestModel,
} from "./SandboxPermissionCard";
export { SandboxPermissionCard } from "./SandboxPermissionCard";
export type { SendButtonLabels, SendButtonProps } from "./SendButton";
export { SendButton } from "./SendButton";
export type {
	SessionDropDragKind,
	SessionDropZoneViewLabels,
	SessionDropZoneViewProps,
} from "./SessionDropZoneView";
export { SessionDropZoneView } from "./SessionDropZoneView";
export type { SessionViewerPageViewProps } from "./SessionViewerPageView";
export { SessionViewerPageView } from "./SessionViewerPageView";
export type { SkillCardClassNames, SkillCardModel, SkillCardProps } from "./SkillCard";
export { SkillCard } from "./SkillCard";
export type {
	SkillPromptAreaViewLabels,
	SkillPromptAreaViewProps,
} from "./SkillPromptAreaView";
export { SkillPromptAreaView } from "./SkillPromptAreaView";
export type { SuggestionBubblesViewProps } from "./SuggestionBubblesView";
export { SuggestionBubblesView } from "./SuggestionBubblesView";
export type { TeamMemberReplyCardViewProps, TeamMemberReplyState } from "./TeamMemberReplyCardView";
export { TeamMemberReplyCardView } from "./TeamMemberReplyCardView";
export type {
	InlineTokenAnnotation,
	InlineTokenPiece,
	InlineTokenSupport,
	TextBlockViewLabels,
	TextBlockViewProps,
} from "./TextBlockView";
export { TextBlockView } from "./TextBlockView";
export type { TextPreviewLabels, TextPreviewProps } from "./TextPreview";
export { TextPreview } from "./TextPreview";
export type {
	ThinkingBlockPrimitiveProps,
	ThinkingBlockRootProps,
	ThinkingBlockTriggerProps,
} from "./ThinkingBlockView";
export {
	ThinkingBlock,
	ThinkingBlockChevron,
	ThinkingBlockContent,
	ThinkingBlockFrame,
	ThinkingBlockIcon,
	ThinkingBlockLineCount,
	ThinkingBlockRoot,
	ThinkingBlockTitle,
	ThinkingBlockTrigger,
} from "./ThinkingBlockView";
export type { TodoCardItem, TodoCardLabels, TodoCardProps } from "./TodoCard";
export { TodoCard } from "./TodoCard";
export type {
	TodoStatusItem,
	TodoStatusSummary,
	TodoTimelineLabels,
	TodoTimelineProps,
} from "./TodoProgress";
export {
	selectTodoStatusSummary,
	TODO_PROGRESS_CSS,
	TodoProgressBar,
	TodoProgressStyles,
	TodoStatusDot,
	TodoTimeline,
	todoLabelSheenClassName,
	todoLabelSheenStyle,
} from "./TodoProgress";
export type { TodoStatusBarLabels, TodoStatusBarViewProps } from "./TodoStatusBarView";
export { TodoStatusBarView } from "./TodoStatusBarView";
export type {
	ToolCallPrimitiveProps,
	ToolCallRootProps,
	ToolCallTriggerProps,
} from "./ToolCallBlockView";
export {
	ToolCall,
	ToolCallBadge,
	ToolCallChevron,
	ToolCallContent,
	ToolCallDetail,
	ToolCallEmbedded,
	ToolCallFrame,
	ToolCallName,
	ToolCallPhase,
	ToolCallRoot,
	ToolCallServer,
	ToolCallStatusIcon,
	ToolCallTrigger,
} from "./ToolCallBlockView";
export type { UsageBarViewProps } from "./UsageBarView";
export { UsageBarView } from "./UsageBarView";
export type {
	UserMessageContextMenuViewLabels,
	UserMessageContextMenuViewProps,
} from "./UserMessageContextMenuView";
export { UserMessageContextMenuView } from "./UserMessageContextMenuView";
export type {
	UserMessageBranchSwitcherLabels,
	UserMessageEntryState,
	UserMessageViewLabels,
} from "./UserMessageView";
export {
	SettingsAssistBadgeView,
	SkillBadgeView,
	UserMessage,
	UserMessageAction,
	UserMessageActionBar,
	UserMessageBranchSwitcher,
	UserMessageFrame,
	UserMessageText,
} from "./UserMessageView";
export type {
	UseHorizontalDragScrollOptions,
	UseHorizontalDragScrollResult,
} from "./useHorizontalDragScroll";
export { useHorizontalDragScroll } from "./useHorizontalDragScroll";
export type { WorkflowFooterItem, WorkflowFooterItemsViewProps } from "./WorkflowFooterItemsView";
export { WorkflowFooterItemsView } from "./WorkflowFooterItemsView";
export type { WriteContentViewProps } from "./WriteContentView";
export { WriteContentView } from "./WriteContentView";
