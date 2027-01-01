import { ipcMain } from "electron";
import { PLUGIN_CAPABILITY_CHANNELS } from "../../shared/plugin-capability-ipc.js";
import { settlePluginAiRequest } from "../capabilities/ai-model-failure.js";
import { getDesktopCapabilityHost } from "../capabilities/capability-host.js";

function requireString(value: unknown, field: string): string {
	if (typeof value !== "string" || value.trim().length === 0) throw new Error(`${field} must be a string`);
	return value;
}

/** MCP 配置落点：`{ scope?, cwd? }`，字段形状交给能力合同校验，这里只挡掉非对象。 */
function optionalMcpTarget(value: unknown): { scope?: "global" | "project"; cwd?: string } | undefined {
	if (value === undefined) return undefined;
	if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("target must be an object");
	return value as { scope?: "global" | "project"; cwd?: string };
}

function requireText(value: unknown, field: string): string {
	if (typeof value !== "string") throw new Error(`${field} must be a string`);
	return value;
}

function optionalString(value: unknown, field: string): string | undefined {
	if (value === undefined) return undefined;
	return requireString(value, field);
}

function requireNullableString(value: unknown, field: string): string | null {
	if (value === null) return null;
	return requireString(value, field);
}

function requireBoolean(value: unknown, field: string): boolean {
	if (typeof value !== "boolean") throw new Error(`${field} must be a boolean`);
	return value;
}

function requireNumber(value: unknown, field: string): number {
	if (typeof value !== "number") throw new Error(`${field} must be a number`);
	return value;
}

function requireStringArray(value: unknown, field: string): string[] {
	if (!Array.isArray(value) || !value.every((entry) => typeof entry === "string")) {
		throw new Error(`${field} must be an array of strings`);
	}
	return value;
}

/** 形状在这里收窄，逐项内容（是不是合法文件名）由能力的输入 schema 校验。 */
function optionalListRecursiveOptions(value: unknown): { names?: string[]; ignoredDirectories?: string[] } {
	if (value === undefined || value === null) return {};
	if (typeof value !== "object" || Array.isArray(value)) throw new Error("options must be an object");
	const input = value as Record<string, unknown>;
	const options: { names?: string[]; ignoredDirectories?: string[] } = {};
	if (input.names !== undefined) options.names = requireStringArray(input.names, "options.names");
	if (input.ignoredDirectories !== undefined) {
		options.ignoredDirectories = requireStringArray(input.ignoredDirectories, "options.ignoredDirectories");
	}
	return options;
}

function optionalSkillType(value: unknown): "skill" | undefined {
	if (value === undefined) return undefined;
	if (value !== "skill") throw new Error("type must be skill");
	return value;
}

function requireQuickPanelTrigger(value: unknown): "none" | "mod" | "alt" | "shift" {
	if (value !== "none" && value !== "mod" && value !== "alt" && value !== "shift") {
		throw new Error("trigger must be none, mod, alt, or shift");
	}
	return value;
}

function requireQuickPanelBehavior(value: unknown): "foreground" | "background" {
	if (value !== "foreground" && value !== "background") {
		throw new Error("behavior must be foreground or background");
	}
	return value;
}

function requireExecutionMode(value: unknown): "sandbox" | "full-access" {
	if (value !== "sandbox" && value !== "full-access") {
		throw new Error("mode must be sandbox or full-access");
	}
	return value;
}

export function registerPluginCapabilitiesIpc(): () => void {
	const adapter = getDesktopCapabilityHost().adapters.plugin;
	const aiStreams = new Map<string, { readonly sessionId: string; readonly controller: AbortController }>();
	const aiStreamKey = (senderId: number, requestId: string): string => `${senderId}:${requestId}`;
	/**
	 * 能力层的错误只报能力 id，日志里看不出是哪个插件在调。
	 *
	 * 文件系统类是插件最容易刷的一类（轮询 / 项目外路径）：失败时补一行带 pluginId、
	 * 路径与能力的专属日志，同一个组合只报一次，升级后的错误对调用方仍原样抛出。
	 */
	const reportedFailures = new Set<string>();
	const attributePluginFailure = <T>(
		sessionId: string,
		capability: string,
		path: string,
		run: () => Promise<T>,
	): Promise<T> =>
		run().catch((error: unknown) => {
			let pluginId = "<unknown>";
			try {
				pluginId = adapter.pluginIdForSession(sessionId);
			} catch {
				// 会话已失效：保持 <unknown>，错误本身照旧抛出。
			}
			const message = error instanceof Error ? error.message : String(error);
			const key = `${pluginId}|${capability}|${message}`;
			if (!reportedFailures.has(key)) {
				reportedFailures.add(key);
				console.warn("[plugin-capability] call failed", { pluginId, capability, path, message });
			}
			throw error;
		});
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.OPEN_SESSION, (event, pluginId: unknown) =>
		adapter.openSession(requireString(pluginId, "pluginId"), `${event.processId}:${event.frameId}`),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.CLOSE_SESSION, (_event, sessionId: unknown) =>
		adapter.closeSession(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.BROWSER_RUNTIME_STATUS, (_event, sessionId: unknown) =>
		adapter.getBrowserRuntimeStatus(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.BROWSER_RUNTIME_INSTALL, (_event, sessionId: unknown, step: unknown) =>
		adapter.installBrowserRuntime(requireString(sessionId, "sessionId"), step),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.BROWSER_SESSION_CREATE, (_event, sessionId: unknown, options: unknown) =>
		adapter.createBrowserSession(requireString(sessionId, "sessionId"), options),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.BROWSER_SESSION_GET,
		(_event, sessionId: unknown, browserSessionId: unknown) =>
			adapter.getBrowserSession(
				requireString(sessionId, "sessionId"),
				requireString(browserSessionId, "browserSessionId"),
			),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.BROWSER_SESSION_CLOSE,
		(_event, sessionId: unknown, browserSessionId: unknown) =>
			adapter.closeBrowserSession(
				requireString(sessionId, "sessionId"),
				requireString(browserSessionId, "browserSessionId"),
			),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.BROWSER_NAVIGATE,
		(_event, sessionId: unknown, browserSessionId: unknown, url: unknown) =>
			adapter.navigateBrowser(
				requireString(sessionId, "sessionId"),
				requireString(browserSessionId, "browserSessionId"),
				requireString(url, "url"),
			),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.BROWSER_SNAPSHOT,
		(_event, sessionId: unknown, browserSessionId: unknown, options: unknown) =>
			adapter.snapshotBrowser(
				requireString(sessionId, "sessionId"),
				requireString(browserSessionId, "browserSessionId"),
				options,
			),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.BROWSER_READ_TEXT,
		(_event, sessionId: unknown, browserSessionId: unknown, options: unknown) =>
			adapter.readBrowserText(
				requireString(sessionId, "sessionId"),
				requireString(browserSessionId, "browserSessionId"),
				options,
			),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.BROWSER_SCREENSHOT,
		(_event, sessionId: unknown, browserSessionId: unknown, options: unknown) =>
			adapter.screenshotBrowser(
				requireString(sessionId, "sessionId"),
				requireString(browserSessionId, "browserSessionId"),
				options,
			),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.BROWSER_ACT,
		(_event, sessionId: unknown, browserSessionId: unknown, action: unknown, options: unknown) =>
			adapter.actBrowser(
				requireString(sessionId, "sessionId"),
				requireString(browserSessionId, "browserSessionId"),
				action,
				options,
			),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.DESKTOP_CONTROL_ELEMENT_SNAPSHOT,
		(_event, sessionId: unknown, input: unknown) =>
			adapter.desktopElementSnapshot(requireString(sessionId, "sessionId"), input),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.DESKTOP_CONTROL_SCREEN_SNAPSHOT,
		(_event, sessionId: unknown, input: unknown) =>
			adapter.desktopScreenSnapshot(requireString(sessionId, "sessionId"), input),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.DESKTOP_CONTROL_ACT, (_event, sessionId: unknown, input: unknown) =>
		adapter.desktopAct(requireString(sessionId, "sessionId"), input),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.DESKTOP_CONTROL_LAUNCH_APP, (_event, sessionId: unknown, input: unknown) =>
		adapter.desktopLaunchApp(requireString(sessionId, "sessionId"), input),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.DESKTOP_CONTROL_CLOSE_APP, (_event, sessionId: unknown, input: unknown) =>
		adapter.desktopCloseApp(requireString(sessionId, "sessionId"), input),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.DESKTOP_CONTROL_OVERLAY, (_event, sessionId: unknown, input: unknown) =>
		adapter.desktopOverlay(requireString(sessionId, "sessionId"), input),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.DESKTOP_CONTROL_PERMISSION_STATUS, (_event, sessionId: unknown) =>
		adapter.desktopPermissionStatus(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.DESKTOP_CONTROL_PERMISSION_REQUEST,
		(_event, sessionId: unknown, input: unknown) =>
			adapter.desktopPermissionRequest(requireString(sessionId, "sessionId"), input),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.AI_MODEL_LIST, (_event, sessionId: unknown) =>
		adapter.listAiModels(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.AI_COMPLETE, (_event, sessionId: unknown, input: unknown) =>
		settlePluginAiRequest(() => adapter.completeAi(requireString(sessionId, "sessionId"), input)),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.AI_STREAM,
		async (event, sessionIdValue: unknown, requestIdValue: unknown, input: unknown) => {
			const sessionId = requireString(sessionIdValue, "sessionId");
			const requestId = requireString(requestIdValue, "requestId");
			if (requestId.length > 128) throw new Error("requestId must not exceed 128 characters");
			const key = aiStreamKey(event.sender.id, requestId);
			if (aiStreams.has(key)) throw new Error(`AI stream already exists: ${requestId}`);
			const controller = new AbortController();
			aiStreams.set(key, { sessionId, controller });
			const abort = (): void => controller.abort();
			event.sender.once("destroyed", abort);
			try {
				return await settlePluginAiRequest(() =>
					adapter.streamAi(sessionId, input, {
						signal: controller.signal,
						onEvent: (streamEvent) => {
							if (!event.sender.isDestroyed()) {
								event.sender.send(PLUGIN_CAPABILITY_CHANNELS.AI_STREAM_EVENT, {
									sessionId,
									requestId,
									event: streamEvent,
								});
							}
						},
					}),
				);
			} finally {
				event.sender.removeListener("destroyed", abort);
				aiStreams.delete(key);
			}
		},
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.AI_STREAM_CANCEL,
		(event, sessionIdValue: unknown, requestIdValue: unknown) => {
			const sessionId = requireString(sessionIdValue, "sessionId");
			const requestId = requireString(requestIdValue, "requestId");
			const stream = aiStreams.get(aiStreamKey(event.sender.id, requestId));
			if (stream?.sessionId === sessionId) stream.controller.abort();
		},
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.AI_CHAT, (_event, sessionId: unknown, input: unknown) =>
		settlePluginAiRequest(() => adapter.chatAi(requireString(sessionId, "sessionId"), input)),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.AGENT_SETTINGS_EXPERIMENTAL_GET, (_event, sessionId: unknown) =>
		adapter.getAgentExperimental(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.AGENT_SETTINGS_EXPERIMENTAL_SET,
		(_event, sessionId: unknown, input: unknown) =>
			adapter.setAgentExperimental(requireString(sessionId, "sessionId"), input),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.AGENT_SETTINGS_IMAGE_GENERATION_GET, (_event, sessionId: unknown) =>
		adapter.getAgentImageGeneration(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.AGENT_SETTINGS_IMAGE_GENERATION_SET,
		(_event, sessionId: unknown, input: unknown) =>
			adapter.setAgentImageGeneration(requireString(sessionId, "sessionId"), input),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.AGENT_SETTINGS_VIDEO_GENERATION_GET, (_event, sessionId: unknown) =>
		adapter.getAgentVideoGeneration(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.AGENT_SETTINGS_VIDEO_GENERATION_SET,
		(_event, sessionId: unknown, input: unknown) =>
			adapter.setAgentVideoGeneration(requireString(sessionId, "sessionId"), input),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.GENERAL_SETTINGS_GET, (_event, sessionId: unknown) =>
		adapter.getGeneralSettings(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.GENERAL_SETTINGS_NOTIFICATIONS_SET,
		(_event, sessionId: unknown, enabled: unknown) =>
			adapter.setNotifications(requireString(sessionId, "sessionId"), requireBoolean(enabled, "enabled")),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.GENERAL_SETTINGS_DEFAULT_EXECUTION_MODE_SET,
		(_event, sessionId: unknown, mode: unknown) =>
			adapter.setDefaultExecutionMode(requireString(sessionId, "sessionId"), requireExecutionMode(mode)),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.GENERAL_SETTINGS_WORKSPACE_SET,
		(_event, sessionId: unknown, path: unknown) =>
			adapter.setWorkspace(requireString(sessionId, "sessionId"), requireString(path, "path")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.IM_STATUS_GET, (_event, sessionId: unknown) =>
		adapter.getImStatus(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.IM_LOG_LIST, (_event, sessionId: unknown, limit: unknown) =>
		adapter.listImLogs(requireString(sessionId, "sessionId"), requireNumber(limit, "limit")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.IM_ENABLED_SET, (_event, sessionId: unknown, enabled: unknown) =>
		adapter.setImEnabled(requireString(sessionId, "sessionId"), requireBoolean(enabled, "enabled")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.IM_RESTART, (_event, sessionId: unknown) =>
		adapter.restartIm(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.IM_AGENT_MODEL_SET,
		(_event, sessionId: unknown, modelKey: unknown, reasoningLevel: unknown) =>
			adapter.setImAgentModel(
				requireString(sessionId, "sessionId"),
				requireNullableString(modelKey, "modelKey"),
				reasoningLevel === undefined ? undefined : requireText(reasoningLevel, "reasoningLevel"),
			),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.MODEL_LIST, (_event, sessionId: unknown) =>
		adapter.listModels(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.MODEL_OWNED_PROVIDERS_REPLACE,
		(_event, sessionId: unknown, providers: unknown) =>
			adapter.replaceOwnedModelProviders(
				requireString(sessionId, "sessionId"),
				providers as Record<string, unknown>,
			),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.MODEL_OWNED_PROVIDERS_LIST, (_event, sessionId: unknown) =>
		adapter.listOwnedModelProviders(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.MODEL_GATEWAY_PROVIDERS_LIST, (_event, sessionId: unknown) =>
		adapter.listGatewayProviders(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.MODEL_PROVIDER_GATEWAY_SET,
		(_event, sessionId: unknown, providerId: unknown, gateway: unknown) =>
			adapter.setProviderGateway(
				requireString(sessionId, "sessionId"),
				requireString(providerId, "providerId"),
				gateway,
			),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.MODEL_CONFIG_GET, (_event, sessionId: unknown) =>
		adapter.getModelConfig(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.MODEL_PROVIDER_GET, (_event, sessionId: unknown, provider: unknown) =>
		adapter.getModelProvider(requireString(sessionId, "sessionId"), requireString(provider, "provider")),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.MODEL_PROBE,
		(_event, sessionId: unknown, provider: unknown, model: unknown) =>
			adapter.probeModel(
				requireString(sessionId, "sessionId"),
				requireString(provider, "provider"),
				requireString(model, "model"),
			),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.MODEL_KEY_VALIDATE,
		(_event, sessionId: unknown, modelKey: unknown, operation: unknown) =>
			adapter.validateModelKey(
				requireString(sessionId, "sessionId"),
				requireString(modelKey, "modelKey"),
				optionalString(operation, "operation"),
			),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.MODEL_DEFAULT_SET, (_event, sessionId: unknown, modelKey: unknown) =>
		adapter.setDefaultModel(requireString(sessionId, "sessionId"), requireString(modelKey, "modelKey")),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.MODEL_PROVIDER_UPSERT,
		(_event, sessionId: unknown, provider: unknown, data: unknown) =>
			adapter.upsertModelProvider(requireString(sessionId, "sessionId"), requireString(provider, "provider"), data),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.MODEL_PROVIDER_REMOVE, (_event, sessionId: unknown, provider: unknown) =>
		adapter.removeModelProvider(requireString(sessionId, "sessionId"), requireString(provider, "provider")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.MEDIA_PROVIDER_LIST, (_event, sessionId: unknown) =>
		adapter.listMediaProviders(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.MEDIA_SUBMIT, (_event, sessionId: unknown, input: unknown) =>
		adapter.submitMedia(requireString(sessionId, "sessionId"), input),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.OCR_PROVIDER_LIST, (_event, sessionId: unknown) =>
		adapter.listOcrProviders(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.OCR_RECOGNIZE, (_event, sessionId: unknown, input: unknown) =>
		adapter.recognizeOcr(requireString(sessionId, "sessionId"), input),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.JOB_GET, (_event, sessionId: unknown, id: unknown) =>
		adapter.getJob(requireString(sessionId, "sessionId"), requireString(id, "id")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.JOB_CANCEL, (_event, sessionId: unknown, id: unknown) =>
		adapter.cancelJob(requireString(sessionId, "sessionId"), requireString(id, "id")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.ARTIFACT_PERSIST, (_event, sessionId: unknown, input: unknown) =>
		adapter.persistArtifact(requireString(sessionId, "sessionId"), input),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.ARTIFACT_RELEASE, (_event, sessionId: unknown, artifactId: unknown) =>
		adapter.releaseArtifact(requireString(sessionId, "sessionId"), requireString(artifactId, "artifactId")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.MCP_SERVER_LIST, (_event, sessionId: unknown, target?: unknown) =>
		adapter.listMcpServers(requireString(sessionId, "sessionId"), optionalMcpTarget(target)),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.MCP_SERVER_GET,
		(_event, sessionId: unknown, name: unknown, target?: unknown) =>
			adapter.getMcpServer(
				requireString(sessionId, "sessionId"),
				requireString(name, "name"),
				optionalMcpTarget(target),
			),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.MCP_SERVER_UPSERT,
		(_event, sessionId: unknown, name: unknown, data: unknown, target?: unknown) =>
			adapter.upsertMcpServer(
				requireString(sessionId, "sessionId"),
				requireString(name, "name"),
				data,
				optionalMcpTarget(target),
			),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.MCP_SERVER_SET_ENABLED,
		(_event, sessionId: unknown, name: unknown, enabled: unknown, target?: unknown) =>
			adapter.setMcpServerEnabled(
				requireString(sessionId, "sessionId"),
				requireString(name, "name"),
				requireBoolean(enabled, "enabled"),
				optionalMcpTarget(target),
			),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.MCP_SERVER_REMOVE,
		(_event, sessionId: unknown, name: unknown, target?: unknown) =>
			adapter.removeMcpServer(
				requireString(sessionId, "sessionId"),
				requireString(name, "name"),
				optionalMcpTarget(target),
			),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.BATCH_PROJECT_LIST, (_event, sessionId: unknown) =>
		adapter.listBatchProjects(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.BATCH_PROJECT_GET, (_event, sessionId: unknown, projectId: unknown) =>
		adapter.getBatchProject(requireString(sessionId, "sessionId"), requireString(projectId, "projectId")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.BATCH_PROJECT_CREATE, (_event, sessionId: unknown, data: unknown) =>
		adapter.createBatchProject(requireString(sessionId, "sessionId"), data),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.BATCH_PROJECT_UPDATE,
		(_event, sessionId: unknown, projectId: unknown, data: unknown) =>
			adapter.updateBatchProject(requireString(sessionId, "sessionId"), requireString(projectId, "projectId"), data),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.BATCH_PROJECT_DELETE, (_event, sessionId: unknown, projectId: unknown) =>
		adapter.deleteBatchProject(requireString(sessionId, "sessionId"), requireString(projectId, "projectId")),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.BATCH_TASK_RUN,
		(_event, sessionId: unknown, projectId: unknown, taskId: unknown) =>
			adapter.runBatchTask(
				requireString(sessionId, "sessionId"),
				requireString(projectId, "projectId"),
				requireString(taskId, "taskId"),
			),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.BATCH_TASK_RETRY,
		(_event, sessionId: unknown, projectId: unknown, taskId: unknown) =>
			adapter.retryBatchTask(
				requireString(sessionId, "sessionId"),
				requireString(projectId, "projectId"),
				requireString(taskId, "taskId"),
			),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.BATCH_TASK_STOP,
		(_event, sessionId: unknown, projectId: unknown, taskId: unknown) =>
			adapter.stopBatchTask(
				requireString(sessionId, "sessionId"),
				requireString(projectId, "projectId"),
				requireString(taskId, "taskId"),
			),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.BATCH_TASK_DELETE,
		(_event, sessionId: unknown, projectId: unknown, taskId: unknown) =>
			adapter.deleteBatchTask(
				requireString(sessionId, "sessionId"),
				requireString(projectId, "projectId"),
				requireString(taskId, "taskId"),
			),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.BATCH_TASK_RESUME,
		(_event, sessionId: unknown, projectId: unknown, taskId: unknown) =>
			adapter.resumeBatchTask(
				requireString(sessionId, "sessionId"),
				requireString(projectId, "projectId"),
				requireString(taskId, "taskId"),
			),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.BATCH_TASK_RESUME_WITH_TEXT,
		(_event, sessionId: unknown, projectId: unknown, taskId: unknown, text: unknown) =>
			adapter.resumeBatchTaskWithText(
				requireString(sessionId, "sessionId"),
				requireString(projectId, "projectId"),
				requireString(taskId, "taskId"),
				requireText(text, "text"),
			),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.BATCH_TASK_SESSION_DELETE,
		(_event, sessionId: unknown, projectId: unknown, taskId: unknown) =>
			adapter.deleteBatchTaskSession(
				requireString(sessionId, "sessionId"),
				requireString(projectId, "projectId"),
				requireString(taskId, "taskId"),
			),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.BATCH_PROJECT_TASK_DELETE_ALL,
		(_event, sessionId: unknown, projectId: unknown) =>
			adapter.deleteAllBatchTasks(requireString(sessionId, "sessionId"), requireString(projectId, "projectId")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.BATCH_PROJECT_START, (_event, sessionId: unknown, projectId: unknown) =>
		adapter.startBatchProject(requireString(sessionId, "sessionId"), requireString(projectId, "projectId")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.BATCH_PROJECT_STOP, (_event, sessionId: unknown, projectId: unknown) =>
		adapter.stopBatchProject(requireString(sessionId, "sessionId"), requireString(projectId, "projectId")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.BATCH_PROJECT_RESET, (_event, sessionId: unknown, projectId: unknown) =>
		adapter.resetBatchProject(requireString(sessionId, "sessionId"), requireString(projectId, "projectId")),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.BATCH_PROJECT_FAILED_TASK_RESET,
		(_event, sessionId: unknown, projectId: unknown, taskIds: unknown) =>
			adapter.resetFailedBatchTasks(
				requireString(sessionId, "sessionId"),
				requireString(projectId, "projectId"),
				requireStringArray(taskIds, "taskIds"),
			),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.FS_READ_DIRECTORY, (_event, sessionId: unknown, path: unknown) => {
		const session = requireString(sessionId, "sessionId");
		const target = requireString(path, "path");
		return attributePluginFailure(session, "fs.readDirectory", target, () => adapter.readDirectory(session, target));
	});
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.FS_READ_FILE, (_event, sessionId: unknown, path: unknown) => {
		const session = requireString(sessionId, "sessionId");
		const target = requireString(path, "path");
		return attributePluginFailure(session, "fs.readFile", target, () => adapter.readFile(session, target));
	});
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.FS_READ_BINARY_FILE, (_event, sessionId: unknown, path: unknown) =>
		adapter.readBinaryFile(requireString(sessionId, "sessionId"), requireString(path, "path")),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.FS_GET_PREVIEW_URL,
		(_event, sessionId: unknown, path: unknown, options: unknown) =>
			adapter.getPreviewUrl(
				requireString(sessionId, "sessionId"),
				requireString(path, "path"),
				typeof options === "object" && options !== null
					? (options as { readonly mimeType?: unknown; readonly kind?: unknown })
					: undefined,
			),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.FS_WRITE_FILE,
		(_event, sessionId: unknown, path: unknown, content: unknown, encoding: unknown) => {
			if (typeof content !== "string") throw new Error("content must be a string");
			if (encoding !== undefined && encoding !== "utf8" && encoding !== "base64") {
				throw new Error("encoding must be utf8 or base64");
			}
			return adapter.writeFile(
				requireString(sessionId, "sessionId"),
				requireString(path, "path"),
				content,
				encoding,
			);
		},
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.FS_STAT, (_event, sessionId: unknown, path: unknown) => {
		const session = requireString(sessionId, "sessionId");
		const target = requireString(path, "path");
		return attributePluginFailure(session, "fs.stat", target, () => adapter.stat(session, target));
	});
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.FS_RENAME,
		(_event, sessionId: unknown, oldPath: unknown, newPath: unknown) =>
			adapter.rename(
				requireString(sessionId, "sessionId"),
				requireString(oldPath, "oldPath"),
				requireString(newPath, "newPath"),
			),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.FS_DELETE, (_event, sessionId: unknown, path: unknown) =>
		adapter.delete(requireString(sessionId, "sessionId"), requireString(path, "path")),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.FS_MOVE,
		(_event, sessionId: unknown, sourcePath: unknown, destinationDirectory: unknown) =>
			adapter.move(
				requireString(sessionId, "sessionId"),
				requireString(sourcePath, "sourcePath"),
				requireString(destinationDirectory, "destinationDirectory"),
			),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.FS_CREATE_DIRECTORY, (_event, sessionId: unknown, path: unknown) =>
		adapter.createDirectory(requireString(sessionId, "sessionId"), requireString(path, "path")),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.FS_LIST_FILES_RECURSIVE,
		(_event, sessionId: unknown, path: unknown, options: unknown) =>
			adapter.listFilesRecursive(
				requireString(sessionId, "sessionId"),
				requireString(path, "path"),
				optionalListRecursiveOptions(options),
			),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.PROJECT_LIST, (_event, sessionId: unknown) =>
		adapter.listProjects(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.PROJECT_CREATE,
		(_event, sessionId: unknown, name: unknown, path: unknown) =>
			adapter.createProject(
				requireString(sessionId, "sessionId"),
				requireString(name, "name"),
				optionalString(path, "path"),
			),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.PROJECT_OPEN, (_event, sessionId: unknown, path: unknown, name: unknown) =>
		adapter.openProject(
			requireString(sessionId, "sessionId"),
			requireString(path, "path"),
			optionalString(name, "name"),
		),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.PROJECT_RENAME,
		(_event, sessionId: unknown, path: unknown, name: unknown) =>
			adapter.renameProject(
				requireString(sessionId, "sessionId"),
				requireString(path, "path"),
				requireString(name, "name"),
			),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.PROJECT_ARCHIVE, (_event, sessionId: unknown, path: unknown) =>
		adapter.archiveProject(requireString(sessionId, "sessionId"), requireString(path, "path")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.PROJECT_UNARCHIVE, (_event, sessionId: unknown, path: unknown) =>
		adapter.unarchiveProject(requireString(sessionId, "sessionId"), requireString(path, "path")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.PROJECT_REMOVE, (_event, sessionId: unknown, path: unknown) =>
		adapter.removeProject(requireString(sessionId, "sessionId"), requireString(path, "path")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.SESSION_LIST, (_event, sessionId: unknown, cwd: unknown) =>
		adapter.listSessions(requireString(sessionId, "sessionId"), requireString(cwd, "cwd")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.SESSION_LIST_RUNTIME_PROJECTS, (_event, sessionId: unknown) =>
		adapter.listRuntimeProjects(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.SKILL_LIST, (_event, sessionId: unknown, cwd: unknown) =>
		adapter.listSkills(requireString(sessionId, "sessionId"), optionalString(cwd, "cwd")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.SKILL_INSTALLED_LIST, (_event, sessionId: unknown) =>
		adapter.listInstalledSkills(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.SKILL_INSTALLED_SET_ENABLED,
		(_event, sessionId: unknown, name: unknown, enabled: unknown) =>
			adapter.setSkillEnabled(
				requireString(sessionId, "sessionId"),
				requireString(name, "name"),
				requireBoolean(enabled, "enabled"),
			),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.SKILL_INSTALLED_UNINSTALL,
		(_event, sessionId: unknown, name: unknown, type: unknown) =>
			adapter.uninstallSkill(
				requireString(sessionId, "sessionId"),
				requireString(name, "name"),
				optionalSkillType(type),
			),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.SKILL_SWARM_READ, (_event, sessionId: unknown, name: unknown) =>
		adapter.readSwarmSkill(requireString(sessionId, "sessionId"), requireString(name, "name")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.SKILL_SWARM_CREATE, (_event, sessionId: unknown, input: unknown) =>
		adapter.createSwarmSkill(requireString(sessionId, "sessionId"), input),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.SKILL_SWARM_UPDATE, (_event, sessionId: unknown, input: unknown) =>
		adapter.updateSwarmSkill(requireString(sessionId, "sessionId"), input),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.SKILL_SWARM_DELETE, (_event, sessionId: unknown, name: unknown) =>
		adapter.deleteSwarmSkill(requireString(sessionId, "sessionId"), requireString(name, "name")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.SHORTCUT_SETTINGS_GET, (_event, sessionId: unknown) =>
		adapter.getShortcutSettings(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.SHORTCUT_BINDING_SET,
		(_event, sessionId: unknown, id: unknown, shortcut: unknown) =>
			adapter.setShortcutBinding(
				requireString(sessionId, "sessionId"),
				requireString(id, "id"),
				requireText(shortcut, "shortcut"),
			),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.SHORTCUT_BINDING_RESET, (_event, sessionId: unknown, id: unknown) =>
		adapter.resetShortcutBinding(requireString(sessionId, "sessionId"), requireString(id, "id")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.SHORTCUT_BINDING_RESET_ALL, (_event, sessionId: unknown) =>
		adapter.resetAllShortcutBindings(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.QUICK_PANEL_TRIGGER_SET, (_event, sessionId: unknown, trigger: unknown) =>
		adapter.setQuickPanelTrigger(requireString(sessionId, "sessionId"), requireQuickPanelTrigger(trigger)),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.QUICK_PANEL_POST_SEND_BEHAVIOR_SET,
		(_event, sessionId: unknown, behavior: unknown) =>
			adapter.setQuickPanelPostSendBehavior(
				requireString(sessionId, "sessionId"),
				requireQuickPanelBehavior(behavior),
			),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.DOWNLOAD_LIST, (_event, sessionId: unknown) =>
		adapter.listDownloads(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.DOWNLOAD_CANCEL, (_event, sessionId: unknown, id: unknown) =>
		adapter.cancelDownload(requireString(sessionId, "sessionId"), requireString(id, "id")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.STORAGE_USAGE_SCAN, (_event, sessionId: unknown) =>
		adapter.scanStorageUsage(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.STORAGE_USAGE_LAST_SCAN_GET, (_event, sessionId: unknown) =>
		adapter.getLastStorageScan(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.STORAGE_USAGE_CLEAN, (_event, sessionId: unknown, ids: unknown) =>
		adapter.cleanStorageUsage(requireString(sessionId, "sessionId"), requireStringArray(ids, "ids")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.UPDATER_STATE_GET, (_event, sessionId: unknown) =>
		adapter.getUpdaterState(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.UPDATER_CURRENT_VERSION_GET, (_event, sessionId: unknown) =>
		adapter.getUpdaterCurrentVersion(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.UPDATER_CHECK, (_event, sessionId: unknown) =>
		adapter.checkUpdater(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.UPDATER_DOWNLOAD, (_event, sessionId: unknown) =>
		adapter.downloadUpdater(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.UPDATER_INSTALL, (_event, sessionId: unknown) =>
		adapter.installUpdater(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.UPDATER_DISMISS, (_event, sessionId: unknown) =>
		adapter.dismissUpdater(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.UPDATER_CANCEL, (_event, sessionId: unknown) =>
		adapter.cancelUpdater(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.KNOWLEDGE_BASE_LIST, (_event, sessionId: unknown) =>
		adapter.listKnowledgeBases(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.KNOWLEDGE_FILE_STATUS_LIST, (_event, sessionId: unknown) =>
		adapter.listKnowledgeFileStatuses(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.KNOWLEDGE_PROCESSING_STATUS_GET, (_event, sessionId: unknown) =>
		adapter.isKnowledgeProcessing(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.KNOWLEDGE_PROCESSING_SETTINGS_GET, (_event, sessionId: unknown) =>
		adapter.getKnowledgeProcessing(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.KNOWLEDGE_BASE_CREATE, (_event, sessionId: unknown, name: unknown) =>
		adapter.createKnowledgeBase(requireString(sessionId, "sessionId"), requireString(name, "name")),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.KNOWLEDGE_BASE_RENAME,
		(_event, sessionId: unknown, name: unknown, newName: unknown) =>
			adapter.renameKnowledgeBase(
				requireString(sessionId, "sessionId"),
				requireString(name, "name"),
				requireString(newName, "newName"),
			),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.KNOWLEDGE_BASE_DELETE, (_event, sessionId: unknown, name: unknown) =>
		adapter.deleteKnowledgeBase(requireString(sessionId, "sessionId"), requireString(name, "name")),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.KNOWLEDGE_ENTRY_ADD_FILES,
		(_event, sessionId: unknown, kbId: unknown, paths: unknown, move: unknown) =>
			adapter.addKnowledgeFiles(
				requireString(sessionId, "sessionId"),
				requireString(kbId, "kbId"),
				requireStringArray(paths, "paths"),
				requireBoolean(move, "move"),
			),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.KNOWLEDGE_ENTRY_DELETE,
		(_event, sessionId: unknown, kbId: unknown, relPath: unknown) =>
			adapter.deleteKnowledgeEntry(
				requireString(sessionId, "sessionId"),
				requireString(kbId, "kbId"),
				requireString(relPath, "relPath"),
			),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.KNOWLEDGE_PROCESSING_SCAN, (_event, sessionId: unknown) =>
		adapter.scanKnowledgeNow(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.KNOWLEDGE_PROCESSING_RETRY_FAILED, (_event, sessionId: unknown) =>
		adapter.retryFailedKnowledge(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.KNOWLEDGE_PROCESSING_SETTINGS_SET,
		(_event, sessionId: unknown, data: unknown) =>
			adapter.setKnowledgeProcessing(requireString(sessionId, "sessionId"), data),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.SCHEDULER_TASK_LIST, (_event, sessionId: unknown) =>
		adapter.listScheduledTasks(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.SCHEDULER_TASK_GET, (_event, sessionId: unknown, taskId: unknown) =>
		adapter.getScheduledTask(requireString(sessionId, "sessionId"), requireString(taskId, "taskId")),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.SCHEDULER_TASK_HISTORY_LIST,
		(_event, sessionId: unknown, taskId: unknown) =>
			adapter.listScheduledTaskHistory(requireString(sessionId, "sessionId"), requireString(taskId, "taskId")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.SCHEDULER_TASK_CREATE, (_event, sessionId: unknown, data: unknown) =>
		adapter.createScheduledTask(requireString(sessionId, "sessionId"), data),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.SCHEDULER_TASK_UPDATE,
		(_event, sessionId: unknown, taskId: unknown, data: unknown) =>
			adapter.updateScheduledTask(requireString(sessionId, "sessionId"), requireString(taskId, "taskId"), data),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.SCHEDULER_TASK_DELETE, (_event, sessionId: unknown, taskId: unknown) =>
		adapter.deleteScheduledTask(requireString(sessionId, "sessionId"), requireString(taskId, "taskId")),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.SCHEDULER_TASK_SET_ENABLED,
		(_event, sessionId: unknown, taskId: unknown, enabled: unknown) =>
			adapter.setScheduledTaskEnabled(
				requireString(sessionId, "sessionId"),
				requireString(taskId, "taskId"),
				requireBoolean(enabled, "enabled"),
			),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.SCHEDULER_TASK_RUN, (_event, sessionId: unknown, taskId: unknown) =>
		adapter.runScheduledTask(requireString(sessionId, "sessionId"), requireString(taskId, "taskId")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.SCHEDULER_TASK_ABORT, (_event, sessionId: unknown, taskId: unknown) =>
		adapter.abortScheduledTask(requireString(sessionId, "sessionId"), requireString(taskId, "taskId")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.WEBHOOK_ENDPOINT_LIST, (_event, sessionId: unknown) =>
		adapter.listWebhookEndpoints(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.WEBHOOK_PROVIDER_LIST, (_event, sessionId: unknown) =>
		adapter.listWebhookProviders(requireString(sessionId, "sessionId")),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.WEBHOOK_ENDPOINT_CREATE, (_event, sessionId: unknown, data: unknown) =>
		adapter.createWebhookEndpoint(requireString(sessionId, "sessionId"), data),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.WEBHOOK_ENDPOINT_UPDATE,
		(_event, sessionId: unknown, id: unknown, data: unknown) =>
			adapter.updateWebhookEndpoint(requireString(sessionId, "sessionId"), requireString(id, "id"), data),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.WEBHOOK_ENDPOINT_DELETE, (_event, sessionId: unknown, id: unknown) =>
		adapter.deleteWebhookEndpoint(requireString(sessionId, "sessionId"), requireString(id, "id")),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.WEBHOOK_ENDPOINT_SET_ENABLED,
		(_event, sessionId: unknown, id: unknown, enabled: unknown) =>
			adapter.setWebhookEndpointEnabled(
				requireString(sessionId, "sessionId"),
				requireString(id, "id"),
				requireBoolean(enabled, "enabled"),
			),
	);
	ipcMain.handle(PLUGIN_CAPABILITY_CHANNELS.WEBHOOK_ENDPOINT_TEST, (_event, sessionId: unknown, id: unknown) =>
		adapter.testWebhookEndpoint(requireString(sessionId, "sessionId"), requireString(id, "id")),
	);
	ipcMain.handle(
		PLUGIN_CAPABILITY_CHANNELS.WEBHOOK_ENDPOINT_SEND,
		(_event, sessionId: unknown, id: unknown, message: unknown) =>
			adapter.sendWebhookMessage(requireString(sessionId, "sessionId"), requireString(id, "id"), message),
	);

	return () => {
		for (const stream of aiStreams.values()) stream.controller.abort();
		aiStreams.clear();
		for (const channel of Object.values(PLUGIN_CAPABILITY_CHANNELS)) ipcMain.removeHandler(channel);
	};
}
