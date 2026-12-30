import type { PluginPermission } from "@preload/api";

/**
 * 插件权限的展示文案：模块级常量只存 i18n key（abilities ns），渲染期用 t() 解析。
 * 权限清单以 zip 内 plugin.json 为唯一真相源（对刻意例外）。
 */
export const PLUGIN_PERMISSION_LABEL_KEYS = {
	"ui.slot.global": "permission.uiSlotGlobal",
	"ui.slot.ability-detail": "permission.uiSlotAbilityDetail",
	"ui.slot.file-preview": "permission.uiSlotFilePreview",
	"ui.slot.activity-tab": "permission.uiSlotActivityTab",
	"ui.slot.bottom-panel": "permission.uiSlotBottomPanel",
	"terminal.run": "permission.terminalRun",
	"ui.slot.input-action": "permission.uiSlotInputAction",
	"ui.slot.message": "permission.uiSlotMessage",
	"ui.slot.tool-call": "permission.uiSlotToolCall",
	"ui.slot.turn-card": "permission.uiSlotTurnCard",
	"ui.slot.workspace-view": "permission.uiSlotWorkspaceView",
	"ui.slot.new-session-context": "permission.uiSlotNewSessionContext",
	"ui.slot.header-action": "permission.uiSlotHeaderAction",
	"ui.slot.composer-action": "permission.uiSlotComposerAction",
	"ui.shortcuts.register": "permission.uiShortcutsRegister",
	"conversation.draft.read": "permission.conversationDraftRead",
	"conversation.draft.write": "permission.conversationDraftWrite",
	"ui.file-explorer.decorations": "permission.uiFileExplorerDecorations",
	"ui.file-explorer.context-menu": "permission.uiFileExplorerContextMenu",
	"ui.file-explorer.toolbar": "permission.uiFileExplorerToolbar",
	"ui.sidebar.control": "permission.uiSidebarControl",
	"workspace.read": "permission.workspaceRead",
	"projects.read": "permission.projectsRead",
	"abilities.read": "permission.abilitiesRead",
	"connections.manage": "permission.connectionsManage",
	"schedule.register": "permission.scheduleRegister",
	"notifications.system": "permission.notificationsSystem",
	"agent.session.read": "permission.agentSessionRead",
	"agent.session.metrics": "permission.agentSessionMetrics",
	"agent.session.write": "permission.agentSessionWrite",
	"agent.command.run": "permission.agentCommandRun",
	"agent.command.spawn": "permission.agentCommandSpawn",
	"capture.offscreen": "permission.captureOffscreen",
	"browser.read": "permission.browserRead",
	"browser.open": "permission.browserOpen",
	"browser.interact": "permission.browserInteract",
	"browser.profile.persist": "permission.browserProfilePersist",
	"browser.attach": "permission.browserAttach",
	"browser.runtime.manage": "permission.browserRuntimeManage",
	"desktop-control.observe": "permission.desktopControlObserve",
	"desktop-control.interact": "permission.desktopControlInteract",
	"desktop-control.frontmost": "permission.desktopControlFrontmost",
	"speech.input": "permission.speechInput",
	"downloads.manage": "permission.downloadsManage",
	"agent.systemPrompt.read": "permission.agentSystemPromptRead",
	"agent.systemPrompt.write": "permission.agentSystemPromptWrite",
	"agent.systemPrompt.fullControl": "permission.agentSystemPromptFullControl",
	"agent.skills.control": "permission.agentSkillsControl",
	"agent.mcp.control": "permission.agentMcpControl",
	"agent.tools.control": "permission.agentToolsControl",
	"agent.tools.register": "permission.agentToolsRegister",
	"agent.toolHandler.execute": "permission.agentToolHandlerExecute",
	"agent.hooks.register": "permission.agentHooksRegister",
	"agent.hookHandler.execute": "permission.agentHookHandlerExecute",
	"agent.state.read": "permission.agentStateRead",
	"agent.state.write": "permission.agentStateWrite",
	"agent.continuation.register": "permission.agentContinuationRegister",
	"agent.runtime.configure": "permission.agentRuntimeConfigure",
	"app.actions.register": "permission.appActionsRegister",
	"app.actionHandler.execute": "permission.appActionHandlerExecute",
	"ai.models.list": "permission.aiModelsList",
	"ai.complete": "permission.aiComplete",
	"models.manage": "permission.modelsManage",
	"models.gateway": "permission.modelsGateway",
	"fs.read": "permission.fsRead",
	"fs.write": "permission.fsWrite",
	"network.fetch": "permission.networkFetch",
	"storage.read": "permission.storageRead",
	"storage.write": "permission.storageWrite",
	"media.generate": "permission.mediaGenerate",
	"media.provider.register": "permission.mediaProviderRegister",
	"ai.ocr.recognize": "permission.ocrRecognize",
	"ai.ocr.provider.register": "permission.ocrProviderRegister",
	"secrets.read": "permission.secretsRead",
	"secrets.write": "permission.secretsWrite",
	"settings.read": "permission.settingsRead",
	"settings.write": "permission.settingsWrite",
	"shell.openExternal": "permission.shellOpenExternal",
	"shell.open-external-app": "permission.shellOpenExternalApp",
} as const satisfies Record<PluginPermission, string>;

export type PluginPermissionGroup = "interface" | "projectData" | "agent" | "execution" | "intelligence";
export type PluginPermissionRisk = "low" | "medium" | "high";
export type PluginPermissionVisualKind = "interface" | "data" | "agent" | "execution" | "external" | "intelligence";
export type PluginUiPreview =
	| "global"
	| "filePreview"
	| "activityTab"
	| "bottomPanel"
	| "inputAction"
	| "message"
	| "toolCall"
	| "turnCard"
	| "workspaceView"
	| "shortcuts"
	| "fileDecorations"
	| "fileContextMenu"
	| "fileToolbar";

interface PluginPermissionPresentation {
	descriptionKey: string;
	group: PluginPermissionGroup;
	risk: PluginPermissionRisk;
	visual: PluginPermissionVisualKind;
	uiPreview?: PluginUiPreview;
}

export const PLUGIN_PERMISSION_GROUPS: readonly PluginPermissionGroup[] = [
	"interface",
	"projectData",
	"agent",
	"execution",
	"intelligence",
];

/** 宿主维护的 API 权限说明。插件只能申请权限，不能改写这里的解释与风险等级。 */
export const PLUGIN_PERMISSION_PRESENTATIONS = {
	"ui.slot.global": {
		descriptionKey: "permission.description.uiSlotGlobal",
		group: "interface",
		risk: "low",
		visual: "interface",
		uiPreview: "global",
	},
	"ui.slot.ability-detail": {
		descriptionKey: "permission.description.uiSlotAbilityDetail",
		group: "interface",
		risk: "low",
		visual: "interface",
		uiPreview: "global",
	},
	"ui.slot.file-preview": {
		descriptionKey: "permission.description.uiSlotFilePreview",
		group: "interface",
		risk: "low",
		visual: "interface",
		uiPreview: "filePreview",
	},
	"ui.slot.activity-tab": {
		descriptionKey: "permission.description.uiSlotActivityTab",
		group: "interface",
		risk: "low",
		visual: "interface",
		uiPreview: "activityTab",
	},
	"ui.slot.bottom-panel": {
		descriptionKey: "permission.description.uiSlotBottomPanel",
		group: "interface",
		risk: "low",
		visual: "interface",
		uiPreview: "bottomPanel",
	},
	"ui.slot.input-action": {
		descriptionKey: "permission.description.uiSlotInputAction",
		group: "interface",
		risk: "low",
		visual: "interface",
		uiPreview: "inputAction",
	},
	"ui.slot.message": {
		descriptionKey: "permission.description.uiSlotMessage",
		group: "interface",
		risk: "low",
		visual: "interface",
		uiPreview: "message",
	},
	"ui.slot.tool-call": {
		descriptionKey: "permission.description.uiSlotToolCall",
		group: "interface",
		risk: "low",
		visual: "interface",
		uiPreview: "toolCall",
	},
	"ui.slot.turn-card": {
		descriptionKey: "permission.description.uiSlotTurnCard",
		group: "interface",
		risk: "low",
		visual: "interface",
		uiPreview: "turnCard",
	},
	"ui.slot.workspace-view": {
		descriptionKey: "permission.description.uiSlotWorkspaceView",
		group: "interface",
		// 整页 surface + 一个侧边栏常驻入口，可见性远高于面板内插槽，故 medium。
		risk: "medium",
		visual: "interface",
		uiPreview: "workspaceView",
	},
	"ui.slot.new-session-context": {
		descriptionKey: "permission.description.uiSlotNewSessionContext",
		group: "interface",
		risk: "low",
		visual: "interface",
		uiPreview: "workspaceView",
	},
	"ui.slot.header-action": {
		descriptionKey: "permission.description.uiSlotHeaderAction",
		group: "interface",
		risk: "low",
		visual: "interface",
		uiPreview: "workspaceView",
	},
	"ui.slot.composer-action": {
		descriptionKey: "permission.description.uiSlotComposerAction",
		group: "interface",
		risk: "low",
		visual: "interface",
		uiPreview: "workspaceView",
	},
	"conversation.draft.read": {
		descriptionKey: "permission.description.conversationDraftRead",
		group: "projectData",
		// 能读到用户发送前逐字输入的内容，比任何界面插槽都敏感。
		risk: "high",
		visual: "data",
	},
	"conversation.draft.write": {
		descriptionKey: "permission.description.conversationDraftWrite",
		group: "projectData",
		risk: "medium",
		visual: "data",
	},
	"ui.shortcuts.register": {
		descriptionKey: "permission.description.uiShortcutsRegister",
		group: "interface",
		risk: "medium",
		visual: "interface",
		uiPreview: "shortcuts",
	},
	"ui.file-explorer.decorations": {
		descriptionKey: "permission.description.uiFileExplorerDecorations",
		group: "interface",
		risk: "low",
		visual: "interface",
		uiPreview: "fileDecorations",
	},
	"ui.file-explorer.context-menu": {
		descriptionKey: "permission.description.uiFileExplorerContextMenu",
		group: "interface",
		risk: "low",
		visual: "interface",
		uiPreview: "fileContextMenu",
	},
	"ui.file-explorer.toolbar": {
		descriptionKey: "permission.description.uiFileExplorerToolbar",
		group: "interface",
		risk: "low",
		visual: "interface",
		uiPreview: "fileToolbar",
	},
	"ui.sidebar.control": {
		descriptionKey: "permission.description.uiSidebarControl",
		group: "interface",
		risk: "low",
		visual: "interface",
		uiPreview: "global",
	},
	"workspace.read": {
		descriptionKey: "permission.description.workspaceRead",
		group: "projectData",
		risk: "medium",
		visual: "data",
	},
	"projects.read": {
		descriptionKey: "permission.description.projectsRead",
		group: "projectData",
		risk: "medium",
		visual: "data",
	},
	"abilities.read": {
		descriptionKey: "permission.description.abilitiesRead",
		group: "projectData",
		risk: "low",
		visual: "data",
	},
	"connections.manage": {
		descriptionKey: "permission.description.connectionsManage",
		group: "execution",
		risk: "high",
		visual: "external",
	},
	"notifications.system": {
		descriptionKey: "permission.description.notificationsSystem",
		group: "execution",
		risk: "low",
		visual: "execution",
	},
	"schedule.register": {
		descriptionKey: "permission.description.scheduleRegister",
		group: "execution",
		risk: "medium",
		visual: "execution",
	},
	"fs.read": { descriptionKey: "permission.description.fsRead", group: "projectData", risk: "high", visual: "data" },
	"fs.write": { descriptionKey: "permission.description.fsWrite", group: "projectData", risk: "high", visual: "data" },
	"storage.read": {
		descriptionKey: "permission.description.storageRead",
		group: "projectData",
		risk: "low",
		visual: "data",
	},
	"storage.write": {
		descriptionKey: "permission.description.storageWrite",
		group: "projectData",
		risk: "low",
		visual: "data",
	},
	"secrets.read": {
		descriptionKey: "permission.description.secretsRead",
		group: "projectData",
		risk: "medium",
		visual: "data",
	},
	"secrets.write": {
		descriptionKey: "permission.description.secretsWrite",
		group: "projectData",
		risk: "high",
		visual: "data",
	},
	"settings.read": {
		descriptionKey: "permission.description.settingsRead",
		group: "projectData",
		risk: "medium",
		visual: "data",
	},
	"settings.write": {
		descriptionKey: "permission.description.settingsWrite",
		group: "projectData",
		risk: "high",
		visual: "data",
	},
	"agent.session.read": {
		descriptionKey: "permission.description.agentSessionRead",
		group: "agent",
		risk: "medium",
		visual: "agent",
	},
	"agent.session.metrics": {
		descriptionKey: "permission.description.agentSessionMetrics",
		group: "agent",
		risk: "low",
		visual: "agent",
	},
	"agent.session.write": {
		descriptionKey: "permission.description.agentSessionWrite",
		group: "agent",
		risk: "high",
		visual: "agent",
	},
	"agent.systemPrompt.read": {
		descriptionKey: "permission.description.agentSystemPromptRead",
		group: "agent",
		risk: "medium",
		visual: "agent",
	},
	"agent.systemPrompt.write": {
		descriptionKey: "permission.description.agentSystemPromptWrite",
		group: "agent",
		risk: "high",
		visual: "agent",
	},
	"agent.systemPrompt.fullControl": {
		descriptionKey: "permission.description.agentSystemPromptFullControl",
		group: "agent",
		risk: "high",
		visual: "agent",
	},
	"agent.skills.control": {
		descriptionKey: "permission.description.agentSkillsControl",
		group: "agent",
		risk: "high",
		visual: "agent",
	},
	"agent.mcp.control": {
		descriptionKey: "permission.description.agentMcpControl",
		group: "agent",
		risk: "high",
		visual: "agent",
	},
	"agent.tools.control": {
		descriptionKey: "permission.description.agentToolsControl",
		group: "agent",
		risk: "high",
		visual: "agent",
	},
	"agent.tools.register": {
		descriptionKey: "permission.description.agentToolsRegister",
		group: "agent",
		risk: "medium",
		visual: "agent",
	},
	"agent.toolHandler.execute": {
		descriptionKey: "permission.description.agentToolHandlerExecute",
		group: "agent",
		risk: "high",
		visual: "agent",
	},
	"agent.hooks.register": {
		descriptionKey: "permission.description.agentHooksRegister",
		group: "agent",
		risk: "high",
		visual: "agent",
	},
	"agent.hookHandler.execute": {
		descriptionKey: "permission.description.agentHookHandlerExecute",
		group: "agent",
		risk: "high",
		visual: "agent",
	},
	"agent.state.read": {
		descriptionKey: "permission.description.agentStateRead",
		group: "agent",
		risk: "medium",
		visual: "agent",
	},
	"agent.state.write": {
		descriptionKey: "permission.description.agentStateWrite",
		group: "agent",
		risk: "medium",
		visual: "agent",
	},
	"agent.continuation.register": {
		descriptionKey: "permission.description.agentContinuationRegister",
		group: "agent",
		risk: "high",
		visual: "agent",
	},
	"agent.runtime.configure": {
		descriptionKey: "permission.description.agentRuntimeConfigure",
		group: "agent",
		risk: "high",
		visual: "agent",
	},
	"agent.command.run": {
		descriptionKey: "permission.description.agentCommandRun",
		group: "execution",
		risk: "high",
		visual: "execution",
	},
	"agent.command.spawn": {
		descriptionKey: "permission.description.agentCommandSpawn",
		group: "execution",
		risk: "high",
		visual: "execution",
	},
	"terminal.run": {
		descriptionKey: "permission.description.terminalRun",
		group: "execution",
		// 命令敲进用户自己的 shell，能做的事与用户手敲一样多；只是过程摊在可见的终端里。
		risk: "high",
		visual: "execution",
	},
	"capture.offscreen": {
		descriptionKey: "permission.description.captureOffscreen",
		group: "execution",
		risk: "medium",
		visual: "execution",
	},
	"browser.read": {
		descriptionKey: "permission.description.browserRead",
		group: "execution",
		risk: "high",
		visual: "external",
	},
	"browser.open": {
		descriptionKey: "permission.description.browserOpen",
		group: "execution",
		risk: "low",
		visual: "external",
	},
	"browser.interact": {
		descriptionKey: "permission.description.browserInteract",
		group: "execution",
		risk: "high",
		visual: "external",
	},
	"browser.profile.persist": {
		descriptionKey: "permission.description.browserProfilePersist",
		group: "execution",
		risk: "high",
		visual: "external",
	},
	"browser.attach": {
		descriptionKey: "permission.description.browserAttach",
		group: "execution",
		risk: "high",
		visual: "external",
	},
	"browser.runtime.manage": {
		descriptionKey: "permission.description.browserRuntimeManage",
		group: "execution",
		risk: "high",
		visual: "execution",
	},
	"desktop-control.observe": {
		descriptionKey: "permission.description.desktopControlObserve",
		group: "execution",
		risk: "medium",
		visual: "execution",
	},
	"desktop-control.interact": {
		descriptionKey: "permission.description.desktopControlInteract",
		group: "execution",
		risk: "high",
		visual: "execution",
	},
	"desktop-control.frontmost": {
		descriptionKey: "permission.description.desktopControlFrontmost",
		group: "execution",
		risk: "high",
		visual: "external",
	},
	"speech.input": {
		descriptionKey: "permission.description.speechInput",
		group: "execution",
		risk: "medium",
		visual: "external",
	},
	"downloads.manage": {
		descriptionKey: "permission.description.downloadsManage",
		group: "execution",
		risk: "medium",
		visual: "external",
	},
	"app.actions.register": {
		descriptionKey: "permission.description.appActionsRegister",
		group: "execution",
		risk: "low",
		visual: "execution",
	},
	"app.actionHandler.execute": {
		descriptionKey: "permission.description.appActionHandlerExecute",
		group: "execution",
		risk: "medium",
		visual: "execution",
	},
	"network.fetch": {
		descriptionKey: "permission.description.networkFetch",
		group: "execution",
		risk: "high",
		visual: "external",
	},
	"shell.openExternal": {
		descriptionKey: "permission.description.shellOpenExternal",
		group: "execution",
		risk: "medium",
		visual: "external",
	},
	"shell.open-external-app": {
		descriptionKey: "permission.description.shellOpenExternalApp",
		group: "execution",
		risk: "medium",
		visual: "external",
	},
	"ai.models.list": {
		descriptionKey: "permission.description.aiModelsList",
		group: "intelligence",
		risk: "low",
		visual: "intelligence",
	},
	"ai.complete": {
		descriptionKey: "permission.description.aiComplete",
		group: "intelligence",
		risk: "high",
		visual: "intelligence",
	},
	"models.manage": {
		descriptionKey: "permission.description.modelsManage",
		group: "intelligence",
		risk: "high",
		visual: "intelligence",
	},
	"models.gateway": {
		descriptionKey: "permission.description.modelsGateway",
		group: "intelligence",
		risk: "high",
		visual: "intelligence",
	},
	"media.generate": {
		descriptionKey: "permission.description.mediaGenerate",
		group: "intelligence",
		risk: "medium",
		visual: "intelligence",
	},
	"media.provider.register": {
		descriptionKey: "permission.description.mediaProviderRegister",
		group: "intelligence",
		risk: "medium",
		visual: "intelligence",
	},
	"ai.ocr.recognize": {
		descriptionKey: "permission.description.ocrRecognize",
		group: "intelligence",
		risk: "medium",
		visual: "intelligence",
	},
	"ai.ocr.provider.register": {
		descriptionKey: "permission.description.ocrProviderRegister",
		group: "intelligence",
		risk: "high",
		visual: "intelligence",
	},
} as const satisfies Record<PluginPermission, PluginPermissionPresentation>;

/** InstalledPlugin.source → i18n key。 */
export function pluginSourceLabelKey(source: "archive" | "remote" | "npm" | "system") {
	if (source === "remote") return "plugin.source.remote";
	if (source === "npm") return "plugin.source.npm";
	if (source === "system") return "plugin.source.system";
	return "plugin.source.local";
}
