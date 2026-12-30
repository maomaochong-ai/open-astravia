import { contextBridge, ipcRenderer, webUtils } from "electron";
import { createMarkdownApi } from "./apis/markdown.js";
import "./telemetry.js";
import type { DesktopApi } from "./api.js";
import { createAbilitiesApi } from "./apis/abilities.js";
import { createActionApprovalApi } from "./apis/action-approval.js";
import { createAgentSwarmApi } from "./apis/agent-swarm.js";
import { createAgentTeamsApi } from "./apis/agent-teams.js";
import { createAppIconApi } from "./apis/app-icon.js";
import { createAppLifecycleApi } from "./apis/app-lifecycle.js";
import { createAppMonitorApi } from "./apis/app-monitor.js";
import { createAppshotApi } from "./apis/appshot.js";
import { createBatchTasksApi } from "./apis/batch-tasks.js";
import { createBrowserCaptureApi } from "./apis/browser-capture.js";
import { createCloudApi } from "./apis/cloud.js";
import { createConversationTagsApi } from "./apis/conversation-tags.js";
import { createDesktopControlApi } from "./apis/desktop-control.js";
import { createDownloadsApi } from "./apis/downloads.js";
import { createI18nApi } from "./apis/i18n.js";
import { createImApi } from "./apis/im.js";
import { createMemoryApi } from "./apis/memory.js";
import { createMessageAnnotationsApi } from "./apis/message-annotations.js";
import { createNotificationApi } from "./apis/notification.js";
import { createPetApi } from "./apis/pet.js";
import { createPluginHostApi } from "./apis/plugin-host.js";
import { createPluginsApi } from "./apis/plugins.js";
import { createProjectApi } from "./apis/project.js";
import { createQuickPanelApi } from "./apis/quick-panel.js";
import { createRemotePairingApi } from "./apis/remote-pairing.js";
import { createRuntimeConfigurationApi } from "./apis/runtime-configuration.js";
import { createSchedulerApi } from "./apis/scheduler.js";
import { createSessionApi } from "./apis/session.js";
import { createSessionArchivesApi } from "./apis/session-archives.js";
import { createSessionPinsApi } from "./apis/session-pins.js";
import { createSpeechInputApi } from "./apis/speech-input.js";
import { createSshApi } from "./apis/ssh.js";
import { createStorageApi } from "./apis/storage.js";
import { createSystemApi } from "./apis/system.js";
import { createTelemetryApi } from "./apis/telemetry.js";
import { createTerminalApi } from "./apis/terminal.js";
import { createThemesApi } from "./apis/themes.js";
import { createUiZoomApi } from "./apis/ui-zoom.js";
import { createWebhookApi } from "./apis/webhook.js";
import { createWorktreesApi } from "./apis/worktrees.js";
import { createHostAccessGate } from "./host-access.js";
import { createUserActivityReporter, USER_ACTIVITY_CHANNEL } from "./user-activity.js";

const reportUserActivity = createUserActivityReporter(() => ipcRenderer.send(USER_ACTIVITY_CHANNEL)).report;

for (const eventName of ["keydown", "mousedown", "mousemove", "touchstart", "wheel"] as const) {
	window.addEventListener(eventName, reportUserActivity, { capture: true, passive: true });
}

const rawApi: Omit<DesktopApi, "hostAccess"> = {
	...createBrowserCaptureApi(ipcRenderer),
	...createMessageAnnotationsApi(ipcRenderer),
	...createAbilitiesApi(ipcRenderer),
	...createMarkdownApi(ipcRenderer),
	...createAgentTeamsApi(ipcRenderer),
	...createAgentSwarmApi(ipcRenderer),
	...createActionApprovalApi(ipcRenderer),
	...createAppLifecycleApi(ipcRenderer),
	...createAppMonitorApi(ipcRenderer),
	...createSessionApi(ipcRenderer),
	...createSpeechInputApi(ipcRenderer),
	...createImApi(ipcRenderer),
	...createDownloadsApi(ipcRenderer),
	...createStorageApi(ipcRenderer),
	...createMemoryApi(ipcRenderer),
	...createBatchTasksApi(ipcRenderer),
	...createSchedulerApi(ipcRenderer),
	...createWebhookApi(ipcRenderer),
	...createNotificationApi(ipcRenderer),
	...createPluginsApi(ipcRenderer, webUtils),
	...createPluginHostApi(ipcRenderer),
	...createThemesApi(ipcRenderer),
	...createUiZoomApi(ipcRenderer),
	...createAppIconApi(ipcRenderer),
	...createPetApi(ipcRenderer),
	...createConversationTagsApi(ipcRenderer),
	...createSessionArchivesApi(ipcRenderer),
	...createSessionPinsApi(ipcRenderer),
	...createWorktreesApi(ipcRenderer),
	...createProjectApi(ipcRenderer),
	...createSshApi(ipcRenderer),
	...createTerminalApi(ipcRenderer),
	...createQuickPanelApi(ipcRenderer),
	...createRuntimeConfigurationApi(ipcRenderer),
	remotePairing: createRemotePairingApi(ipcRenderer),
	...createAppshotApi(ipcRenderer),
	...createDesktopControlApi(ipcRenderer),
	...createI18nApi(ipcRenderer),
	...createTelemetryApi(ipcRenderer),
	cloud: createCloudApi(ipcRenderer),
	...createSystemApi(ipcRenderer, webUtils),
};

const hostGate = createHostAccessGate(rawApi);
const api: DesktopApi = {
	hostAccess: hostGate.hostAccess,
	...hostGate.api,
};

contextBridge.exposeInMainWorld("astravia", api);
