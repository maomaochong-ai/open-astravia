import type { FSWatcher } from "node:fs";
import { watch } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { resolveNodeConfigurationValue } from "@astravia/runtime-node/host";
import { checkSandboxUserDirectory } from "@astravia/runtime-node/sandbox";
import { isSshProjectUri } from "@astravia/ssh-transport";
import { BrowserWindow, clipboard, ipcMain } from "electron";
import type {
	McpConfigData,
	McpHttpServerConfigData,
	McpServerCommonConfigData,
	McpServerConfigData,
	McpStdioServerConfigData,
} from "../../preload/api-types/mcp.js";
import type {
	FsEditableTextSnapshot,
	FsEntry,
	FsFileRef,
	FsSaveEditableTextOptions,
	FsSaveEditableTextResult,
	FsTextPreviewResult,
} from "../../preload/fs-types.js";
import {
	FS_NEEDS_PREVIEW_CONSENT_CHANNEL,
	FS_READ_TEXT_PREVIEW_CHANNEL,
	FS_REQUEST_PREVIEW_CONSENT_CHANNEL,
} from "../../preload/fs-types.js";
import { isRemoteMcpServer } from "../../shared/mcp-server-kind.js";
import { normalizeNotificationPreferences } from "../../shared/notification-preferences.js";
import { normalizeSandboxDirectories } from "../../shared/sandbox-directories.js";
import { normalizeWorktreeCleanup } from "../../shared/worktrees-ipc.js";
import {
	type AppshotConfig,
	type AppshotGesture,
	DEFAULT_CONVERSATION_CWD,
	DEFAULT_CONVERSATION_SESSION_DIR,
	DEFAULT_IM_CONVERSATION_CWD,
	DEFAULT_IM_CONVERSATION_SESSION_DIR,
	type DesktopConfig,
	type DesktopConfigUpdater,
	type ExperimentalConfig,
	expandTildePath,
	isDebugModeEnabled,
	KB_PROCESSING_CWD,
	KB_PROCESSING_SESSION_DIR,
	type KnowledgeBaseConfig,
	normalizeAgentMode,
	normalizeAppshot,
	normalizeExecutionMode,
	normalizeExperimental,
	normalizeImageGeneration,
	normalizeKnowledgeBase,
	normalizeLinkOpenTarget,
	normalizeQuickPanel,
	normalizeShortcuts,
	normalizeVideoGeneration,
	type ProjectEntry,
	persistAstraviaCliPaths,
	type QuickPanelConfig,
	type QuickPanelTrigger,
	readConfigSync,
	readDesktopConfig,
	updateDesktopConfig,
	withUserExecutionMode,
} from "../config/desktop-config-store.js";
import { mergeSessionAssistancePreferences } from "../config/session-assistance-preferences.js";
import {
	allowProjectRoot,
	createFilesystemDirectory,
	createFilesystemEntry,
	deleteFilesystemPath,
	listFilesystemFilesRecursive,
	moveFilesystemPath,
	readEditableTextFile,
	readFilesystemDirectory,
	readFilesystemFile,
	readTextPreviewFile,
	renameFilesystemPath,
	saveEditableTextFile,
	statFilesystemPath,
	writeFilesystemFile,
} from "../filesystem/filesystem-service.js";
import { needsPreviewConsent, requestPreviewConsent } from "../filesystem/preview-consent.js";
import { confirmPreviewConsent } from "../filesystem/preview-consent-dialog.js";
import { watchRemoteDirectory } from "../filesystem/remote-directory-watch.js";
import { getDesktopMcpOAuthService } from "../mcp/mcp-oauth-service.js";
import { getDesktopMcpSettingsService, readMcpConfig, writeMcpConfig } from "../mcp/mcp-settings-service.js";
import { getDesktopMcpSetupLoginService } from "../mcp/mcp-setup-login-service.js";
import { getDesktopMcpToolsService, listDesktopReferenceableMcpServers } from "../mcp/mcp-tools-service.js";
import { fetchProviderModels } from "../models/fetch-models.js";
import { lookupModelMetadata } from "../models/lookup-model-metadata.js";
import { getDesktopModelsDiagnostics } from "../models/model-diagnostics.js";
import { getDesktopModelSettingsService, onDesktopModelSettingsChanged } from "../models/model-settings-host.js";
import type { ModelsConfig } from "../models/model-settings-service.js";
import { probeModelProvider } from "../models/probe.js";
import { refreshDesktopProxy } from "../proxy/proxy-host.js";
import { type DesktopProxyConfigSnapshot, mergeProxyConfigPatch, redactProxyConfig } from "../proxy/proxy-settings.js";
import {
	getLinuxSandboxCapability,
	getSandboxCapability,
	initializeSandboxCapability,
	recheckSandboxCapability,
	type SandboxCapability,
} from "../sandbox/capability.js";
import { getDesktopShortcutService } from "../shortcuts/shortcut-service.js";
import { getGitStatus } from "./git-status.js";

export interface LinuxSandboxConfigState {
	status: "unknown" | "available" | "unavailable";
	backend: "bundled-bwrap" | "system-bwrap" | null;
	reason?: string;
	details?: string;
	checkedAt?: number;
}

export interface DesktopConfigSnapshot extends Omit<DesktopConfig, "proxy"> {
	/** 代理口令不进快照，只留「存过没有」。 */
	proxy: DesktopProxyConfigSnapshot;
	sandbox: SandboxCapability;
	linuxSandbox: LinuxSandboxConfigState;
	/** 默认「对话」项目的绝对路径（~/.astravia/conversation），主进程已确保目录存在。 */
	defaultConversationCwd: string;
	/** im-gateway 自己的 cwd（~/.astravia/im-gateway/conversation）。Claw tab 据此判定一条 session 是否来自 IM。 */
	defaultImConversationCwd: string;
	/** 知识库加工特殊项目的绝对路径（~/.astravia/knowledges/processing_records）。 */
	knowledgeProcessingCwd: string;
}

export {
	type AppshotConfig,
	type AppshotGesture,
	DEFAULT_CONVERSATION_CWD,
	DEFAULT_CONVERSATION_SESSION_DIR,
	DEFAULT_IM_CONVERSATION_CWD,
	DEFAULT_IM_CONVERSATION_SESSION_DIR,
	isDebugModeEnabled,
	type DesktopConfig,
	type DesktopConfigUpdater,
	type ExperimentalConfig,
	KB_PROCESSING_CWD,
	KB_PROCESSING_SESSION_DIR,
	type KnowledgeBaseConfig,
	persistAstraviaCliPaths,
	type ProjectEntry,
	type QuickPanelConfig,
	type QuickPanelTrigger,
	readConfigSync,
	readDesktopConfig,
	updateDesktopConfig,
};
export { readMcpConfig, writeMcpConfig };

// ─── MCP config ───

export type McpServerCommonConfig = McpServerCommonConfigData;
export type McpStdioServerConfig = McpStdioServerConfigData;
export type McpHttpServerConfig = McpHttpServerConfigData;
export type McpServerConfig = McpServerConfigData;
export type McpConfig = McpConfigData;

const CHANNELS = {
	READ_DIR: "astravia:fs:read-dir",
	READ_FILE: "astravia:fs:read-file",
	READ_EDITABLE_TEXT: "astravia:fs:read-editable-text",
	SAVE_EDITABLE_TEXT: "astravia:fs:save-editable-text",
	WRITE_FILE: "astravia:fs:write-file",
	STAT: "astravia:fs:stat",
	RENAME: "astravia:fs:rename",
	DELETE: "astravia:fs:delete",
	MOVE: "astravia:fs:move",
	CREATE_ENTRY: "astravia:fs:create-entry",
	CREATE_DIRECTORY: "astravia:fs:create-directory",
	LIST_SUB_DIRS: "astravia:fs:list-sub-dirs",
	LIST_FILES_RECURSIVE: "astravia:fs:list-files-recursive",
	WATCH_DIR: "astravia:fs:watch-dir",
	UNWATCH_DIR: "astravia:fs:unwatch-dir",
	DIR_CHANGED: "astravia:fs:dir-changed",
	CONFIG_GET: "astravia:config:get",
	CONFIG_SET: "astravia:config:set",
	CONFIG_CHECK_SANDBOX_DIRECTORY: "astravia:config:check-sandbox-directory",
	CONFIG_RECHECK_SANDBOX: "astravia:config:recheck-sandbox",
	MODELS_GET: "astravia:models:get",
	MODELS_SET: "astravia:models:set",
	MODELS_GET_DIAGNOSTICS: "astravia:models:get-diagnostics",
	MODELS_COPY_API_KEY: "astravia:models:copy-api-key",
	MODELS_PROBE: "astravia:models:probe",
	MODELS_FETCH_PROVIDER_MODELS: "astravia:models:fetch-provider-models",
	MODELS_LOOKUP_MODEL_METADATA: "astravia:models:lookup-model-metadata",
	MCP_LIST_TOOLS: "astravia:mcp:list-tools",
	MCP_LIST_REFERENCEABLE: "astravia:mcp:list-referenceable",
	MCP_GET: "astravia:mcp:get",
	MCP_SET: "astravia:mcp:set",
	MCP_LOGIN: "astravia:mcp:login",
	MCP_LOGOUT: "astravia:mcp:logout",
	GIT_STATUS: "astravia:fs:git-status",
	MCP_HAS_AUTH: "astravia:mcp:has-auth",
	MCP_AUTH_STATUS: "astravia:mcp:auth-status",
	MCP_GET_SETUP_LOGIN_STATUS: "astravia:mcp:get-setup-login-status",
	MCP_START_SETUP_LOGIN: "astravia:mcp:start-setup-login",
	MCP_CANCEL_SETUP_LOGIN: "astravia:mcp:cancel-setup-login",
	MCP_CLEAR_SETUP_LOGIN: "astravia:mcp:clear-setup-login",
} as const;

function assertNonEmptyString(value: unknown, fieldName: string): asserts value is string {
	if (typeof value !== "string" || value.trim().length === 0) {
		throw new Error(`Invalid ${fieldName}`);
	}
}

export { allowProjectRoot, assertPathReadableForPreview } from "../filesystem/filesystem-service.js";

/**
 * 进程级远端目录监听表。
 *
 * 与 `disposeAllTerminals()` 同理：`before-quit` 经 `preventDefault() → 清理 → app.exit(0)`
 * 退出，不会触发窗口 `closed` 与 `teardownFs`，必须在退出清理里显式停掉所有远端轮询与订阅，
 * 避免清理期间继续对已关闭的 SSH 连接发起探测。
 */
const activeRemoteWatchers = new Map<string, { stop: () => void; count: number }>();

export function disposeAllRemoteDirectoryWatchers(): void {
	for (const entry of activeRemoteWatchers.values()) entry.stop();
	activeRemoteWatchers.clear();
}

export function registerFsIpc(): () => void {
	const mcp = getDesktopMcpSettingsService();
	const mcpOAuth = getDesktopMcpOAuthService();
	const models = getDesktopModelSettingsService();
	const disposeModelChanged = onDesktopModelSettingsChanged((providerIds) => {
		for (const win of BrowserWindow.getAllWindows()) {
			if (!win.isDestroyed()) win.webContents.send("astravia:models:changed", { providerIds: [...providerIds] });
		}
	});
	const shortcuts = getDesktopShortcutService();
	let apiKeyClipboardClearTimer: ReturnType<typeof setTimeout> | undefined;
	let copiedApiKey: string | undefined;
	const clearCopiedApiKey = (): void => {
		if (copiedApiKey && clipboard.readText() === copiedApiKey) clipboard.clear();
		copiedApiKey = undefined;
		apiKeyClipboardClearTimer = undefined;
	};
	ipcMain.handle(CHANNELS.READ_DIR, async (_event, dirPath: unknown): Promise<FsEntry[]> => {
		assertNonEmptyString(dirPath, "dirPath");
		return readFilesystemDirectory(dirPath);
	});

	ipcMain.handle(
		CHANNELS.READ_FILE,
		async (_event, filePath: unknown): Promise<{ content: string; encoding: "utf8" | "base64" }> => {
			assertNonEmptyString(filePath, "filePath");
			return readFilesystemFile(filePath);
		},
	);

	ipcMain.handle(FS_READ_TEXT_PREVIEW_CHANNEL, async (_event, filePath: unknown): Promise<FsTextPreviewResult> => {
		assertNonEmptyString(filePath, "filePath");
		return readTextPreviewFile(filePath);
	});

	ipcMain.handle(FS_NEEDS_PREVIEW_CONSENT_CHANNEL, (_event, filePath: unknown): boolean => {
		assertNonEmptyString(filePath, "filePath");
		return needsPreviewConsent(filePath);
	});

	ipcMain.handle(FS_REQUEST_PREVIEW_CONSENT_CHANNEL, async (event, filePath: unknown): Promise<boolean> => {
		assertNonEmptyString(filePath, "filePath");
		return requestPreviewConsent(filePath, (scope) =>
			confirmPreviewConsent(scope, BrowserWindow.fromWebContents(event.sender)),
		);
	});

	ipcMain.handle(CHANNELS.READ_EDITABLE_TEXT, async (_event, filePath: unknown): Promise<FsEditableTextSnapshot> => {
		assertNonEmptyString(filePath, "filePath");
		return readEditableTextFile(filePath);
	});

	ipcMain.handle(
		CHANNELS.SAVE_EDITABLE_TEXT,
		async (_event, filePath: unknown, content: unknown, options: unknown): Promise<FsSaveEditableTextResult> => {
			assertNonEmptyString(filePath, "filePath");
			if (typeof content !== "string") throw new Error("Invalid content");
			if (typeof options !== "object" || options === null) throw new Error("Invalid options");
			const saveOptions = options as Partial<FsSaveEditableTextOptions>;
			assertNonEmptyString(saveOptions.expectedRevision, "expectedRevision");
			if (saveOptions.force !== undefined && typeof saveOptions.force !== "boolean") {
				throw new Error("Invalid force");
			}
			if (
				saveOptions.encoding !== undefined &&
				!["utf8", "utf8-bom", "utf16le", "utf16be"].includes(saveOptions.encoding)
			) {
				throw new Error("Invalid encoding");
			}
			return saveEditableTextFile(filePath, content, {
				expectedRevision: saveOptions.expectedRevision,
				force: saveOptions.force,
				encoding: saveOptions.encoding,
			});
		},
	);

	ipcMain.handle(CHANNELS.WRITE_FILE, async (_event, filePath: unknown, content: unknown, encoding: unknown) => {
		assertNonEmptyString(filePath, "filePath");
		if (typeof content !== "string") throw new Error("Invalid content");
		await writeFilesystemFile(filePath, content, encoding === "base64" ? "base64" : "utf8");
	});

	ipcMain.handle(
		CHANNELS.STAT,
		async (_event, filePath: unknown): Promise<{ size: number; modifiedAt: number; createdAt: number } | null> => {
			assertNonEmptyString(filePath, "filePath");
			return statFilesystemPath(filePath);
		},
	);

	ipcMain.handle(CHANNELS.RENAME, async (_event, oldPath: unknown, newPath: unknown) => {
		assertNonEmptyString(oldPath, "oldPath");
		assertNonEmptyString(newPath, "newPath");
		await renameFilesystemPath(oldPath, newPath);
	});

	ipcMain.handle(CHANNELS.DELETE, async (_event, targetPath: unknown) => {
		assertNonEmptyString(targetPath, "targetPath");
		await deleteFilesystemPath(targetPath);
	});

	ipcMain.handle(CHANNELS.MOVE, async (_event, sourcePath: unknown, destDir: unknown) => {
		assertNonEmptyString(sourcePath, "sourcePath");
		assertNonEmptyString(destDir, "destDir");
		await moveFilesystemPath(sourcePath, destDir);
	});

	ipcMain.handle(
		CHANNELS.CREATE_ENTRY,
		async (_event, parentDirectory: unknown, name: unknown, kind: unknown): Promise<FsEntry> => {
			assertNonEmptyString(parentDirectory, "parentDirectory");
			assertNonEmptyString(name, "name");
			if (kind !== "file" && kind !== "directory") throw new Error("Invalid kind");
			return createFilesystemEntry(parentDirectory, name, kind);
		},
	);

	ipcMain.handle(CHANNELS.CREATE_DIRECTORY, async (_event, dirPath: unknown) => {
		assertNonEmptyString(dirPath, "dirPath");
		await createFilesystemDirectory(dirPath);
	});

	ipcMain.handle(
		CHANNELS.LIST_FILES_RECURSIVE,
		async (_event, rootPath: unknown, options?: unknown): Promise<FsFileRef[]> => {
			assertNonEmptyString(rootPath, "rootPath");
			// 只有 @ 面板会要求目录；普通文件检索保持只回文件，调用方不必改。
			const includeDirectories =
				typeof options === "object" &&
				options !== null &&
				(options as { includeDirectories?: unknown }).includeDirectories === true;
			return listFilesystemFilesRecursive(rootPath, { includeDirectories });
		},
	);

	ipcMain.handle(CHANNELS.LIST_SUB_DIRS, async (_event, dirPath: unknown): Promise<FsEntry[]> => {
		assertNonEmptyString(dirPath, "dirPath");
		const resolved = resolve(expandTildePath(dirPath));
		allowProjectRoot(resolved);
		try {
			const entries = await readdir(resolved, { withFileTypes: true });
			const results: FsEntry[] = [];
			for (const entry of entries) {
				if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
				const fullPath = join(resolved, entry.name);
				allowProjectRoot(fullPath);
				try {
					const stats = await stat(fullPath);
					results.push({
						name: entry.name,
						path: fullPath,
						isDirectory: true,
						size: stats.size,
						modifiedAt: stats.mtimeMs,
					});
				} catch {
					// Skip entries we can't stat
				}
			}
			results.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
			return results;
		} catch {
			return [];
		}
	});

	// ─── Directory watchers ───

	const DEBOUNCE_MS = 300;
	// Ref-counted: multiple consumers (file tree, plugin previews) may watch the
	// same directory. Only close the underlying watcher when the last releases it.
	const watchers = new Map<string, { watcher: FSWatcher; count: number }>();
	const debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();
	const remoteWatchers = activeRemoteWatchers;

	function broadcastDirChanged(dirPath: string): void {
		for (const win of BrowserWindow.getAllWindows()) {
			win.webContents.send(CHANNELS.DIR_CHANGED, dirPath);
		}
	}

	ipcMain.handle(CHANNELS.WATCH_DIR, async (_event, dirPath: unknown) => {
		assertNonEmptyString(dirPath, "dirPath");
		if (isSshProjectUri(dirPath)) {
			const existingRemote = remoteWatchers.get(dirPath);
			if (existingRemote) {
				existingRemote.count++;
				return;
			}
			try {
				const stop = watchRemoteDirectory(dirPath, () => broadcastDirChanged(dirPath));
				remoteWatchers.set(dirPath, { stop, count: 1 });
			} catch {
				// 与本机分支一致：监听不上不算错误，文件树仍可手动刷新。
			}
			return;
		}
		const resolved = resolve(dirPath);
		const existing = watchers.get(resolved);
		if (existing) {
			existing.count++;
			return;
		}
		try {
			const watcher = watch(resolved, (_eventType) => {
				// Debounce to avoid flooding on rapid changes
				const existing = debounceTimers.get(resolved);
				if (existing) clearTimeout(existing);
				debounceTimers.set(
					resolved,
					setTimeout(() => {
						debounceTimers.delete(resolved);
						broadcastDirChanged(resolved);
					}, DEBOUNCE_MS),
				);
			});
			watcher.on("error", () => {
				// Directory deleted or became inaccessible — clean up
				watchers.delete(resolved);
				watcher.close();
			});
			watchers.set(resolved, { watcher, count: 1 });
		} catch {
			// Ignore errors (directory may not exist or no permission)
		}
	});

	ipcMain.handle(CHANNELS.UNWATCH_DIR, async (_event, dirPath: unknown) => {
		assertNonEmptyString(dirPath, "dirPath");
		if (isSshProjectUri(dirPath)) {
			const remote = remoteWatchers.get(dirPath);
			if (remote && --remote.count <= 0) {
				remote.stop();
				remoteWatchers.delete(dirPath);
			}
			return;
		}
		const resolved = resolve(dirPath);
		const entry = watchers.get(resolved);
		if (entry) {
			entry.count--;
			if (entry.count <= 0) {
				entry.watcher.close();
				watchers.delete(resolved);
				const timer = debounceTimers.get(resolved);
				if (timer) {
					clearTimeout(timer);
					debounceTimers.delete(resolved);
				}
			}
		}
	});

	ipcMain.handle(CHANNELS.CONFIG_GET, async (): Promise<DesktopConfigSnapshot> => {
		/*
		 * 还没探测过就顺手起一次。沙箱探测是异步的（Windows 的宿主探测最长 10 秒），
		 * 而渲染层读配置就是为了决定「沙箱能不能选」。不在这里预热，面板打开时永远读到
		 * `unknown`——界面看着可选、点击被拒，表现为「切不了」。
		 * `initializeSandboxCapability` 对进行中的探测做了记忆化，重复调用不会叠加进程。
		 */
		if (getSandboxCapability().status === "unknown") {
			void initializeSandboxCapability().catch(() => {
				// 探测失败会在 getSandboxCapability() 里体现为 unavailable，这里不重复处理。
			});
		}
		const config = await readDesktopConfig();
		// Ensure all known paths are authorized for file operations
		for (const p of config.projects) allowProjectRoot(p.path);
		for (const p of config.archivedProjects) allowProjectRoot(p.path);
		if (config.workspacePath) allowProjectRoot(config.workspacePath);
		allowProjectRoot(DEFAULT_CONVERSATION_CWD);
		allowProjectRoot(DEFAULT_IM_CONVERSATION_CWD);
		allowProjectRoot(KB_PROCESSING_CWD);
		return {
			...config,
			// 代理口令与 API Key 同级，绝不下发渲染层。
			proxy: redactProxyConfig(config.proxy),
			sandbox: getSandboxCapability(),
			linuxSandbox: getLinuxSandboxCapability(),
			defaultConversationCwd: DEFAULT_CONVERSATION_CWD,
			defaultImConversationCwd: DEFAULT_IM_CONVERSATION_CWD,
			knowledgeProcessingCwd: KB_PROCESSING_CWD,
		};
	});

	ipcMain.handle(CHANNELS.CONFIG_RECHECK_SANDBOX, () => recheckSandboxCapability());

	ipcMain.handle(CHANNELS.CONFIG_SET, async (_event, config: unknown) => {
		if (typeof config !== "object" || config === null) throw new Error("Invalid config");
		// proxy 与 sessionAssistance 走补丁语义（口令可省略 / 两组偏好分别整组替换），故单独放宽为 unknown。
		const patch = config as Partial<Omit<DesktopConfig, "proxy" | "sessionAssistance">> & {
			proxy?: unknown;
			sessionAssistance?: unknown;
		};
		const next = await updateDesktopConfig((current): DesktopConfig => {
			const withExecutionMode =
				patch.defaultExecutionMode !== undefined
					? withUserExecutionMode(current, normalizeExecutionMode(patch.defaultExecutionMode))
					: current;
			return {
				// updater 在中央队列里拿到最新快照；这张白名单只决定哪些字段允许被补丁改写。
				...current,
				projects: patch.projects ?? current.projects,
				archivedProjects: patch.archivedProjects ?? current.archivedProjects,
				workspacePath: patch.workspacePath ?? current.workspacePath,
				defaultExecutionMode: withExecutionMode.defaultExecutionMode,
				executionModeDefaultSource: withExecutionMode.executionModeDefaultSource,
				fullAccessForSessionsBefore: withExecutionMode.fullAccessForSessionsBefore,
				defaultAgentMode:
					patch.defaultAgentMode !== undefined
						? normalizeAgentMode(patch.defaultAgentMode)
						: current.defaultAgentMode,
				debugMode: patch.debugMode ?? current.debugMode,
				astraviaAppPath: patch.astraviaAppPath ?? current.astraviaAppPath,
				astraviaCliAppPath: patch.astraviaCliAppPath ?? current.astraviaCliAppPath,
				notificationsEnabled: patch.notificationsEnabled ?? current.notificationsEnabled,
				notificationPreferences:
					patch.notificationPreferences !== undefined
						? normalizeNotificationPreferences({
								...current.notificationPreferences,
								...patch.notificationPreferences,
								events: {
									...current.notificationPreferences.events,
									...patch.notificationPreferences.events,
								},
							})
						: current.notificationPreferences,
				linkOpenTarget:
					patch.linkOpenTarget !== undefined
						? normalizeLinkOpenTarget(patch.linkOpenTarget)
						: current.linkOpenTarget,
				language: patch.language ?? current.language,
				inputMcpReferences:
					typeof patch.inputMcpReferences === "boolean" ? patch.inputMcpReferences : current.inputMcpReferences,
				experimental:
					patch.experimental !== undefined
						? normalizeExperimental({ ...current.experimental, ...patch.experimental })
						: current.experimental,
				imageGeneration:
					patch.imageGeneration !== undefined
						? normalizeImageGeneration({ ...current.imageGeneration, ...patch.imageGeneration })
						: current.imageGeneration,
				videoGeneration:
					patch.videoGeneration !== undefined
						? normalizeVideoGeneration({ ...current.videoGeneration, ...patch.videoGeneration })
						: current.videoGeneration,
				knowledgeBase:
					patch.knowledgeBase !== undefined
						? normalizeKnowledgeBase({ ...current.knowledgeBase, ...patch.knowledgeBase })
						: current.knowledgeBase,
				// 每组整组替换，null 恢复「跟随会话」；未传的组保持原值。
				sessionAssistance:
					patch.sessionAssistance !== undefined
						? mergeSessionAssistancePreferences(current.sessionAssistance, patch.sessionAssistance)
						: current.sessionAssistance,
				// bindings 整表替换（支持 reset 删键）；GUI/Action 均传完整 map。
				shortcuts: patch.shortcuts !== undefined ? normalizeShortcuts(patch.shortcuts) : current.shortcuts,
				quickPanel:
					patch.quickPanel !== undefined
						? normalizeQuickPanel({ ...current.quickPanel, ...patch.quickPanel })
						: current.quickPanel,
				appshot:
					patch.appshot !== undefined
						? normalizeAppshot({ ...current.appshot, ...patch.appshot })
						: current.appshot,
				// 补丁省略 password 即沿用已存口令，渲染层不必回传明文。
				proxy: patch.proxy !== undefined ? mergeProxyConfigPatch(current.proxy, patch.proxy) : current.proxy,
				worktreeCleanup:
					patch.worktreeCleanup !== undefined
						? normalizeWorktreeCleanup({ ...current.worktreeCleanup, ...patch.worktreeCleanup })
						: current.worktreeCleanup,
				sandboxDirectories:
					patch.sandboxDirectories !== undefined
						? normalizeSandboxDirectories({ ...current.sandboxDirectories, ...patch.sandboxDirectories })
						: current.sandboxDirectories,
			};
		});
		// Allow all known roots for file operations
		for (const p of next.projects) allowProjectRoot(p.path);
		for (const p of next.archivedProjects) allowProjectRoot(p.path);
		if (next.workspacePath) allowProjectRoot(next.workspacePath);
		if (patch.shortcuts !== undefined) {
			const bindings = next.shortcuts?.bindings ?? {};
			shortcuts.notifyBindingsChanged(bindings as Record<string, string>);
		}
		// 代理改动必须立刻生效：用户改完地址不该还得重启应用。
		if (patch.proxy !== undefined) await refreshDesktopProxy();
	});

	ipcMain.handle(CHANNELS.CONFIG_CHECK_SANDBOX_DIRECTORY, async (_event, path: unknown) => {
		assertNonEmptyString(path, "path");
		return (await checkSandboxUserDirectory(path)) ?? null;
	});

	ipcMain.handle(CHANNELS.MODELS_GET, async (): Promise<ModelsConfig> => {
		return models.getRendererConfig();
	});

	ipcMain.handle(CHANNELS.MODELS_SET, async (_event, config: unknown) => {
		if (typeof config !== "object" || config === null) throw new Error("Invalid models config");
		await models.replaceConfig(config as ModelsConfig);
	});

	ipcMain.handle(CHANNELS.MODELS_GET_DIAGNOSTICS, () => getDesktopModelsDiagnostics());

	ipcMain.handle(CHANNELS.MODELS_COPY_API_KEY, async (_event, providerId: unknown): Promise<boolean> => {
		assertNonEmptyString(providerId, "providerId");
		const keyConfig = await models.getProviderApiKey(providerId.trim());
		const apiKey = keyConfig ? resolveNodeConfigurationValue(keyConfig) : undefined;
		if (!apiKey) return false;

		clipboard.writeText(apiKey);
		if (apiKeyClipboardClearTimer) clearTimeout(apiKeyClipboardClearTimer);
		copiedApiKey = apiKey;
		apiKeyClipboardClearTimer = setTimeout(clearCopiedApiKey, 30_000);
		return true;
	});

	ipcMain.handle(CHANNELS.MODELS_PROBE, async (_event, ref: { provider: string; model: string }) => {
		return probeModelProvider(ref);
	});

	ipcMain.handle(CHANNELS.MODELS_FETCH_PROVIDER_MODELS, async (_event, providerName: unknown) => {
		if (typeof providerName !== "string" || !providerName.trim()) throw new Error("Invalid provider name");
		return fetchProviderModels(providerName.trim());
	});

	ipcMain.handle(CHANNELS.MODELS_LOOKUP_MODEL_METADATA, async (_event, modelId: unknown) => {
		if (typeof modelId !== "string" || !modelId.trim()) throw new Error("Invalid model id");
		return lookupModelMetadata(modelId.trim());
	});

	ipcMain.handle(CHANNELS.MCP_LIST_TOOLS, async (_event, serverName: unknown, cwd: unknown) => {
		if (typeof serverName !== "string" || !serverName.trim()) throw new Error("Invalid server name");
		return getDesktopMcpToolsService().list(serverName.trim(), typeof cwd === "string" ? cwd : undefined);
	});

	ipcMain.handle(CHANNELS.MCP_LIST_REFERENCEABLE, async (_event, cwd: unknown) => {
		return listDesktopReferenceableMcpServers(typeof cwd === "string" ? cwd : undefined);
	});

	ipcMain.handle(CHANNELS.MCP_GET, async (): Promise<McpConfig> => {
		return mcp.getConfig();
	});

	ipcMain.handle(CHANNELS.MCP_SET, async (_event, config: unknown) => {
		await mcp.replaceConfig(config);
		// 不再在保存时 fan-out 重建所有 session。改为每个 session 在用户发
		// prompt 时按需 diff-reload（见 AgentSession._maybeReloadMcpForPrompt）。
		// 这样未使用的 session 不付出代价，且批量任务也能自然感知到变化。
	});

	ipcMain.handle(CHANNELS.MCP_LOGIN, async (_event, serverName: unknown, options?: unknown) => {
		if (typeof serverName !== "string" || !serverName.trim()) {
			throw new Error("Invalid server name");
		}
		const name = serverName.trim();
		const opts = typeof options === "object" && options !== null ? (options as Record<string, unknown>) : {};
		const optionUrl = typeof opts.url === "string" ? opts.url.trim() : "";
		let oauthClientId = typeof opts.oauthClientId === "string" ? opts.oauthClientId.trim() : "";
		let deviceFlow = opts.oauthDeviceFlow === true;
		let scopes = typeof opts.oauthScopes === "string" ? opts.oauthScopes : "";

		let serverUrl = optionUrl;
		// 授权会话要与服务器实际使用的传输一致，否则 SSE 服务器的 token 端点对不上。
		let transport: "streamable-http" | "sse" = "streamable-http";
		// Read mcp.json for anything not passed by the renderer (re-authorize path).
		if (!serverUrl || !oauthClientId || !deviceFlow || !scopes) {
			const config = await mcp.getConfig();
			const server = config.mcpServers[name];
			if (!serverUrl) {
				if (!server) throw new Error(`MCP server '${name}' not found`);
				if (!isRemoteMcpServer(server) || typeof server.url !== "string" || !server.url.trim()) {
					throw new Error(`MCP server '${name}' is not a remote MCP server`);
				}
				serverUrl = server.url.trim();
			}
			if (server && isRemoteMcpServer(server)) {
				if (server.type === "sse") transport = "sse";
				if (!oauthClientId && typeof server.oauthClientId === "string") oauthClientId = server.oauthClientId.trim();
				if (!deviceFlow && server.oauthDeviceFlow === true) deviceFlow = true;
				if (!scopes && typeof server.oauthScopes === "string") scopes = server.oauthScopes;
			}
		}

		if (deviceFlow) {
			if (!oauthClientId) throw new Error(`MCP server '${name}' is missing oauthClientId for the device flow`);
			await mcpOAuth.loginDevice({
				serverName: name,
				serverUrl,
				clientId: oauthClientId,
				scopes: scopes || undefined,
			});
			return;
		}

		await mcpOAuth.loginBrowser({
			serverName: name,
			serverUrl,
			oauthClientId: oauthClientId || undefined,
			transport,
		});
	});

	ipcMain.handle(CHANNELS.MCP_LOGOUT, async (_event, serverName: unknown) => {
		if (typeof serverName !== "string" || !serverName.trim()) {
			throw new Error("Invalid server name");
		}
		mcpOAuth.logout(serverName.trim());
	});

	ipcMain.handle(CHANNELS.MCP_HAS_AUTH, async (_event, serverName: unknown): Promise<boolean> => {
		if (typeof serverName !== "string" || !serverName.trim()) return false;
		return mcpOAuth.hasAuth(serverName.trim());
	});

	ipcMain.handle(CHANNELS.MCP_AUTH_STATUS, async (_event, serverNames: unknown): Promise<Record<string, boolean>> => {
		if (!Array.isArray(serverNames)) return {};
		const result: Record<string, boolean> = {};
		for (const name of serverNames) {
			if (typeof name === "string" && name.trim()) {
				result[name.trim()] = mcpOAuth.hasAuth(name.trim());
			}
		}
		return result;
	});

	ipcMain.handle(CHANNELS.MCP_GET_SETUP_LOGIN_STATUS, async (_event, serverName: unknown) => {
		assertNonEmptyString(serverName, "serverName");
		return getDesktopMcpSetupLoginService().getStatus(serverName.trim());
	});

	ipcMain.handle(CHANNELS.MCP_START_SETUP_LOGIN, async (_event, serverName: unknown, requestId: unknown) => {
		assertNonEmptyString(serverName, "serverName");
		assertNonEmptyString(requestId, "requestId");
		return getDesktopMcpSetupLoginService().start(serverName.trim(), requestId.trim());
	});

	ipcMain.handle(CHANNELS.MCP_CANCEL_SETUP_LOGIN, (_event, requestId: unknown) => {
		assertNonEmptyString(requestId, "requestId");
		return getDesktopMcpSetupLoginService().cancel(requestId.trim());
	});

	ipcMain.handle(CHANNELS.MCP_CLEAR_SETUP_LOGIN, async (_event, serverName: unknown) => {
		assertNonEmptyString(serverName, "serverName");
		return getDesktopMcpSetupLoginService().clear(serverName.trim());
	});

	ipcMain.handle(CHANNELS.GIT_STATUS, async (_event, rootPath: unknown) => {
		assertNonEmptyString(rootPath, "rootPath");
		const statusMap = await getGitStatus(rootPath);
		const result: Record<string, string> = {};
		for (const [path, entry] of statusMap) result[path] = entry.status;
		return result;
	});
	return () => {
		void getDesktopMcpSetupLoginService().cancelAll();
		// Close all directory watchers
		for (const entry of watchers.values()) entry.watcher.close();
		watchers.clear();
		disposeAllRemoteDirectoryWatchers();
		for (const timer of debounceTimers.values()) clearTimeout(timer);
		debounceTimers.clear();
		if (apiKeyClipboardClearTimer) clearTimeout(apiKeyClipboardClearTimer);
		clearCopiedApiKey();

		ipcMain.removeHandler(CHANNELS.READ_DIR);
		ipcMain.removeHandler(CHANNELS.READ_FILE);
		ipcMain.removeHandler(FS_READ_TEXT_PREVIEW_CHANNEL);
		ipcMain.removeHandler(FS_NEEDS_PREVIEW_CONSENT_CHANNEL);
		ipcMain.removeHandler(FS_REQUEST_PREVIEW_CONSENT_CHANNEL);
		ipcMain.removeHandler(CHANNELS.READ_EDITABLE_TEXT);
		ipcMain.removeHandler(CHANNELS.SAVE_EDITABLE_TEXT);
		ipcMain.removeHandler(CHANNELS.WRITE_FILE);
		ipcMain.removeHandler(CHANNELS.STAT);
		ipcMain.removeHandler(CHANNELS.RENAME);
		ipcMain.removeHandler(CHANNELS.DELETE);
		ipcMain.removeHandler(CHANNELS.MOVE);
		ipcMain.removeHandler(CHANNELS.CREATE_ENTRY);
		ipcMain.removeHandler(CHANNELS.CREATE_DIRECTORY);
		ipcMain.removeHandler(CHANNELS.LIST_SUB_DIRS);
		ipcMain.removeHandler(CHANNELS.LIST_FILES_RECURSIVE);
		ipcMain.removeHandler(CHANNELS.WATCH_DIR);
		ipcMain.removeHandler(CHANNELS.UNWATCH_DIR);
		ipcMain.removeHandler(CHANNELS.CONFIG_GET);
		ipcMain.removeHandler(CHANNELS.CONFIG_SET);
		ipcMain.removeHandler(CHANNELS.CONFIG_CHECK_SANDBOX_DIRECTORY);
		ipcMain.removeHandler(CHANNELS.CONFIG_RECHECK_SANDBOX);
		ipcMain.removeHandler(CHANNELS.MODELS_GET);
		ipcMain.removeHandler(CHANNELS.MODELS_SET);
		ipcMain.removeHandler(CHANNELS.MODELS_GET_DIAGNOSTICS);
		ipcMain.removeHandler(CHANNELS.MODELS_COPY_API_KEY);
		ipcMain.removeHandler(CHANNELS.MODELS_PROBE);
		ipcMain.removeHandler(CHANNELS.MODELS_FETCH_PROVIDER_MODELS);
		ipcMain.removeHandler(CHANNELS.MODELS_LOOKUP_MODEL_METADATA);
		ipcMain.removeHandler(CHANNELS.MCP_LIST_TOOLS);
		ipcMain.removeHandler(CHANNELS.MCP_LIST_REFERENCEABLE);
		ipcMain.removeHandler(CHANNELS.MCP_GET);
		ipcMain.removeHandler(CHANNELS.MCP_SET);
		ipcMain.removeHandler(CHANNELS.MCP_LOGIN);
		ipcMain.removeHandler(CHANNELS.MCP_LOGOUT);
		ipcMain.removeHandler(CHANNELS.MCP_HAS_AUTH);
		ipcMain.removeHandler(CHANNELS.MCP_AUTH_STATUS);
		ipcMain.removeHandler(CHANNELS.MCP_GET_SETUP_LOGIN_STATUS);
		ipcMain.removeHandler(CHANNELS.MCP_START_SETUP_LOGIN);
		ipcMain.removeHandler(CHANNELS.MCP_CANCEL_SETUP_LOGIN);
		ipcMain.removeHandler(CHANNELS.MCP_CLEAR_SETUP_LOGIN);
		ipcMain.removeHandler(CHANNELS.GIT_STATUS);
		disposeModelChanged();
	};
}
