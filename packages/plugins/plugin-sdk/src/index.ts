/**
 * @astravia-org/plugin-sdk public surface.
 *
 * Implementation is split by domain under `src/*.ts`; this barrel re-exports
 * the stable package API. Prefer importing from `@astravia-org/plugin-sdk` rather
 * than deep paths.
 */

// Core primitives
export type { ConversationScenario } from "./scenario.js";
export { PLUGIN_PERMISSIONS } from "./permissions.js";
export type { PluginPermission } from "./permissions.js";
export type { Disposable } from "./disposable.js";
export type {
	PluginAgentManifest,
	PluginBrowserManifest,
	PluginCliProviderManifest,
	PluginOAuthProviderManifest,
	PluginServiceArtifact,
	PluginServicePlatform,
	PluginServiceProviderManifest,
	PluginServiceRuntimeKind,
	PluginManifest,
	PluginManifestInput,
	PluginManifestResourceReference,
	PluginMcpServerConfig,
	PluginNetworkManifest,
	PluginSkillPresentation,
	PluginSkillPresentationRule,
	PluginAppearanceImage,
	PluginAppIconManifest,
	PluginBackgroundManifest,
	PluginBackgroundSurface,
	PluginOrnamentManifest,
	PluginThemeBubble,
	PluginThemeColorToken,
	PluginThemeFile,
	PluginThemeManifest,
	PluginThemePairing,
	PluginThemeShadowToken,
	PluginThemeTokens,
} from "./manifest.js";

// File explorer
export type {
	PluginFileExplorerEntry,
	PluginWorkspaceRoot,
	PluginFileExplorerWhen,
	PluginFileExplorerActionContext,
	PluginFileExplorerContextMenuContribution,
	PluginFileExplorerToolbarContext,
	PluginFileExplorerToolbarContribution,
	PluginFileExplorerDecoration,
	PluginFileExplorerDecorationProvider,
	PluginFileExplorerChange,
	PluginFileExplorerRevealOptions,
	PluginFileExplorerApi,
} from "./file-explorer.js";
export type { PluginFileIconAssociations, PluginFileIconTheme } from "./file-explorer.js";

// Projects and spaces
export type { PluginProject, PluginProjectListOptions, PluginProjectsApi } from "./projects.js";
export type { PluginSpace, PluginSpacesApi } from "./projects.js";

// Conversation
export type {
	ConversationState,
	ConversationMessage,
	ConversationEvent,
	ConversationQueueState,
	CreateSessionOptions,
	PluginConversationApi,
	PluginConversationTurn,
	PluginConversationTurnAction,
	PluginConversationTurnArtifact,
	PluginConversationTurnPhase,
	PluginConversationTurnRecordRef,
	PluginConversationTurnSource,
	PluginConversationTurnStatus,
	PresentPluginConversationTurnOptions,
	SendPromptResult,
} from "./conversation.js";
export type {
	GenerationCallMetrics,
	GenerationMetricsSnapshot,
	GenerationPhase,
	GenerationTokenUsage,
	GenerationTurnMetrics,
} from "./generation-metrics.js";

// UI slots
export type {
	PluginGlobalSlotContribution,
	PluginAbilityDetailSlotContribution,
	PluginAbilityDetailSlotProps,
	PluginNavBadge,
	PluginNavBadgeTone,
	PluginWorkspaceViewProps,
	PluginOpenWorkspaceViewOptions,
	PluginWorkspaceViewContribution,
	PluginWorkspaceViewHeader,
	PluginSidebarState,
	PluginAudioMetadata,
	PluginPreviewUrlOptions,
	PluginPreviewFile,
	PluginPreviewFileRef,
	PluginFilePreviewProps,
	PluginFilePreviewContribution,
	PluginRecordMessage,
	PluginRecordViewContribution,
	PluginRecordViewProps,
	PluginOpenRecordViewOptions,
	PluginActivityTabContribution,
	PluginConversationDockOptions,
	PluginActivityTabMeta,
	PluginActivityTabMetaResult,
	PluginActivityTabScope,
	PluginBottomPanelContribution,
	PluginActivityTabRetention,
	PluginActivityTabTargetOptions,
	PluginActivityPanelWidthOptions,
	PluginCaptureRegion,
	PluginOpenActivityTabOptions,
	PluginPromptDecoration,
	PluginInputActionContribution,
	PluginNewSessionContext,
	PluginNewSessionContextActivation,
	PluginNewSessionContextContribution,
	PluginNewSessionTarget,
	CardDescriptor,
	PluginPendingToolCall,
	PluginCardProps,
	PluginCardRendererContribution,
	PluginToolCallSlotToolCall,
	PluginToolCallSlotProps,
	PluginToolCallSlotContribution,
	PluginTurnCardContribution,
	PluginNotifyOptions,
	PluginNotification,
	PluginHeaderActionContribution,
	PluginHeaderActionMenuItem,
	PluginHeaderActionMenuItemKind,
	PluginHeaderActionPopoverProps,
	PluginHeaderActionState,
	PluginHeaderActionContext,
	PluginHeaderActionTone,
	PluginHeaderActionPopover,
	PluginHeaderActionPopoverHost,
	PluginHeaderActionPopoverSize,
	PluginHeaderActionSurface,
	PluginUiApi,
} from "./ui.js";
export type {
	PluginComposerActionContext,
	PluginComposerActionContribution,
	PluginComposerActionState,
	PluginComposerActionSurface,
	PluginComposerDraftApi,
	PluginComposerTooltipLink,
} from "./composer-action.js";

// Keyboard shortcuts (host ShortcutScopeStack)
export type {
	PluginShortcutScopeKind,
	PluginShortcutWhen,
	PluginShortcutBinding,
	PluginShortcutScopeContribution,
	PluginRegisterShortcutScope,
	UsePluginShortcutScopeOptions,
} from "./shortcuts.js";
export { usePluginShortcutScope } from "./shortcuts.js";

// Agent runtime
export type {
	PluginJsonSchema,
	PluginAgentToolApi,
	PluginAgentToolRegistration,
	PluginSystemPromptBlock,
	PluginDynamicSystemPromptOperation,
	PluginSystemPromptMessage,
	PluginSystemPromptProviderContext,
	PluginSystemPromptBlockView,
	PluginAgentActions,
	PluginAgentHandlerContext,
	PluginAgentToolHandler,
	PluginCodingAgentHookEvent,
	PluginCodingAgentHookEventName,
	PluginReplyRejection,
	PluginCodingAgentHookEventOf,
	PluginCodingAgentHookHandler,
	PluginCodingAgentHookHandlerContext,
	PluginCodingAgentHookRegistration,
	PluginCodingAgentHookResult,
	PluginCodingAgentHookTool,
	PluginCodingAgentPermissionMode,
	PluginSystemPromptProviderHandler,
	PluginSystemPromptProviderRegistration,
	PluginContinuationResult,
	PluginContinuationHandler,
	PluginContinuationRegistration,
	PluginAgentApi,
} from "./agent.js";
export { PLUGIN_CODING_AGENT_HOOK_EVENT_NAMES } from "./agent.js";

// App actions
export type {
	PluginAppActionEffect,
	PluginAppActionExample,
	PluginAppActionHandlerContext,
	PluginAppActionHandler,
	PluginAppActionReadyHandler,
	PluginAppActionApprovalPresentation,
	PluginAppActionApproval,
	PluginAppActionRegistration,
	PluginAppActionUsage,
	PluginAppActionsApi,
} from "./app-actions.js";
export { PluginAppActionError } from "./app-actions.js";

// Host-managed AI
export type {
	PluginAiApi,
	PluginAiChatAssistantMessage,
	PluginAiChatMessage,
	PluginAiChatRequest,
	PluginAiChatResult,
	PluginAiChatTool,
	PluginAiChatToolResultMessage,
	PluginAiChatUserMessage,
	PluginAiCompleteRequest,
	PluginAiCompleteResult,
	PluginAiErrorCode,
	PluginAiFailure,
	PluginAiStreamOptions,
	PluginAiTextDeltaEvent,
	PluginAiModel,
	PluginAiModelListResult,
	PluginAiToolCall,
	PluginAiUsage,
} from "./ai.js";
export { PluginAiError } from "./ai.js";


// Official host capabilities
export type {
	PluginOfficialGeneralSettings,
	PluginOfficialGeneralSettingsUpdate,
	PluginOfficialExperimentalSettings,
	PluginOfficialImageGenerationSettings,
	PluginOfficialImageGenerationSettingsUpdate,
	PluginOfficialVideoGenerationSettings,
	PluginOfficialVideoGenerationSettingsUpdate,
	PluginOfficialDownloadItem,
	PluginOfficialStorageScan,
	PluginOfficialStorageCleanResult,
	PluginOfficialUpdaterState,
	PluginOfficialWebhookKind,
	PluginOfficialWebhookEndpoint,
	PluginOfficialWebhookProvider,
	PluginOfficialWebhookCreateInput,
	PluginOfficialWebhookUpdateInput,
	PluginOfficialWebhookMessage,
	PluginOfficialWebhookSendResult,
	PluginOfficialSkillInfo,
	PluginOfficialSwarmSkill,
	PluginOfficialSwarmSkillDraft,
	PluginOfficialSwarmSkillPatch,
	PluginOfficialInstalledSkill,
	PluginOfficialShortcutBinding,
	PluginOfficialQuickPanelSettings,
	PluginOfficialImStatus,
	PluginOfficialImLog,
	PluginOfficialMcpTarget,
	PluginOfficialMcpServerSummary,
	PluginOfficialMcpServerDetail,
	PluginOfficialMcpUpsertData,
	PluginOfficialExecutionMode,
	PluginOfficialSelectedSkill,
	PluginOfficialBatchProjectCreateData,
	PluginOfficialBatchProjectUpdateData,
	PluginOfficialSchedulerModel,
	PluginOfficialSchedulerNotification,
	PluginOfficialSchedulerPrecheck,
	PluginOfficialSchedulerRunTarget,
	PluginOfficialSchedulerSchedule,
	PluginOfficialSchedulerTaskCreateData,
	PluginOfficialSchedulerTaskUpdateData,
	PluginOfficialModelSummary,
	PluginOfficialProviderSummary,
	PluginOfficialProviderDetail,
	PluginOfficialProviderUpsertData,
	PluginOfficialProjectEntry,
	PluginOfficialSessionHandle,
	PluginOfficialNavigationOpenInput,
	PluginOfficialOpenFilesOptions,
	PluginOfficialOpenedFile,
	PluginOfficialSessionAccess,
	PluginOfficialSessionRunningEvent,
	PluginOfficialSessionSummary,
	PluginOfficialPluginSummary,
	PluginOfficialKnowledgeBase,
	PluginOfficialKnowledgeProcessingSettings,
	PluginOfficialApi,
} from "./official.js";

// Files / command / images / secrets
export type {
	PluginFsEntry,
	PluginFsFileRef,
	PluginFsGrant,
	PluginFsGrantAccess,
	PluginFsPickDirectoryOptions,
	PluginFsPickFileOptions,
	PluginFsListFilesRecursiveOptions,
	PluginFsBinaryReadResult,
	PluginFsStatResult,
	PluginFsReadResult,
	PluginFsApi,
} from "./fs.js";
export type {
	PluginCommandRunOptions,
	PluginCommandRunResult,
	PluginCommandSpawnOptions,
	PluginCommandSpawnExit,
	PluginCommandSpawnStatus,
	PluginCommandSpawnHandle,
	PluginCommandApi,
} from "./command.js";
export type {
	PluginExternalApplication,
	PluginExternalApplicationKind,
	PluginShellApi,
} from "./shell.js";
export type {
	PluginCliProviderApi,
	PluginCliProviderPhase,
	PluginCliProviderStatus,
} from "./cli-provider.js";
export type {
	PluginServiceApi,
	PluginServiceArtifactPayload,
	PluginServiceConnection,
	PluginServiceHostPlatform,
	PluginServicePhase,
	PluginServiceRequest,
	PluginServiceResponse,
	PluginServiceStatus,
	PluginServiceDataEncoding,
} from "./service-provider.js";
export type {
	PluginGatewayModel,
	PluginGatewayProvider,
	PluginModelDefinition,
	PluginModelProviderConfig,
	PluginModelsApi,
	PluginProviderGateway,
} from "./models.js";
export type {
	PluginBrowserAction,
	PluginBrowserActionResult,
	PluginBrowserApi,
	PluginBuiltinBrowserApi,
	PluginBrowserPageState,
	PluginBrowserProfile,
	PluginBrowserRuntimePhase,
	PluginBrowserRuntimeStatus,
	PluginBrowserScreenshot,
	PluginBrowserSession,
	PluginBrowserSessionOptions,
	PluginBrowserSessionStatus,
	PluginBrowserSnapshot,
	PluginBrowserSource,
	PluginBrowserTextContent,
} from "./browser.js";
export type {
	PluginDesktopAction,
	PluginDesktopActionResult,
	PluginDesktopActInput,
	PluginDesktopControlApi,
	PluginDesktopElement,
	PluginDesktopElementSnapshot,
	PluginDesktopElementSnapshotInput,
	PluginDesktopLaunchAppInput,
	PluginDesktopLaunchAppResult,
	PluginDesktopOverlayAnnotation,
	PluginDesktopOverlayBox,
	PluginDesktopOverlayInput,
	PluginDesktopPermissionKind,
	PluginDesktopPermissionRequestInput,
	PluginDesktopPermissionRequestResult,
	PluginDesktopPermissionStatus,
	PluginDesktopScreenSnapshot,
	PluginDesktopScreenSnapshotInput,
	PluginDesktopTarget,
} from "./desktop-control.js";
export type {
	PluginSpeechApi,
	PluginSpeechErrorCode,
	PluginSpeechEvent,
	PluginSpeechPhase,
	PluginSpeechStatus,
} from "./speech.js";
export type {
	PluginDownloadEvent,
	PluginDownloadItem,
	PluginDownloadsApi,
	PluginDownloadStartParams,
	PluginDownloadStatus,
	PluginModelSourceFile,
	PluginModelSourceMirrorMode,
	PluginModelSourceRequest,
	PluginModelSourceResult,
} from "./downloads.js";
export type {
	PluginCaptureApi,
	PluginOffscreenCaptureOptions,
	PluginOffscreenCaptureResult,
} from "./capture.js";
export type { PluginImageRef } from "./images.js";
export type {
	PluginArtifactDestination,
	PluginArtifactRef,
	PluginArtifactsApi,
	PluginPersistedArtifact,
} from "./artifacts.js";
export type {
	PluginJob,
	PluginJobFailure,
	PluginJobProgress,
	PluginJobRef,
	PluginJobsApi,
	PluginJobStatus,
	PluginJobWaitOptions,
} from "./jobs.js";
export type {
	PluginMediaApi,
	PluginMediaArtifact,
	PluginMediaCapability,
	PluginMediaComposeRequest,
	PluginMediaDimensions,
	PluginMediaErrorCode,
	PluginMediaFailure,
	PluginMediaGenerateRequest,
	PluginMediaGenerationInputSlot,
	PluginMediaGenerationMode,
	PluginMediaGenerationModeCapability,
	PluginMediaInput,
	PluginMediaInputSource,
	PluginMediaInputUploadRequest,
	PluginMediaJob,
	PluginMediaKind,
	PluginMediaOperation,
	PluginMediaOutput,
	PluginMediaOutputKind,
	PluginMediaProviderDescriptor,
	PluginMediaGenerationModelDescriptor,
	PluginMediaProviderArtifact,
	PluginMediaProviderArtifactSource,
	PluginMediaProviderHandlerContext,
	PluginMediaProviderInput,
	PluginMediaProviderJob,
	PluginMediaProviderRegistration,
	PluginMediaProviderSubmitRequest,
	PluginMediaSubmitRequest,
	PluginMediaTranscodeRequest,
	PluginMediaTransferResponse,
} from "./media.js";
// OCR Provider protocol
export type {
	OcrBlock,
	OcrClient,
	OcrErrorCode,
	OcrItemResult,
	OcrInput,
	OcrProgress,
	OcrProviderContext,
	OcrProviderDescriptor,
	OcrProviderInput,
	OcrProviderRegistration,
	OcrProviderRequest,
	OcrProviderResult,
	OcrRequest,
	OcrResult,
	OcrTransferResponse,
	OcrUploadRequest,
} from "./ocr.js";
export { PluginMediaError } from "./media.js";
export type {
	PluginPromptAttachment,
	PluginPromptContext,
	PluginPromptContextJsonValue,
} from "./prompt-attachment.js";
export { definePluginPromptContext } from "./prompt-attachment.js";
export type {
	PluginNetworkApi,
	PluginNetworkBody,
	PluginNetworkRequest,
	PluginNetworkResponse,
} from "./network.js";
export type { PluginGatewayApi, PluginGatewayRequest, PluginGatewayResponse } from "./gateway.js";
export type {
	PluginPutBlobInput,
	PluginPutBlobFromFileInput,
	PluginStorageApi,
	PluginStorageChange,
	PluginStorageChangeEvent,
	PluginStorageCommitOptions,
	PluginStorageCommitResult,
	PluginStorageEncoding,
	PluginStorageSnapshot,
	PluginStorageWrite,
	PluginStoredBlob,
	PluginStoredBlobRef,
} from "./storage.js";
export { readJsonFile, writeJsonFile } from "./storage.js";
export type { PluginSecretsApi } from "./secrets.js";

// i18n
export type {
	PluginLocaleCatalog,
	PluginLocales,
	PluginTranslate,
	PluginI18nApi,
} from "./i18n.js";
export { interpolatePluginText, resolveCatalogKey, resolvePluginText } from "./i18n.js";

// Build-bound logging
export type {
	PluginLogEntry,
	PluginLogFields,
	PluginLogIdentity,
	PluginLogLevel,
	PluginLogger,
	PluginLogSink,
} from "./logging.js";
export { __createPluginLogger, __setPluginLogSink } from "./logging.js";

// Context & lifecycle
export type {
	PluginPermissionApi,
	AgentMode,
	PluginActivationCleanup,
	PluginContext,
	PluginDefinition,
} from "./context.js";
export { definePlugin } from "./context.js";

// Host bridge (host-injected; plugins use hooks)
export type { PluginHostBridge } from "./host-bridge.js";
export { __setPluginHostBridge } from "./host-bridge.js";

// Activity tab context
export type { ActivityTabContextValue, ActivityTabLayout } from "./activity-tab.js";
export { __ActivityTabContext, useActivityTab } from "./activity-tab.js";

// Bottom panel context
export type {
	PluginBottomPanelCloseConfirm,
	PluginBottomPanelCloseDecision,
	PluginBottomPanelCloseReason,
	PluginBottomPanelCloseRequest,
	PluginBottomPanelContextValue,
	PluginBottomPanelMeta,
	PluginBottomPanelStatus,
	PluginBottomPanelTerminalRequest,
} from "./bottom-panel.js";
export { __BottomPanelContext, useBottomPanel } from "./bottom-panel.js";

// React hooks
export type { PluginI18nContextValue, PluginTranslation } from "./hooks.js";
export {
	__PluginI18nContext,
	useTranslation,
	useActiveConversation,
	useConversationMessages,
	useGenerationMetrics,
	usePromptAttachment,
	useSidebarState,
} from "./hooks.js";

// Host-rendered model picker (same component as the chat input bar)
export type { PluginModelPickerProps, PluginModelPickerReasoning } from "./model-picker.js";
export { ModelPicker } from "./model-picker.js";

// Host-scheduled background tasks
export type { PluginScheduleApi, PluginScheduleHandle, PluginScheduleInterval, PluginScheduleProgress, PluginScheduleRunContext, PluginScheduleStatus, PluginScheduleTask } from "./schedule.js";

// Ability catalog
export type { PluginAbilitiesApi, PluginAbilityInfo, PluginAbilityQuery, PluginAbilityResult, PluginAbilitySearchField, PluginAbilityType } from "./abilities.js";

// OAuth connections
export type { PluginConnectionClient, PluginConnectionStatus, PluginConnectionsApi } from "./connections.js";
