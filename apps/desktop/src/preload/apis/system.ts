import type { IpcRenderer, IpcRendererEvent, WebUtils } from "electron";
import {
	PERSIST_IMAGE_FILES_CHANNEL,
	PERSIST_PASTED_TEXT_CHANNEL,
	STAGE_LOCAL_ATTACHMENTS_CHANNEL,
} from "../../shared/image-cache.js";
import { PROJECTS_CHANNELS } from "../../shared/projects-ipc.js";
import type { DesktopApi } from "../api.js";
import type { DesktopThemeChangeRequest } from "../api-types/theme.js";
import {
	FS_NEEDS_PREVIEW_CONSENT_CHANNEL,
	FS_READ_TEXT_PREVIEW_CHANNEL,
	FS_REQUEST_PREVIEW_CONSENT_CHANNEL,
} from "../fs-types.js";
import { onIpcEvent, onIpcVoidEvent } from "./helper.js";

export function createSystemApi(
	ipc: IpcRenderer,
	webUtils: WebUtils,
): Pick<
	DesktopApi,
	| "dialog"
	| "theme"
	| "fs"
	| "skills"
	| "config"
	| "knowledge"
	| "models"
	| "mcp"
	| "media"
	| "runtimes"
	| "settings"
	| "subscription"
	| "shell"
	| "clipboard"
	| "window"
	| "auth"
	| "sponsors"
	| "updater"
	| "tray"
	| "debug"
	| "diagnostics"
	| "permissions"
> {
	return {
		dialog: {
			selectFolder: () => ipc.invoke("astravia:dialog:select-folder"),
			selectFolders: () => ipc.invoke("astravia:dialog:select-folders"),
			selectImages: () => ipc.invoke("astravia:dialog:select-images"),
			selectFiles: (defaultPath) => ipc.invoke("astravia:dialog:select-files", defaultPath),
			selectFile: (options) => ipc.invoke("astravia:dialog:select-file", options),
			openFileContents: (options) => ipc.invoke("astravia:dialog:open-file-contents", options),
			saveHtml: (defaultFileName, content) => ipc.invoke("astravia:dialog:save-html", defaultFileName, content),
			saveData: (defaultFileName, content, encoding, options) =>
				ipc.invoke("astravia:dialog:save-data", defaultFileName, content, encoding, options),
			saveCopy: (sourcePath, options) => ipc.invoke("astravia:dialog:save-copy", sourcePath, options),
			persistImages: (sessionId, images) => ipc.invoke("astravia:dialog:persist-images", sessionId, images),
			persistImageFiles: async (sessionId, files) => {
				const images = await Promise.all(
					files.map(async (file) => {
						const path = webUtils.getPathForFile(file);
						return {
							id: crypto.randomUUID(),
							mimeType: file.type || "image/png",
							source: path
								? ({ kind: "file-path", path } as const)
								: ({ kind: "bytes", data: await file.arrayBuffer() } as const),
						};
					}),
				);
				return ipc.invoke(PERSIST_IMAGE_FILES_CHANNEL, sessionId, images);
			},
			persistPastedText: (sessionId, id, text) => ipc.invoke(PERSIST_PASTED_TEXT_CHANNEL, sessionId, id, text),
			stageLocalAttachments: (sessionId, paths) =>
				ipc.invoke(STAGE_LOCAL_ATTACHMENTS_CHANNEL, sessionId, [...paths]),
		},
		theme: {
			set: (mode) => ipc.invoke("astravia:theme:set", mode),
			getNative: () => ipc.invoke("astravia:theme:get-native"),
			onNativeChanged: (handler) => onIpcEvent(ipc, "astravia:theme:native-changed", handler),
			onModeRequested: (handler) => onIpcEvent(ipc, "astravia:theme:mode-requested", handler),
			onChangeRequested: (handler) => {
				const listener = (_event: IpcRendererEvent, data: unknown) => {
					const request = data as {
						requestId?: unknown;
						mode?: unknown;
						themeId?: unknown;
						cursorStyle?: unknown;
					};
					if (typeof request.requestId !== "string") return;
					const changeRequest: DesktopThemeChangeRequest = {};
					if (request.mode === "light" || request.mode === "dark" || request.mode === "auto") {
						changeRequest.mode = request.mode;
					}
					if (typeof request.themeId === "string") {
						changeRequest.themeId = request.themeId;
					}
					if (request.cursorStyle === "default" || request.cursorStyle === "stoat") {
						changeRequest.cursorStyle = request.cursorStyle;
					}
					void Promise.resolve(handler(changeRequest)).then(
						(state) => ipc.send("astravia:theme:change-response", { requestId: request.requestId, state }),
						(error: unknown) =>
							ipc.send("astravia:theme:change-response", {
								requestId: request.requestId,
								error: error instanceof Error ? error.message : String(error),
							}),
					);
				};
				ipc.on("astravia:theme:change-requested", listener);
				return () => ipc.removeListener("astravia:theme:change-requested", listener);
			},
			onStateRequested: (handler) => {
				const listener = (_event: IpcRendererEvent, data: unknown) => {
					const request = data as { requestId?: unknown };
					if (typeof request.requestId !== "string") return;
					void Promise.resolve(handler()).then(
						(state) => ipc.send("astravia:theme:state-response", { requestId: request.requestId, state }),
						(error: unknown) =>
							ipc.send("astravia:theme:state-response", {
								requestId: request.requestId,
								error: error instanceof Error ? error.message : String(error),
							}),
					);
				};
				ipc.on("astravia:theme:state-requested", listener);
				return () => ipc.removeListener("astravia:theme:state-requested", listener);
			},
			onHelpRequested: (handler) => {
				const listener = (_event: IpcRendererEvent, data: unknown) => {
					const request = data as { requestId?: unknown };
					if (typeof request.requestId !== "string") return;
					void Promise.resolve(handler()).then(
						(help) => ipc.send("astravia:theme:help-response", { requestId: request.requestId, help }),
						(error: unknown) =>
							ipc.send("astravia:theme:help-response", {
								requestId: request.requestId,
								error: error instanceof Error ? error.message : String(error),
							}),
					);
				};
				ipc.on("astravia:theme:help-requested", listener);
				return () => ipc.removeListener("astravia:theme:help-requested", listener);
			},
		},
		fs: {
			readDir: (dirPath) => ipc.invoke("astravia:fs:read-dir", dirPath),
			readFile: (filePath) => ipc.invoke("astravia:fs:read-file", filePath),
			readTextPreviewFile: (filePath) => ipc.invoke(FS_READ_TEXT_PREVIEW_CHANNEL, filePath),
			needsPreviewConsent: (filePath) => ipc.invoke(FS_NEEDS_PREVIEW_CONSENT_CHANNEL, filePath),
			requestPreviewConsent: (filePath) => ipc.invoke(FS_REQUEST_PREVIEW_CONSENT_CHANNEL, filePath),
			readEditableTextFile: (filePath) => ipc.invoke("astravia:fs:read-editable-text", filePath),
			saveEditableTextFile: (filePath, content, options) =>
				ipc.invoke("astravia:fs:save-editable-text", filePath, content, options),
			writeFile: (filePath, content, encoding) =>
				ipc.invoke("astravia:fs:write-file", filePath, content, encoding ?? "utf8"),
			stat: (filePath) => ipc.invoke("astravia:fs:stat", filePath),
			rename: (oldPath, newPath) => ipc.invoke("astravia:fs:rename", oldPath, newPath),
			delete: (targetPath) => ipc.invoke("astravia:fs:delete", targetPath),
			move: (sourcePath, destDir) => ipc.invoke("astravia:fs:move", sourcePath, destDir),
			prepareDrop: (files, destinationDirectory) => {
				const sourcePaths = files.map((file) => webUtils.getPathForFile(file)).filter(Boolean);
				return ipc.invoke("astravia:file-transfer:prepare-drop", sourcePaths, destinationDirectory);
			},
			prepareTransfer: (sourcePaths, destinationDirectory) =>
				ipc.invoke("astravia:file-transfer:prepare-drop", [...sourcePaths], destinationDirectory),
			commitDrop: (planId, action, conflictPolicy) =>
				ipc.invoke("astravia:file-transfer:commit-drop", planId, action, conflictPolicy),
			cancelDrop: (planId) => ipc.invoke("astravia:file-transfer:cancel-drop", planId),
			startDrag: (paths) => ipc.send("astravia:file-transfer:start-drag", [...paths]),
			cacheDragIcon: (path, pngDataUrl) => ipc.send("astravia:file-transfer:cache-drag-icon", path, pngDataUrl),
			createEntry: (parentDirectory, name, kind) =>
				ipc.invoke("astravia:fs:create-entry", parentDirectory, name, kind),
			createDirectory: (dirPath) => ipc.invoke("astravia:fs:create-directory", dirPath),
			listSubDirs: (dirPath) => ipc.invoke("astravia:fs:list-sub-dirs", dirPath),
			listFilesRecursive: (rootPath, options) => ipc.invoke("astravia:fs:list-files-recursive", rootPath, options),
			gitStatus: (rootPath) => ipc.invoke("astravia:fs:git-status", rootPath),
			watchDir: (dirPath) => ipc.invoke("astravia:fs:watch-dir", dirPath),
			unwatchDir: (dirPath) => ipc.invoke("astravia:fs:unwatch-dir", dirPath),
			onDirChanged: (handler) => onIpcEvent(ipc, "astravia:fs:dir-changed", handler),
			pathForFile: (file) => webUtils.getPathForFile(file),
		},
		skills: {
			list: (cwd) => ipc.invoke("astravia:skills:list", cwd),
			installFromMarket: (name, archiveBuffer, type, meta) =>
				ipc.invoke("astravia:skills:install-from-market", name, archiveBuffer, type, meta),
			installFromMarketSlug: (type, slug) => ipc.invoke("astravia:skills:install-from-market-slug", type, slug),
			importCustom: (archiveBuffer) => ipc.invoke("astravia:skills:import-custom", archiveBuffer),
			uninstall: (name, type) => ipc.invoke("astravia:skills:uninstall", name, type),
			toggle: (name) => ipc.invoke("astravia:skills:toggle", name),
			getMarketManifest: () => ipc.invoke("astravia:skills:get-market-manifest"),
			getSkillMdPath: (name, type) => ipc.invoke("astravia:skills:get-skill-md-path", name, type),
			readSwarm: (name) => ipc.invoke("astravia:skills:swarm-read", name),
			createSwarm: (draft) => ipc.invoke("astravia:skills:swarm-create", draft),
			updateSwarm: (name, patch) => ipc.invoke("astravia:skills:swarm-update", name, patch),
			convertToSwarm: (name) => ipc.invoke("astravia:skills:swarm-convert-to-swarm", name),
			convertToRegular: (name) => ipc.invoke("astravia:skills:swarm-convert-to-regular", name),
			deleteSwarm: (name) => ipc.invoke("astravia:skills:swarm-delete", name),
		},
		config: {
			get: () => ipc.invoke("astravia:config:get"),
			set: (config) => ipc.invoke("astravia:config:set", config),
			checkSandboxDirectory: (path) => ipc.invoke("astravia:config:check-sandbox-directory", path),
			recheckSandbox: () => ipc.invoke("astravia:config:recheck-sandbox"),
			onShortcutsChanged: (handler) => onIpcEvent(ipc, "astravia:shortcuts:changed", handler),
			onProjectsChanged: (handler) => onIpcVoidEvent(ipc, PROJECTS_CHANNELS.CHANGED, handler),
		},
		knowledge: {
			scanNow: () => ipc.invoke("astravia:kb:scan-now"),
			retryFailed: () => ipc.invoke("astravia:kb:retry-failed"),
			reload: () => ipc.invoke("astravia:kb:reload"),
			list: () => ipc.invoke("astravia:kb:list"),
			listDir: (kbId, relPath) => ipc.invoke("astravia:kb:list-dir", kbId, relPath),
			fileStatuses: () => ipc.invoke("astravia:kb:statuses"),
			addFiles: (kbId, sourcePaths, move) => ipc.invoke("astravia:kb:add-files", kbId, sourcePaths, move),
			deleteEntry: (kbId, relPath) => ipc.invoke("astravia:kb:delete-entry", kbId, relPath),
			renameEntry: (kbId, relPath, newName) => ipc.invoke("astravia:kb:rename-entry", kbId, relPath, newName),
			create: (name) => ipc.invoke("astravia:kb:create", name),
			delete: (name) => ipc.invoke("astravia:kb:delete", name),
			rename: (oldName, newName) => ipc.invoke("astravia:kb:rename", oldName, newName),
			clearWiki: () => ipc.invoke("astravia:kb:clear-wiki"),
			clearRecords: () => ipc.invoke("astravia:kb:clear-records"),
			deleteWiki: (kbId, relPaths) => ipc.invoke("astravia:kb:delete-wiki", kbId, relPaths),
			isProcessing: () => ipc.invoke("astravia:kb:is-processing"),
			onProcessingChanged: (handler) => onIpcEvent(ipc, "astravia:kb:processing-changed", handler),
			onStatusesChanged: (handler) => onIpcEvent(ipc, "astravia:kb:statuses-changed", handler),
		},
		models: {
			get: () => ipc.invoke("astravia:models:get"),
			set: (config) => ipc.invoke("astravia:models:set", config),
			getDiagnostics: () => ipc.invoke("astravia:models:get-diagnostics"),
			copyApiKey: (providerId) => ipc.invoke("astravia:models:copy-api-key", providerId),
			fetchRemote: () => ipc.invoke("astravia:models:fetch-remote"),
			listPresets: () => ipc.invoke("astravia:models:list-presets"),
			takeMagpieHandoverNotice: () => ipc.invoke("astravia:models:take-magpie-handover-notice"),
			refreshPresetModels: (providerId, apiKey, baseUrl) =>
				ipc.invoke("astravia:models:refresh-preset-models", providerId, apiKey, baseUrl),
			refreshPresetCatalog: () => ipc.invoke("astravia:models:refresh-preset-catalog"),
			onPresetsUpdated: (handler) => onIpcVoidEvent(ipc, "astravia:models:presets-updated", handler),
			probe: (ref) => ipc.invoke("astravia:models:probe", ref),
			fetchProviderModels: (providerName) => ipc.invoke("astravia:models:fetch-provider-models", providerName),
			lookupModelMetadata: (modelId) => ipc.invoke("astravia:models:lookup-model-metadata", modelId),
			onChanged: (handler) => onIpcEvent(ipc, "astravia:models:changed", handler),
		},
		mcp: {
			listTools: (serverName, cwd) => ipc.invoke("astravia:mcp:list-tools", serverName, cwd),
			listReferenceable: (cwd) => ipc.invoke("astravia:mcp:list-referenceable", cwd),
			get: () => ipc.invoke("astravia:mcp:get"),
			set: (config) => ipc.invoke("astravia:mcp:set", config),
			login: (serverName, options) => ipc.invoke("astravia:mcp:login", serverName, options),
			logout: (serverName) => ipc.invoke("astravia:mcp:logout", serverName),
			hasAuth: (serverName) => ipc.invoke("astravia:mcp:has-auth", serverName),
			authStatus: (serverNames) => ipc.invoke("astravia:mcp:auth-status", serverNames),
			getSetupLoginStatus: (serverName) => ipc.invoke("astravia:mcp:get-setup-login-status", serverName),
			startSetupLogin: (serverName, requestId) =>
				ipc.invoke("astravia:mcp:start-setup-login", serverName, requestId),
			cancelSetupLogin: (requestId) => ipc.invoke("astravia:mcp:cancel-setup-login", requestId),
			clearSetupLogin: (serverName) => ipc.invoke("astravia:mcp:clear-setup-login", serverName),
		},
		media: {
			listProviders: () => ipc.invoke("astravia:media:list-providers"),
			getAudioMetadata: (filePath) => ipc.invoke("astravia:media:audio-metadata", filePath),
			customImageProviders: {
				list: () => ipc.invoke("astravia:media:custom-image-providers:list"),
				save: (input) => ipc.invoke("astravia:media:custom-image-providers:save", input),
				remove: (id) => ipc.invoke("astravia:media:custom-image-providers:remove", id),
				fetchModels: (request) => ipc.invoke("astravia:media:custom-image-providers:fetch-models", request),
			},
			customVideoProviders: {
				list: () => ipc.invoke("astravia:media:custom-video-providers:list"),
				save: (input) => ipc.invoke("astravia:media:custom-video-providers:save", input),
				remove: (id) => ipc.invoke("astravia:media:custom-video-providers:remove", id),
			},
			listVideoServiceTemplates: () => ipc.invoke("astravia:media:video-service-templates:list"),
		},
		runtimes: {
			getStatus: () => ipc.invoke("astravia:runtimes:get-status"),
			reinstall: (type) => ipc.invoke("astravia:runtimes:reinstall", type),
			redetect: () => ipc.invoke("astravia:runtimes:redetect"),
			installGit: () => ipc.invoke("astravia:runtimes:install-git"),
			listShellCandidates: () => ipc.invoke("astravia:runtimes:list-shell-candidates"),
			probeShellVersions: (paths) => ipc.invoke("astravia:runtimes:probe-shell-versions", paths),
			getShellPath: () => ipc.invoke("astravia:runtimes:get-shell-path"),
			setShellPath: (path) => ipc.invoke("astravia:runtimes:set-shell-path", path),
		},
		settings: {
			getServerUrl: () => ipc.invoke("astravia:settings:get-server-url"),
			getSiteUrl: () => ipc.invoke("astravia:settings:get-site-url"),
			getModelTransport: () => ipc.invoke("astravia:settings:get-model-transport"),
			setModelTransport: (transport) => ipc.invoke("astravia:settings:set-model-transport", transport),
		},
		subscription: {
			getStatus: () => ipc.invoke("astravia:subscription:status"),
		},
		shell: {
			showInFolder: (fullPath) => ipc.invoke("astravia:shell:show-in-folder", fullPath),
			showItemInFolder: (fullPath) => ipc.invoke("astravia:shell:show-item-in-folder", fullPath),
			openExternal: (url) => ipc.invoke("astravia:shell:open-external", url),
			listExternalApplications: (targetPath) => ipc.invoke("astravia:shell:list-external-applications", targetPath),
			openPathWithApplication: (targetPath, appId, kind) =>
				ipc.invoke("astravia:shell:open-path-with-app", targetPath, appId, kind),
			openPathWithDefaultApplication: (targetPath) =>
				ipc.invoke("astravia:shell:open-path-with-default-app", targetPath),
		},
		clipboard: {
			writeImage: (dataUrl) => ipc.invoke("astravia:clipboard:write-image", dataUrl),
			writeUserMessage: (request) => ipc.invoke("astravia:clipboard:write-user-message", request),
			pasteUserMessage: (sessionId) => ipc.invoke("astravia:clipboard:paste-user-message", sessionId),
		},
		window: {
			minimize: () => ipc.invoke("astravia:window:minimize"),
			maximize: () => ipc.invoke("astravia:window:maximize"),
			close: () => ipc.invoke("astravia:window:close"),
			isMaximized: () => ipc.invoke("astravia:window:is-maximized"),
			onMaximizedChanged: (handler) => onIpcEvent(ipc, "astravia:window:maximized-changed", handler),
			toggleFullScreen: () => ipc.invoke("astravia:window:toggle-full-screen"),
			isFullScreen: () => ipc.invoke("astravia:window:is-full-screen"),
			onFullScreenChanged: (handler) => onIpcEvent(ipc, "astravia:window:full-screen-changed", handler),
			toggleAlwaysOnTop: () => ipc.invoke("astravia:window:toggle-always-on-top"),
			isAlwaysOnTop: () => ipc.invoke("astravia:window:is-always-on-top"),
			captureRegion: (rect, defaultFileName) => ipc.invoke("astravia:window:capture-region", rect, defaultFileName),
			zoom: (direction) => ipc.invoke("astravia:window:zoom", direction),
			setBackgroundColor: (color) => ipc.invoke("astravia:window:set-background-color", color),
		},
		auth: {
			openExternal: (url) => ipc.invoke("astravia:shell:open-external", url),
			startOAuth: () => ipc.invoke("astravia:auth:start-oauth"),
			reopenOAuth: () => ipc.invoke("astravia:auth:reopen-oauth"),
			getSessionState: () => ipc.invoke("astravia:auth:get-session-state"),
			logout: () => ipc.invoke("astravia:auth:logout"),
			forgetRefreshToken: () => ipc.invoke("astravia:auth:forget-refresh-token"),
			passwordLogin: (input) => ipc.invoke("astravia:auth:password-login", "login", input),
			passwordRegister: (input) => ipc.invoke("astravia:auth:password-register", "register", input),
			twoFactorLogin: (input) => ipc.invoke("astravia:auth:login-2fa", input),
			changePassword: (input) => ipc.invoke("astravia:auth:change-password", input),
			smsLogin: (input) => ipc.invoke("astravia:auth:sms-login", input),
			sendSmsCode: (input) => ipc.invoke("astravia:auth:send-sms", input),
			emailLogin: (input) => ipc.invoke("astravia:auth:email-login", input),
			sendEmailCode: (input) => ipc.invoke("astravia:auth:send-email-code", input),
			signupStatus: () => ipc.invoke("astravia:auth:signup-status"),
			requestPasswordReset: (input) => ipc.invoke("astravia:auth:request-password-reset", input),
			confirmPasswordReset: (input) => ipc.invoke("astravia:auth:confirm-password-reset", input),
			onOAuthCallback: (handler) => onIpcVoidEvent(ipc, "astravia:auth:oauth-callback", handler),
			onOAuthRejected: (handler) => onIpcEvent(ipc, "astravia:auth:oauth-rejected", handler),
			onUnauthorized: (handler) => onIpcVoidEvent(ipc, "astravia:auth:unauthorized", handler),
		},
		sponsors: {
			list: () => ipc.invoke("astravia:sponsors:list"),
			onChanged: (handler) => onIpcVoidEvent(ipc, "astravia:sponsors:changed", handler),
		},
		updater: {
			check: () => ipc.invoke("astravia:updater:check"),
			sync: () => ipc.invoke("astravia:updater:sync"),
			getState: () => ipc.invoke("astravia:updater:get-state"),
			getCurrentVersion: () => ipc.invoke("astravia:updater:get-current-version"),
			getCurrentReleaseNote: () => ipc.invoke("astravia:updater:get-current-release-note"),
			download: () => ipc.invoke("astravia:updater:download"),
			install: () => ipc.invoke("astravia:updater:install"),
			dismiss: () => ipc.invoke("astravia:updater:dismiss"),
			cancel: () => ipc.invoke("astravia:updater:cancel"),
			onStateChanged: (handler) => onIpcEvent(ipc, "astravia:updater:state", handler),
		},
		tray: {
			setQuitBehavior: (hideToTray) => ipc.invoke("astravia:tray:set-quit-behavior", hideToTray),
			getQuitBehavior: () => ipc.invoke("astravia:tray:get-quit-behavior"),
			setTooltip: (text) => ipc.invoke("astravia:tray:set-tooltip", text),
		},
		debug: {
			parseToolCalls: (sessionPath) => ipc.invoke("astravia:debug:parse-tool-calls", sessionPath),
			listRequestFiles: (projectName, sessionId) =>
				ipc.invoke("astravia:debug:list-request-files", projectName, sessionId),
			clearDebugDir: () => ipc.invoke("astravia:debug:clear-debug-dir"),
		},
		diagnostics: {
			exportDiagnosticsPackage: (options?: { dialogTitle?: string }) =>
				ipc.invoke("astravia:diagnostics:export", options),
			getLogDir: () => ipc.invoke("astravia:diagnostics:get-log-dir"),
			logRendererEvent: (scope: string, fields: unknown) =>
				ipc.invoke("astravia:diagnostics:log-renderer-event", scope, fields),
		},
		permissions: {
			checkAll: () => ipc.invoke("astravia:permissions:check-all"),
			openPane: (kind) => ipc.invoke("astravia:permissions:open-pane", kind),
		},
	};
}
