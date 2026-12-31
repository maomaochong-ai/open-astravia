import type { ActivityPanelFrame } from "./ActivityPanelFrame";

declare module "@astravia-org/theme-sdk" {
	interface ThemeComponentRegistry {
		readonly "activity.panelFrame"?: typeof ActivityPanelFrame;
	}
}

export type {
	ActivityPanelBodyProps,
	ActivityPanelDesktopProps,
	ActivityPanelHeaderProps,
	ActivityPanelRootProps,
	ActivityPanelSheetProps,
	ActivityPanelSurfaceProps,
} from "./ActivityPanel";
export {
	ActivityPanel,
	ActivityPanelBody,
	ActivityPanelDesktop,
	ActivityPanelHeader,
	ActivityPanelResizeHandle,
	ActivityPanelRoot,
	ActivityPanelSheet,
	ActivityPanelSurface,
} from "./ActivityPanel";
export type { ActivityPanelFrameProps } from "./ActivityPanelFrame";
export { ActivityPanelFrame } from "./ActivityPanelFrame";
export type { ActivityStandaloneButtonProps } from "./ActivityStandaloneButton";
export { ActivityStandaloneButton } from "./ActivityStandaloneButton";
export type {
	BackgroundTaskStageViewLabels,
	BackgroundTaskStageViewProps,
} from "./BackgroundTaskStageView";
export {
	BACKGROUND_OUTPUT_MAX_SEGMENT_CHARS,
	BACKGROUND_OUTPUT_VIRTUALIZE_THRESHOLD,
	BackgroundTaskStageView,
	countOutputLines,
	splitOutputIntoDisplayLines,
} from "./BackgroundTaskStageView";
export type { BackgroundTasksSplitViewProps } from "./BackgroundTasksSplitView";
export { BackgroundTasksSplitView } from "./BackgroundTasksSplitView";
export type {
	BackgroundTaskStatus,
	BackgroundTasksTabPanelViewProps,
	BackgroundTaskViewItem,
	BackgroundWorkStatus,
	BackgroundWorkViewItem,
	McpTaskWorkStatus,
	McpTaskWorkViewItem,
	SubagentWorkStatus,
	SubagentWorkViewItem,
} from "./BackgroundTasksTabPanelView";
export {
	BackgroundTaskKindBadge,
	BackgroundTaskStatusIndicator,
	BackgroundTasksTabPanelView,
	isBackgroundWorkActive,
} from "./BackgroundTasksTabPanelView";
export type { BatchProgressTabPanelViewProps } from "./BatchProgressTabPanelView";
export { BatchProgressTabPanelView } from "./BatchProgressTabPanelView";
export type { BrowserPanelLabels, BrowserPanelViewProps } from "./BrowserPanelView";
export { BrowserPanelView } from "./BrowserPanelView";
export { BrowserSelectionView } from "./BrowserSelectionView";
export type { ChatTabPanelViewProps } from "./ChatTabPanelView";
export { ChatTabPanelView } from "./ChatTabPanelView";
export type { CodePreviewProps } from "./CodePreview";
export { CodePreview } from "./CodePreview";
export type { DebugSubTab, DebugTabPanelViewProps } from "./DebugTabPanelView";
export { DebugTabPanelView } from "./DebugTabPanelView";
export type { FileTabContentViewProps } from "./FileTabContentView";
export { FileTabContentView } from "./FileTabContentView";
export type {
	FloatingActivityTabViewProps,
	FloatingActivityTabViewRect,
} from "./FloatingActivityTabView";
export { FloatingActivityTabView } from "./FloatingActivityTabView";
export type { HtmlPreviewViewProps } from "./HtmlPreviewView";
export { HtmlPreviewView } from "./HtmlPreviewView";
export type {
	JourneyFileItem,
	JourneyPanelViewLabels,
	JourneyPanelViewState,
	JourneyStageViewItem,
	JourneyTransferViewItem,
	JourneyUserIdentity,
} from "./JourneyPanelView";
export { JourneyPanelView } from "./JourneyPanelView";
export type {
	KnowledgeHistoryPanelViewLabels,
	KnowledgeHistoryPanelViewProps,
	KnowledgeHistorySessionItem,
} from "./KnowledgeHistoryPanelView";
export { KnowledgeHistoryPanelView } from "./KnowledgeHistoryPanelView";
export type { MarkdownPreviewViewProps } from "./MarkdownPreviewView";
export { MarkdownPreviewView } from "./MarkdownPreviewView";
export type {
	HiddenTabEntryView,
	PluginTabPickerViewLabels,
	PluginTabPickerViewProps,
	TabPickerEntryView,
} from "./PluginTabPickerView";
export {
	DEFAULT_PLUGIN_TAB_ICON,
	PluginTabPickerView,
	TabMenuItem,
} from "./PluginTabPickerView";
export type {
	PortForwardViewItem,
	PortForwardViewStatus,
	PortRowViewItem,
	PortScanState,
	PortsTabPanelViewLabels,
	PortsTabPanelViewProps,
} from "./PortsTabPanelView";
export { PortsTabPanelView } from "./PortsTabPanelView";
export type {
	RequestHistoryItem,
	RequestHistorySubTabViewLabels,
	RequestHistorySubTabViewProps,
} from "./RequestHistorySubTabView";
export { RequestHistorySubTabView } from "./RequestHistorySubTabView";
export type {
	ScheduleExecutionTabPanelViewLabels,
	ScheduleExecutionTabPanelViewProps,
	ScheduleRecordItem,
	ScheduleSummaryCardItem,
	ScheduleTaskControlItem,
} from "./ScheduleExecutionTabPanelView";
export { ScheduleExecutionTabPanelView } from "./ScheduleExecutionTabPanelView";
export type {
	StandaloneAddableTabView,
	StandaloneTabItem,
	StandaloneTabsViewProps,
} from "./StandaloneTabsView";
export { StandaloneTabsView } from "./StandaloneTabsView";
export type { TodoTabPanelViewLabels, TodoTabPanelViewProps } from "./TodoTabPanelView";
export { TodoTabPanelView } from "./TodoTabPanelView";
export type {
	ToolCallFilterOption,
	ToolCallFilterValue,
	ToolCallsSubTabViewLabels,
	ToolCallsSubTabViewProps,
	ToolCallViewItem,
} from "./ToolCallsSubTabView";
export { ToolCallsSubTabView } from "./ToolCallsSubTabView";
export type { WorkflowSwitcherItem, WorkflowTabPanelViewProps } from "./WorkflowTabPanelView";
export { WorkflowTabPanelView } from "./WorkflowTabPanelView";
