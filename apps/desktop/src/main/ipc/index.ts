import type { WebContents } from "electron";
import type { ActionApprovalBroker } from "../app-actions/approval-broker.js";
import { getMessageAnnotationService } from "../message-annotations/host.js";
import { registerNotificationIpc } from "../notifications/index.js";
import type { PluginActionService } from "../plugins/plugin-action-service.js";
import type { DesktopRemoteAccessManager } from "../remote-control/desktop-remote-access-manager.js";
import { registerAbilitiesIpc } from "./abilities.js";
import { registerActionApprovalIpc } from "./action-approval.js";
import { registerAgentSwarmIpc } from "./agent-swarm.js";
import { registerAgentTeamsIpc } from "./agent-teams.js";
import { registerAppIconIpc } from "./app-icon.js";
import { registerAppMonitorIpc } from "./app-monitor.js";
import { registerAppshotIpc } from "./appshot.js";
import { registerBrowserCaptureIpc } from "./browser-capture.js";
import { registerClipboardIpc } from "./clipboard.js";
import { registerConversationTagsIpc } from "./conversation-tags.js";
import { registerDebugIpc } from "./debug.js";
import { registerDesktopControlIpc } from "./desktop-control.js";
import { registerDiagnosticsIpc } from "./diagnostics.js";
import { registerDialogIpc } from "./dialog.js";
import { registerDownloadsIpc } from "./downloads.js";
import { registerFileTransferIpc } from "./file-transfer.js";
import { registerFsIpc } from "./fs.js";
import { registerImIpc } from "./im.js";
import { registerMarkdownIpc } from "./markdown.js";
import { registerMediaIpc } from "./media.js";
import { registerMemoryIpc } from "./memory.js";
import { registerMessageAnnotationsIpc } from "./message-annotations.js";
import { registerOnboardingIpc } from "./onboarding.js";
import { registerPermissionsIpc } from "./permissions.js";
import { registerPetIpc } from "./pet.js";
import { registerPluginCapabilitiesIpc } from "./plugin-capabilities.js";
import { registerPluginMediaProvidersIpc } from "./plugin-media-providers.js";
import { registerPluginOcrProvidersIpc } from "./plugin-ocr-providers.js";
import { registerPluginsIpc } from "./plugins.js";
import { registerProjectCloneIpc } from "./project-clone.js";
import { registerProjectExportIpc } from "./project-export.js";
import { registerProjectsIpc } from "./projects.js";
import { registerQuickPanelIpc } from "./quickpanel.js";
import { registerRemotePairingIpc } from "./remote-pairing.js";
import type { RemotePluginViewsIpcDependencies } from "./remote-plugin-views.js";
import { registerRuntimeConfigurationIpc } from "./runtime-configuration.js";
import { registerRuntimesIpc } from "./runtimes.js";
import { registerSessionIpc } from "./session.js";
import { registerSessionArchivesIpc } from "./session-archives.js";
import { registerSessionPinsIpc } from "./session-pins.js";
import { registerSettingsIpc } from "./settings.js";
import { registerSkillsIpc } from "./skills.js";
import { registerSpacesIpc } from "./spaces.js";
import { registerSpeechInputIpc } from "./speech-input.js";
import { registerSponsorsIpc } from "./sponsors.js";
import { registerSshIpc } from "./ssh.js";
import { registerStorageIpc } from "./storage.js";
import { registerTerminalIpc } from "./terminal.js";
import { registerThemesIpc } from "./themes.js";
import { registerUiZoomIpc } from "./ui-zoom.js";
import { registerUpdaterIpc } from "./updater.js";
import { registerWebhookIpc } from "./webhook.js";
import { registerWorktreesIpc } from "./worktrees.js";

interface IpcTeardown {
	teardownBrowserCapture: () => void;
	teardownMessageAnnotations: () => void;
	teardownAbilities: () => void;
	teardownMarkdown: () => void;
	teardownAgentTeams: () => void;
	teardownAgentSwarm: () => void;
	teardownActionApproval: () => void;
	teardownAppMonitor: () => void;
	teardownSession: () => void;
	warmSessionRuntime: () => void;
	reclaimIdleSessions: () => Promise<void>;
	teardownSettings: () => void;
	teardownSponsors: () => void;
	teardownUpdater: () => void;
	teardownSkills: () => void;
	teardownSpaces: () => void;
	teardownSpeechInput: () => void;
	preloadSpeechInput: () => Promise<void>;
	reclaimIdleSpeechInput: () => void;
	teardownThemes: () => void;
	teardownUiZoom: () => void;
	teardownAppIcon: () => void;
	teardownDialog: () => void;
	teardownClipboard: () => void;
	teardownFs: () => void;
	teardownFileTransfer: () => void;
	teardownDownloads: () => void;
	teardownMemory: () => void;
	teardownIm: () => void;
	teardownMedia: () => void;
	teardownDebug: () => void;
	teardownProjectClone: () => void;
	teardownProjectExport: () => void;
	teardownProjects: () => void;
	teardownSsh: () => void;
	teardownWebhook: () => void;
	teardownRuntimes: () => void;
	teardownRuntimeConfiguration: () => void;
	teardownPermissions: () => void;
	teardownPlugins: () => void;
	teardownPluginCapabilities: () => void;
	teardownPluginMediaProviders: () => void;
	teardownPluginOcrProviders: () => void;
	teardownNotifications: () => void;
	teardownPet: () => void;
	teardownTerminal: () => void;
	teardownConversationTags: () => void;
	teardownSessionArchives: () => void;
	teardownSessionPins: () => void;
	teardownQuickPanel: () => void;
	teardownAppshot: () => void;
	teardownDesktopControl: () => void;
	teardownDiagnostics: () => void;
	teardownOnboarding: () => void;
	teardownRemotePairing: () => void;
	teardownStorage: () => void;
	teardownWorktrees: () => void;
}

export function registerAllIpc(
	webContents: WebContents,
	options: {
		actionApprovalBroker: ActionApprovalBroker;
		pluginActionService: PluginActionService;
		remoteAccessManager: DesktopRemoteAccessManager;
		remotePluginViews: RemotePluginViewsIpcDependencies;
	},
): IpcTeardown {
	const sessionIpc = registerSessionIpc(webContents);
	const speechInputIpc = registerSpeechInputIpc(webContents);
	return {
		teardownBrowserCapture: registerBrowserCaptureIpc(webContents),
		teardownMessageAnnotations: registerMessageAnnotationsIpc(webContents, getMessageAnnotationService()),
		teardownAbilities: registerAbilitiesIpc(),
		teardownMarkdown: registerMarkdownIpc(webContents),
		teardownAgentTeams: registerAgentTeamsIpc(),
		teardownAgentSwarm: registerAgentSwarmIpc(),
		teardownActionApproval: registerActionApprovalIpc(options.actionApprovalBroker),
		teardownAppMonitor: registerAppMonitorIpc(),
		teardownSession: sessionIpc.teardown,
		warmSessionRuntime: sessionIpc.warmRuntime,
		reclaimIdleSessions: sessionIpc.reclaimIdleSessions,
		teardownSettings: registerSettingsIpc(),
		teardownSponsors: registerSponsorsIpc(),
		teardownUpdater: registerUpdaterIpc(),
		teardownSkills: registerSkillsIpc(),
		teardownSpaces: registerSpacesIpc(),
		teardownSpeechInput: speechInputIpc.teardown,
		preloadSpeechInput: speechInputIpc.preload,
		reclaimIdleSpeechInput: speechInputIpc.reclaimIdle,
		teardownThemes: registerThemesIpc(),
		teardownUiZoom: registerUiZoomIpc(),
		teardownAppIcon: registerAppIconIpc(() => {}),
		teardownDialog: registerDialogIpc(),
		teardownClipboard: registerClipboardIpc(),
		teardownFs: registerFsIpc(),
		teardownFileTransfer: registerFileTransferIpc(),
		teardownDownloads: registerDownloadsIpc(webContents),
		teardownMemory: registerMemoryIpc(),
		teardownIm: registerImIpc(webContents),
		teardownMedia: registerMediaIpc(),
		teardownDebug: registerDebugIpc(),
		teardownProjectClone: registerProjectCloneIpc(),
		teardownProjectExport: registerProjectExportIpc(),
		teardownProjects: registerProjectsIpc(),
		teardownSsh: registerSshIpc(),
		teardownWebhook: registerWebhookIpc(),
		teardownRuntimes: registerRuntimesIpc(),
		teardownRuntimeConfiguration: registerRuntimeConfigurationIpc(webContents),
		teardownPermissions: registerPermissionsIpc(),
		teardownPlugins: registerPluginsIpc(options.pluginActionService, options.remotePluginViews),
		teardownPluginCapabilities: registerPluginCapabilitiesIpc(),
		teardownPluginMediaProviders: registerPluginMediaProvidersIpc(),
		teardownPluginOcrProviders: registerPluginOcrProvidersIpc(),
		teardownNotifications: registerNotificationIpc(webContents),
		teardownPet: registerPetIpc(),
		teardownTerminal: registerTerminalIpc(),
		teardownConversationTags: registerConversationTagsIpc(webContents),
		teardownSessionArchives: registerSessionArchivesIpc(webContents),
		teardownSessionPins: registerSessionPinsIpc(webContents),
		teardownWorktrees: registerWorktreesIpc(webContents),
		teardownQuickPanel: registerQuickPanelIpc(),
		teardownAppshot: registerAppshotIpc(),
		teardownDesktopControl: registerDesktopControlIpc(webContents),
		teardownDiagnostics: registerDiagnosticsIpc(),
		teardownOnboarding: registerOnboardingIpc(),
		teardownRemotePairing: registerRemotePairingIpc(options.remoteAccessManager),
		teardownStorage: registerStorageIpc(),
	};
}

export function teardownAllIpc(teardown: IpcTeardown): void {
	teardown.teardownBrowserCapture();
	teardown.teardownMessageAnnotations();
	teardown.teardownAbilities();
	teardown.teardownMarkdown();
	teardown.teardownAgentTeams();
	teardown.teardownAgentSwarm();
	teardown.teardownActionApproval();
	teardown.teardownAppMonitor();
	teardown.teardownSession();
	teardown.teardownSettings();
	teardown.teardownSponsors();
	teardown.teardownUpdater();
	teardown.teardownSkills();
	teardown.teardownSpaces();
	teardown.teardownSpeechInput();
	teardown.teardownThemes();
	teardown.teardownUiZoom();
	teardown.teardownDialog();
	teardown.teardownClipboard();
	teardown.teardownFs();
	teardown.teardownFileTransfer();
	teardown.teardownDownloads();
	teardown.teardownMemory();
	teardown.teardownIm();
	teardown.teardownMedia();
	teardown.teardownDebug();
	teardown.teardownProjectClone();
	teardown.teardownProjectExport();
	teardown.teardownProjects();
	teardown.teardownSsh();
	teardown.teardownWebhook();
	teardown.teardownRuntimes();
	teardown.teardownRuntimeConfiguration();
	teardown.teardownPermissions();
	teardown.teardownPlugins();
	teardown.teardownPluginCapabilities();
	teardown.teardownPluginMediaProviders();
	teardown.teardownPluginOcrProviders();
	teardown.teardownNotifications();
	teardown.teardownPet();
	teardown.teardownTerminal();
	teardown.teardownConversationTags();
	teardown.teardownSessionArchives();
	teardown.teardownSessionPins();
	teardown.teardownWorktrees();
	teardown.teardownQuickPanel();
	teardown.teardownAppshot();
	teardown.teardownDesktopControl();
	teardown.teardownDiagnostics();
	teardown.teardownOnboarding();
	teardown.teardownRemotePairing();
	teardown.teardownStorage();
	teardown.teardownWorktrees();
}

export { registerBatchTasksIpc } from "./batch-tasks.js";
export { registerSchedulerIpc } from "./scheduler.js";

export type { IpcTeardown };
