import type { BrowserCaptureApi } from "../shared/browser-capture.js";
import type { DesktopMarkdownApi } from "../shared/markdown-ipc.js";
import type { MessageAnnotationsApi } from "../shared/message-annotations.js";
import type { DesktopAbilitiesApi } from "./api-types/abilities.js";
import type { DesktopActionApprovalApi } from "./api-types/action-approval.js";
import type { DesktopAgentSwarmApi } from "./api-types/agent-swarm.js";
import type { DesktopAgentTeamsApi } from "./api-types/agent-teams.js";
import type { DesktopAppIconApi } from "./api-types/app-icon.js";
import type { DesktopAppLifecycleApi } from "./api-types/app-lifecycle.js";
import type { DesktopAppMonitorApi } from "./api-types/app-monitor.js";
import type { DesktopAppshotApi } from "./api-types/appshot.js";
import type { DesktopAuthApi } from "./api-types/auth.js";
import type { DesktopBatchTasksApi } from "./api-types/batch-tasks.js";
import type { DesktopCloudApi } from "./api-types/cloud.js";
import type { DesktopConfigApi } from "./api-types/config.js";
import type { DesktopConversationTagsApi } from "./api-types/conversation-tags.js";
import type { DesktopDebugApi } from "./api-types/debug.js";
import type { DesktopDesktopControlApi } from "./api-types/desktop-control.js";
import type { DesktopDiagnosticsApi } from "./api-types/diagnostics.js";
import type { DesktopDialogApi } from "./api-types/dialog.js";
import type { DesktopDownloadsApi } from "./api-types/downloads.js";
import type { DesktopI18nApi } from "./api-types/i18n.js";
import type { DesktopImApi } from "./api-types/im.js";
import type { DesktopKnowledgeApi } from "./api-types/knowledge.js";
import type { DesktopMcpApi } from "./api-types/mcp.js";
import type { DesktopMediaApi } from "./api-types/media.js";
import type { DesktopMemoryApi } from "./api-types/memory.js";
import type { DesktopModelsApi } from "./api-types/models.js";
import type { DesktopNotificationApi } from "./api-types/notification.js";
import type { DesktopPetApi } from "./api-types/pet.js";
import type { DesktopPluginHostApi } from "./api-types/plugin-host.js";
import type { DesktopPluginsApi } from "./api-types/plugins.js";
import type { DesktopProjectApi } from "./api-types/project.js";
import type { DesktopQuickPanelApi } from "./api-types/quick-panel.js";
import type { RemotePairingApi } from "./api-types/remote-pairing.js";
import type { DesktopRuntimeConfigurationApi } from "./api-types/runtime-configuration.js";
import type { DesktopSchedulerApi } from "./api-types/scheduler.js";
import type { DesktopSessionApi } from "./api-types/session.js";
import type { DesktopSessionArchivesApi } from "./api-types/session-archives.js";
import type { DesktopSessionPinsApi } from "./api-types/session-pins.js";
import type { DesktopSkillsApi } from "./api-types/skills.js";
import type { DesktopSpeechInputApi } from "./api-types/speech-input.js";
import type { DesktopSponsorsApi } from "./api-types/sponsors.js";
import type { DesktopSshApi } from "./api-types/ssh.js";
import type { DesktopStorageApi } from "./api-types/storage.js";
import type {
	DesktopClipboardApi,
	DesktopPermissionsApi,
	DesktopRuntimesApi,
	DesktopSettingsApi,
	DesktopShellApi,
	DesktopSubscriptionApi,
	DesktopTrayApi,
	DesktopWindowApi,
} from "./api-types/system.js";
import type { DesktopTelemetryApi } from "./api-types/telemetry.js";
import type { DesktopTerminalApi } from "./api-types/terminal.js";
import type { DesktopThemeApi } from "./api-types/theme.js";
import type { DesktopThemesApi } from "./api-types/themes.js";
import type { DesktopUiZoomApi } from "./api-types/ui-zoom.js";
import type { DesktopUpdaterApi } from "./api-types/updater.js";
import type { DesktopWebhookApi } from "./api-types/webhook.js";
import type { DesktopWorktreesApi } from "./api-types/worktrees.js";
import type { DesktopFsApi } from "./fs-types.js";

export type * from "./api-types/abilities.js";
export type * from "./api-types/action-approval.js";
export type * from "./api-types/agent-teams.js";
export type * from "./api-types/app-lifecycle.js";
export type * from "./api-types/app-monitor.js";
export type * from "./api-types/appshot.js";
export type * from "./api-types/auth.js";
export type * from "./api-types/batch-tasks.js";
export type * from "./api-types/cloud.js";
export type * from "./api-types/config.js";
export type * from "./api-types/debug.js";
export type * from "./api-types/desktop-control.js";
export type * from "./api-types/dialog.js";
export type * from "./api-types/downloads.js";
export type * from "./api-types/github-install.js";
export type * from "./api-types/i18n.js";
export type * from "./api-types/im.js";
export type * from "./api-types/mcp.js";
export type * from "./api-types/media.js";
export type * from "./api-types/memory.js";
export type * from "./api-types/models.js";
export type * from "./api-types/notification.js";
export type * from "./api-types/pet.js";
export type * from "./api-types/plugin-host.js";
export type * from "./api-types/plugins.js";
export type * from "./api-types/project.js";
export type * from "./api-types/quick-panel.js";
export type * from "./api-types/runtime-configuration.js";
export type * from "./api-types/scheduler.js";
export type * from "./api-types/session.js";
export type * from "./api-types/shared.js";
export type * from "./api-types/skills.js";
export type * from "./api-types/speech-input.js";
export type * from "./api-types/sponsors.js";
export type * from "./api-types/ssh.js";
export type * from "./api-types/storage.js";
export type * from "./api-types/system.js";
export type * from "./api-types/telemetry.js";
export type * from "./api-types/terminal.js";
export type * from "./api-types/theme.js";
export type * from "./api-types/themes.js";
export type * from "./api-types/ui-zoom.js";
export type * from "./api-types/updater.js";
export type * from "./api-types/webhook.js";

export interface DesktopHostAccessApi {
	/** 仅供 renderer 启动模块领取一次；插件运行前令牌已经被宿主持有。 */
	claim(): string;
}

export interface DesktopApi {
	browserCapture: BrowserCaptureApi;
	markdown: DesktopMarkdownApi;
	messageAnnotations: MessageAnnotationsApi;
	hostAccess: DesktopHostAccessApi;
	abilities: DesktopAbilitiesApi;
	agentTeams: DesktopAgentTeamsApi;
	agentSwarm: DesktopAgentSwarmApi;
	actionApproval: DesktopActionApprovalApi;
	appLifecycle: DesktopAppLifecycleApi;
	appMonitor: DesktopAppMonitorApi;
	session: DesktopSessionApi;
	speechInput: DesktopSpeechInputApi;
	dialog: DesktopDialogApi;
	theme: DesktopThemeApi;
	themes: DesktopThemesApi;
	telemetry: DesktopTelemetryApi;
	i18n: DesktopI18nApi;
	fs: DesktopFsApi;
	skills: DesktopSkillsApi;
	config: DesktopConfigApi;
	remotePairing: RemotePairingApi;
	knowledge: DesktopKnowledgeApi;
	models: DesktopModelsApi;
	mcp: DesktopMcpApi;
	media: DesktopMediaApi;
	memory: DesktopMemoryApi;
	settings: DesktopSettingsApi;
	subscription: DesktopSubscriptionApi;
	cloud: DesktopCloudApi;
	shell: DesktopShellApi;
	clipboard: DesktopClipboardApi;
	window: DesktopWindowApi;
	auth: DesktopAuthApi;
	sponsors: DesktopSponsorsApi;
	updater: DesktopUpdaterApi;
	tray: DesktopTrayApi;
	scheduler: DesktopSchedulerApi;
	batchTasks: DesktopBatchTasksApi;
	downloads: DesktopDownloadsApi;
	storage: DesktopStorageApi;
	im: DesktopImApi;
	debug: DesktopDebugApi;
	diagnostics: DesktopDiagnosticsApi;
	project: DesktopProjectApi;
	ssh: DesktopSshApi;
	terminal: DesktopTerminalApi;
	webhook: DesktopWebhookApi;
	runtimes: DesktopRuntimesApi;
	permissions: DesktopPermissionsApi;
	notification: DesktopNotificationApi;
	pluginHost: DesktopPluginHostApi;
	plugins: DesktopPluginsApi;
	pet: DesktopPetApi;
	conversationTags: DesktopConversationTagsApi;
	sessionArchives: DesktopSessionArchivesApi;
	sessionPins: DesktopSessionPinsApi;
	worktrees: DesktopWorktreesApi;
	quickPanel: DesktopQuickPanelApi;
	uiZoom: DesktopUiZoomApi;
	appIcon: DesktopAppIconApi;
	runtimeConfiguration: DesktopRuntimeConfigurationApi;
	appshot: DesktopAppshotApi;
	desktopControl: DesktopDesktopControlApi;
}

declare global {
	interface Window {
		astravia: DesktopApi;
	}
}
