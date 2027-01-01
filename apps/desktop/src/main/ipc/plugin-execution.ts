import { ipcMain, webContents } from "electron";
import type {
	PluginCommandRunOptions,
	PluginOffscreenCaptureOptions,
	PluginServiceArtifactPayload,
	PluginServiceRequest,
} from "../../preload/api-types/plugins.js";
import { PLUGIN_EXECUTION_CHANNELS } from "../../shared/plugin-ipc.js";
import { getDesktopCapabilityHost } from "../capabilities/capability-host.js";
import { listExternalApplications, openPathWithApplication, openPathWithDefaultApplication } from "../external-apps.js";
import { getAppIconDataUrl } from "../plugins/app-icon.js";
import { runPluginCommand } from "../plugins/command-runner.js";
import {
	getPluginCommandSpawnStatus,
	type SpawnPluginCommandOptions,
	spawnPluginCommand,
	stopAllPluginSpawns,
	stopPluginCommandSpawn,
} from "../plugins/command-spawner.js";
import {
	capturePluginOffscreen,
	destroyAllOffscreenSessions,
	releasePluginOffscreenSession,
} from "../plugins/offscreen-capture-service.js";
import {
	deletePluginSecret,
	getPluginSecret,
	hasPluginSecret,
	listPluginSecretKeys,
	setPluginSecret,
} from "../plugins/plugin-catalog.js";
import { pluginCliProviderService } from "../plugins/plugin-cli-provider-service.js";
import { pluginServiceProviderService } from "../plugins/plugin-service-provider-service.js";
import { asPluginId, asRequiredString } from "./plugin-input-parsers.js";

const asSecretKey = (value: unknown): string => asRequiredString(value, "plugin secret key");

const handlerChannels = Object.values(PLUGIN_EXECUTION_CHANNELS).filter(
	(channel) =>
		channel !== PLUGIN_EXECUTION_CHANNELS.COMMAND_SPAWN_EXIT &&
		channel !== PLUGIN_EXECUTION_CHANNELS.CLI_PROVIDER_STATUS &&
		channel !== PLUGIN_EXECUTION_CHANNELS.CLI_PROVIDER_SPAWN_EXIT &&
		channel !== PLUGIN_EXECUTION_CHANNELS.SERVICE_STATUS &&
		channel !== PLUGIN_EXECUTION_CHANNELS.SECRETS_CHANGED,
);

/** 同一插件可能同时开着多个视图；密钥变更要让它们各自的 onChange 都收到。 */
function broadcastSecretsChanged(pluginId: string, keys: readonly string[]): void {
	for (const contents of webContents.getAllWebContents()) {
		if (contents.isDestroyed()) continue;
		try {
			contents.send(PLUGIN_EXECUTION_CHANNELS.SECRETS_CHANGED, { pluginId, keys });
		} catch {
			// ignore gone frames
		}
	}
}

export function registerPluginExecutionIpc(): () => void {
	const capabilityAdapter = getDesktopCapabilityHost().adapters.plugin;
	/** 密钥归属只认 capability session，绝不接受调用方自报的 plugin id。 */
	const secretsPluginId = (sessionId: unknown, permission: string): string =>
		capabilityAdapter.pluginIdForSession(asPluginId(sessionId), { permission });
	pluginCliProviderService.ensureEnabledProviders();

	ipcMain.handle(
		PLUGIN_EXECUTION_CHANNELS.COMMAND_RUN,
		(_event, sessionId: unknown, file: unknown, args: unknown, options: unknown) =>
			runPluginCommand(
				capabilityAdapter.pluginIdForSession(asPluginId(sessionId)),
				typeof file === "string" ? file : "",
				args,
				(options ?? undefined) as PluginCommandRunOptions | undefined,
			),
	);
	ipcMain.handle(PLUGIN_EXECUTION_CHANNELS.APP_ICON, (_event, sessionId: unknown, appName: unknown) => {
		// 与 command.run 同一档敏感度（能探测本机装了什么应用），所以同样要求 agent.command.run。
		capabilityAdapter.pluginIdForSession(asPluginId(sessionId), { permission: "agent.command.run" });
		return getAppIconDataUrl(typeof appName === "string" ? appName : "");
	});
	// 外部应用：与 appIcon 同一档敏感度（能枚举本机装了什么并启动程序），但单独一个权限，
	// 免得「让插件跑命令」和「把目录交给编辑器」混成一个授权。
	ipcMain.handle(
		PLUGIN_EXECUTION_CHANNELS.SHELL_LIST_EXTERNAL_APPLICATIONS,
		(_event, sessionId: unknown, targetPath: unknown) => {
			capabilityAdapter.pluginIdForSession(asPluginId(sessionId), { permission: "shell.open-external-app" });
			return listExternalApplications(typeof targetPath === "string" ? targetPath : null);
		},
	);
	ipcMain.handle(
		PLUGIN_EXECUTION_CHANNELS.SHELL_OPEN_PATH_WITH_APP,
		(_event, sessionId: unknown, targetPath: unknown, appId: unknown, kind: unknown) => {
			capabilityAdapter.pluginIdForSession(asPluginId(sessionId), { permission: "shell.open-external-app" });
			const resolvedKind =
				kind === "editor" || kind === "file-manager" || kind === "terminal" || kind === "other" ? kind : "other";
			return openPathWithApplication(
				typeof targetPath === "string" ? targetPath : null,
				asRequiredString(appId, "application id"),
				resolvedKind,
			);
		},
	);
	ipcMain.handle(
		PLUGIN_EXECUTION_CHANNELS.SHELL_OPEN_PATH_WITH_DEFAULT_APP,
		(_event, sessionId: unknown, targetPath: unknown) => {
			capabilityAdapter.pluginIdForSession(asPluginId(sessionId), { permission: "shell.open-external-app" });
			return openPathWithDefaultApplication(asRequiredString(targetPath, "target path"));
		},
	);
	ipcMain.handle(
		PLUGIN_EXECUTION_CHANNELS.COMMAND_SPAWN,
		(_event, sessionId: unknown, file: unknown, args: unknown, options: unknown) =>
			spawnPluginCommand(
				capabilityAdapter.pluginIdForSession(asPluginId(sessionId)),
				typeof file === "string" ? file : "",
				args,
				(options ?? undefined) as SpawnPluginCommandOptions | undefined,
			),
	);
	ipcMain.handle(PLUGIN_EXECUTION_CHANNELS.COMMAND_SPAWN_STOP, (_event, sessionId: unknown, spawnId: unknown) =>
		stopPluginCommandSpawn(capabilityAdapter.pluginIdForSession(asPluginId(sessionId)), asPluginId(spawnId)),
	);
	ipcMain.handle(PLUGIN_EXECUTION_CHANNELS.COMMAND_SPAWN_STATUS, (_event, sessionId: unknown, spawnId: unknown) =>
		getPluginCommandSpawnStatus(capabilityAdapter.pluginIdForSession(asPluginId(sessionId)), asPluginId(spawnId)),
	);
	ipcMain.handle(PLUGIN_EXECUTION_CHANNELS.CLI_PROVIDER_STATUS_GET, (_event, pluginId: unknown, providerId: unknown) =>
		pluginCliProviderService.getStatus(asPluginId(pluginId), asPluginId(providerId)),
	);
	ipcMain.handle(PLUGIN_EXECUTION_CHANNELS.CLI_PROVIDER_RETRY, (_event, pluginId: unknown, providerId: unknown) =>
		pluginCliProviderService.retry(asPluginId(pluginId), asPluginId(providerId)),
	);
	ipcMain.handle(PLUGIN_EXECUTION_CHANNELS.CLI_PROVIDER_INSTALL, (_event, pluginId: unknown, providerId: unknown) =>
		pluginCliProviderService.install(asPluginId(pluginId), asPluginId(providerId)),
	);
	ipcMain.handle(
		PLUGIN_EXECUTION_CHANNELS.CLI_PROVIDER_RUN,
		(_event, pluginId: unknown, providerId: unknown, args: unknown, options: unknown) =>
			pluginCliProviderService.run(
				asPluginId(pluginId),
				asPluginId(providerId),
				args,
				(options ?? undefined) as PluginCommandRunOptions | undefined,
			),
	);
	ipcMain.handle(
		PLUGIN_EXECUTION_CHANNELS.CLI_PROVIDER_SPAWN,
		(_event, pluginId: unknown, providerId: unknown, args: unknown, options: unknown) =>
			pluginCliProviderService.spawn(
				asPluginId(pluginId),
				asPluginId(providerId),
				args,
				(options ?? undefined) as SpawnPluginCommandOptions | undefined,
			),
	);
	ipcMain.handle(PLUGIN_EXECUTION_CHANNELS.CLI_PROVIDER_SPAWN_STOP, (_event, pluginId: unknown, spawnId: unknown) =>
		pluginCliProviderService.stopSpawn(asPluginId(pluginId), asPluginId(spawnId)),
	);
	ipcMain.handle(PLUGIN_EXECUTION_CHANNELS.CLI_PROVIDER_SPAWN_STATUS, (_event, pluginId: unknown, spawnId: unknown) =>
		pluginCliProviderService.getSpawnStatus(asPluginId(pluginId), asPluginId(spawnId)),
	);
	ipcMain.handle(PLUGIN_EXECUTION_CHANNELS.SERVICE_STATUS_GET, (_event, sessionId: unknown, serviceId: unknown) =>
		pluginServiceProviderService.getStatus(
			capabilityAdapter.pluginIdForSession(asPluginId(sessionId)),
			asPluginId(serviceId),
		),
	);
	ipcMain.handle(PLUGIN_EXECUTION_CHANNELS.SERVICE_PLATFORM_GET, (_event, sessionId: unknown) => {
		capabilityAdapter.pluginIdForSession(asPluginId(sessionId));
		return pluginServiceProviderService.getPlatform();
	});
	ipcMain.handle(
		PLUGIN_EXECUTION_CHANNELS.SERVICE_INSTALL,
		(_event, sessionId: unknown, serviceId: unknown, artifacts: unknown) =>
			pluginServiceProviderService.install(
				capabilityAdapter.pluginIdForSession(asPluginId(sessionId)),
				asPluginId(serviceId),
				artifacts as PluginServiceArtifactPayload[],
			),
	);
	ipcMain.handle(PLUGIN_EXECUTION_CHANNELS.SERVICE_START, (_event, sessionId: unknown, serviceId: unknown) =>
		pluginServiceProviderService.start(
			capabilityAdapter.pluginIdForSession(asPluginId(sessionId)),
			asPluginId(serviceId),
		),
	);
	ipcMain.handle(PLUGIN_EXECUTION_CHANNELS.SERVICE_STOP, (_event, sessionId: unknown, serviceId: unknown) =>
		pluginServiceProviderService.stop(
			capabilityAdapter.pluginIdForSession(asPluginId(sessionId)),
			asPluginId(serviceId),
		),
	);
	ipcMain.handle(PLUGIN_EXECUTION_CHANNELS.SERVICE_RESTART, (_event, sessionId: unknown, serviceId: unknown) =>
		pluginServiceProviderService.restart(
			capabilityAdapter.pluginIdForSession(asPluginId(sessionId)),
			asPluginId(serviceId),
		),
	);
	ipcMain.handle(
		PLUGIN_EXECUTION_CHANNELS.SERVICE_CONNECTION,
		(_event, sessionId: unknown, serviceId: unknown, credentialId: unknown) =>
			pluginServiceProviderService.connection(
				capabilityAdapter.pluginIdForSession(asPluginId(sessionId)),
				asPluginId(serviceId),
				credentialId === undefined ? undefined : asPluginId(credentialId),
			),
	);
	ipcMain.handle(
		PLUGIN_EXECUTION_CHANNELS.SERVICE_REQUEST,
		(_event, sessionId: unknown, serviceId: unknown, request: unknown) =>
			pluginServiceProviderService.request(
				capabilityAdapter.pluginIdForSession(asPluginId(sessionId)),
				asPluginId(serviceId),
				request as PluginServiceRequest,
			),
	);
	ipcMain.handle(
		PLUGIN_EXECUTION_CHANNELS.SERVICE_READY_REPORT,
		(_event, sessionId: unknown, serviceId: unknown, ready: unknown) => {
			if (typeof ready !== "boolean") throw new Error("Invalid service readiness value");
			return pluginServiceProviderService.reportReady(
				capabilityAdapter.pluginIdForSession(asPluginId(sessionId)),
				asPluginId(serviceId),
				ready,
			);
		},
	);
	ipcMain.handle(PLUGIN_EXECUTION_CHANNELS.OFFSCREEN_CAPTURE, (_event, pluginId: unknown, options: unknown) =>
		capturePluginOffscreen(asPluginId(pluginId), (options ?? undefined) as PluginOffscreenCaptureOptions | undefined),
	);
	ipcMain.handle(PLUGIN_EXECUTION_CHANNELS.OFFSCREEN_RELEASE, (_event, pluginId: unknown, sessionKey: unknown) =>
		releasePluginOffscreenSession(asPluginId(pluginId), typeof sessionKey === "string" ? sessionKey : ""),
	);
	ipcMain.handle(PLUGIN_EXECUTION_CHANNELS.NETWORK_REQUEST, (_event, sessionId: unknown, request: unknown) =>
		capabilityAdapter.requestNetwork(asPluginId(sessionId), request),
	);
	ipcMain.handle(PLUGIN_EXECUTION_CHANNELS.GATEWAY_REQUEST, (_event, sessionId: unknown, request: unknown) =>
		capabilityAdapter.requestGateway(asPluginId(sessionId), request),
	);
	ipcMain.handle(PLUGIN_EXECUTION_CHANNELS.STORAGE_LIST, (_event, sessionId: unknown, prefix: unknown) =>
		capabilityAdapter.listStorage(
			asPluginId(sessionId),
			prefix === undefined ? undefined : asRequiredString(prefix, "plugin storage prefix"),
		),
	);
	ipcMain.handle(
		PLUGIN_EXECUTION_CHANNELS.SERVICE_DATA_READ,
		(_event, sessionId: unknown, serviceId: unknown, path: unknown, encoding: unknown) =>
			pluginServiceProviderService.readDataFile(
				capabilityAdapter.pluginIdForSession(asPluginId(sessionId)),
				asPluginId(serviceId),
				typeof path === "string" ? path : "",
				encoding === "base64" ? "base64" : "utf8",
			),
	);
	ipcMain.handle(
		PLUGIN_EXECUTION_CHANNELS.SERVICE_DATA_WRITE,
		(_event, sessionId: unknown, serviceId: unknown, path: unknown, data: unknown, encoding: unknown) =>
			pluginServiceProviderService.writeDataFile(
				capabilityAdapter.pluginIdForSession(asPluginId(sessionId)),
				asPluginId(serviceId),
				typeof path === "string" ? path : "",
				typeof data === "string" ? data : "",
				encoding === "base64" ? "base64" : "utf8",
			),
	);
	ipcMain.handle(
		PLUGIN_EXECUTION_CHANNELS.STORAGE_READ_FILE,
		(_event, sessionId: unknown, path: unknown, encoding: unknown) => {
			if (typeof path !== "string" || (encoding !== "utf8" && encoding !== "base64"))
				throw new Error("Invalid plugin storage file request");
			return capabilityAdapter.readStorageFile(asPluginId(sessionId), path, encoding);
		},
	);
	ipcMain.handle(
		PLUGIN_EXECUTION_CHANNELS.STORAGE_READ_SNAPSHOT,
		(_event, sessionId: unknown, paths: unknown, encoding: unknown) => {
			if (!Array.isArray(paths) || paths.some((path) => typeof path !== "string")) {
				throw new Error("Invalid plugin storage snapshot paths");
			}
			if (encoding !== "utf8" && encoding !== "base64") {
				throw new Error("Invalid plugin storage snapshot encoding");
			}
			return capabilityAdapter.readStorageSnapshot(asPluginId(sessionId), paths as string[], encoding);
		},
	);
	ipcMain.handle(
		PLUGIN_EXECUTION_CHANNELS.STORAGE_COMMIT,
		(_event, sessionId: unknown, changes: unknown, expectedRevision: unknown) => {
			if (
				(expectedRevision !== undefined && typeof expectedRevision !== "string") ||
				!Array.isArray(changes) ||
				changes.some((entry) => {
					if (
						typeof entry !== "object" ||
						entry === null ||
						typeof (entry as { path?: unknown }).path !== "string"
					)
						return true;
					const candidate = entry as { type?: unknown; data?: unknown; encoding?: unknown };
					if (candidate.type === "remove") return false;
					return (
						candidate.type !== "write" ||
						typeof candidate.data !== "string" ||
						(candidate.encoding !== "utf8" && candidate.encoding !== "base64")
					);
				})
			) {
				throw new Error("Invalid plugin storage commit changes");
			}
			return capabilityAdapter.commitStorage(
				asPluginId(sessionId),
				changes as (
					| { type: "write"; path: string; data: string; encoding: "utf8" | "base64" }
					| { type: "remove"; path: string }
				)[],
				expectedRevision as string | undefined,
			);
		},
	);
	ipcMain.handle(PLUGIN_EXECUTION_CHANNELS.STORAGE_PUT_BLOB, (_event, sessionId: unknown, input: unknown) =>
		capabilityAdapter.putStorageBlob(asPluginId(sessionId), input),
	);
	ipcMain.handle(PLUGIN_EXECUTION_CHANNELS.STORAGE_PUT_BLOB_FROM_FILE, (_event, sessionId: unknown, input: unknown) =>
		capabilityAdapter.putStorageBlobFromFile(asPluginId(sessionId), input),
	);
	ipcMain.handle(PLUGIN_EXECUTION_CHANNELS.STORAGE_PUT_BLOB_FROM_PATH, (_event, sessionId: unknown, input: unknown) =>
		capabilityAdapter.putStorageBlobFromPath(asPluginId(sessionId), input),
	);
	ipcMain.handle(PLUGIN_EXECUTION_CHANNELS.STORAGE_READ_BLOB, (_event, sessionId: unknown, blobId: unknown) =>
		capabilityAdapter.readStorageBlob(asPluginId(sessionId), asPluginId(blobId)),
	);
	ipcMain.handle(PLUGIN_EXECUTION_CHANNELS.STORAGE_GET_BLOB_REF, (_event, sessionId: unknown, blobId: unknown) =>
		capabilityAdapter.getStorageBlobRef(asPluginId(sessionId), asPluginId(blobId)),
	);
	ipcMain.handle(PLUGIN_EXECUTION_CHANNELS.STORAGE_DELETE_BLOB, (_event, sessionId: unknown, blobId: unknown) =>
		capabilityAdapter.deleteStorageBlob(asPluginId(sessionId), asPluginId(blobId)),
	);

	ipcMain.handle(PLUGIN_EXECUTION_CHANNELS.SECRETS_GET, (_event, sessionId: unknown, key: unknown) =>
		getPluginSecret(secretsPluginId(sessionId, "secrets.read"), asSecretKey(key)),
	);
	ipcMain.handle(PLUGIN_EXECUTION_CHANNELS.SECRETS_HAS, (_event, sessionId: unknown, key: unknown) =>
		hasPluginSecret(secretsPluginId(sessionId, "secrets.read"), asSecretKey(key)),
	);
	ipcMain.handle(PLUGIN_EXECUTION_CHANNELS.SECRETS_KEYS, (_event, sessionId: unknown) =>
		listPluginSecretKeys(secretsPluginId(sessionId, "secrets.read")),
	);
	ipcMain.handle(PLUGIN_EXECUTION_CHANNELS.SECRETS_SET, (_event, sessionId: unknown, key: unknown, value: unknown) => {
		if (typeof value !== "string") throw new Error("Plugin secret value must be a string");
		const pluginId = secretsPluginId(sessionId, "secrets.write");
		const name = asSecretKey(key);
		setPluginSecret(pluginId, name, value);
		broadcastSecretsChanged(pluginId, [name]);
	});
	ipcMain.handle(PLUGIN_EXECUTION_CHANNELS.SECRETS_DELETE, (_event, sessionId: unknown, key: unknown) => {
		const pluginId = secretsPluginId(sessionId, "secrets.write");
		const name = asSecretKey(key);
		deletePluginSecret(pluginId, name);
		broadcastSecretsChanged(pluginId, [name]);
	});

	return () => {
		for (const channel of handlerChannels) ipcMain.removeHandler(channel);
		stopAllPluginSpawns();
		pluginCliProviderService.stopAll();
		pluginServiceProviderService.stopAll();
		destroyAllOffscreenSessions();
	};
}
