import type { IpcRenderer } from "electron";
import { PLUGIN_HOST_CHANNELS, PLUGIN_HOST_EVENTS } from "../../shared/plugin-host-ipc.js";
import type { DesktopApi } from "../api.js";
import { onIpcEvent } from "./helper.js";

export function createPluginHostApi(ipc: IpcRenderer): Pick<DesktopApi, "pluginHost"> {
	return {
		pluginHost: {
			pickDirectory: (sessionId, options) =>
				ipc.invoke(PLUGIN_HOST_CHANNELS.FILE_GRANT_PICK, sessionId, { ...options, kind: "directory" }),
			pickFile: (sessionId, options) =>
				ipc.invoke(PLUGIN_HOST_CHANNELS.FILE_GRANT_PICK, sessionId, { ...options, kind: "file" }),
			listFileGrants: (sessionId) => ipc.invoke(PLUGIN_HOST_CHANNELS.FILE_GRANT_LIST, sessionId),
			releaseFileGrant: (sessionId, grantId) =>
				ipc.invoke(PLUGIN_HOST_CHANNELS.FILE_GRANT_RELEASE, sessionId, grantId),
			onFileGrantsChanged: (handler) => onIpcEvent(ipc, PLUGIN_HOST_EVENTS.FILE_GRANTS_CHANGED, handler),
			showSystemNotification: (sessionId, request) =>
				ipc.invoke(PLUGIN_HOST_CHANNELS.SYSTEM_NOTIFICATION, sessionId, request),
			registerSchedule: (sessionId, task) => ipc.invoke(PLUGIN_HOST_CHANNELS.SCHEDULE_REGISTER, sessionId, task),
			unregisterSchedule: (sessionId, taskId) =>
				ipc.invoke(PLUGIN_HOST_CHANNELS.SCHEDULE_UNREGISTER, sessionId, taskId),
			runScheduleNow: (sessionId, taskId) => ipc.invoke(PLUGIN_HOST_CHANNELS.SCHEDULE_RUN_NOW, sessionId, taskId),
			cancelSchedule: (sessionId, taskId) => ipc.invoke(PLUGIN_HOST_CHANNELS.SCHEDULE_CANCEL, sessionId, taskId),
			getScheduleStatus: (sessionId, taskId) => ipc.invoke(PLUGIN_HOST_CHANNELS.SCHEDULE_STATUS, sessionId, taskId),
			reportScheduleProgress: (sessionId, runId, progress) =>
				ipc.invoke(PLUGIN_HOST_CHANNELS.SCHEDULE_PROGRESS, sessionId, runId, progress),
			finishScheduleRun: (sessionId, runId, result) =>
				ipc.invoke(PLUGIN_HOST_CHANNELS.SCHEDULE_FINISH, sessionId, runId, result),
			onScheduleRun: (handler) => onIpcEvent(ipc, PLUGIN_HOST_EVENTS.SCHEDULE_RUN, handler),
			onScheduleAbort: (handler) => onIpcEvent(ipc, PLUGIN_HOST_EVENTS.SCHEDULE_ABORT, handler),
			onScheduleChanged: (handler) => onIpcEvent(ipc, PLUGIN_HOST_EVENTS.SCHEDULE_CHANGED, handler),
			getConnectionStatus: (sessionId, providerId) =>
				ipc.invoke(PLUGIN_HOST_CHANNELS.CONNECTION_STATUS, sessionId, providerId),
			setConnectionClient: (sessionId, providerId, client) =>
				ipc.invoke(PLUGIN_HOST_CHANNELS.CONNECTION_SET_CLIENT, sessionId, providerId, client),
			authorizeConnection: (sessionId, providerId, scopes) =>
				ipc.invoke(PLUGIN_HOST_CHANNELS.CONNECTION_AUTHORIZE, sessionId, providerId, scopes),
			getConnectionAccessToken: (sessionId, providerId, forceRefresh) =>
				ipc.invoke(PLUGIN_HOST_CHANNELS.CONNECTION_ACCESS_TOKEN, sessionId, providerId, forceRefresh),
			disconnectConnection: (sessionId, providerId) =>
				ipc.invoke(PLUGIN_HOST_CHANNELS.CONNECTION_DISCONNECT, sessionId, providerId),
			onConnectionChanged: (handler) => onIpcEvent(ipc, PLUGIN_HOST_EVENTS.CONNECTION_CHANGED, handler),
			onStorageChanged: (handler) => onIpcEvent(ipc, PLUGIN_HOST_EVENTS.STORAGE_CHANGED, handler),
			manage: {
				listFileGrants: (pluginId) => ipc.invoke(PLUGIN_HOST_CHANNELS.MANAGE_FILE_GRANT_LIST, pluginId),
				listConnections: (pluginId) => ipc.invoke(PLUGIN_HOST_CHANNELS.MANAGE_CONNECTION_LIST, pluginId),
				disconnect: (pluginId, providerId) =>
					ipc.invoke(PLUGIN_HOST_CHANNELS.MANAGE_CONNECTION_DISCONNECT, pluginId, providerId),
				listSchedules: (pluginId) => ipc.invoke(PLUGIN_HOST_CHANNELS.MANAGE_SCHEDULE_LIST, pluginId),
				setScheduleEnabled: (pluginId, taskId, enabled) =>
					ipc.invoke(PLUGIN_HOST_CHANNELS.MANAGE_SCHEDULE_SET_ENABLED, pluginId, taskId, enabled),
				revokeFileGrant: (pluginId, grantId) =>
					ipc.invoke(PLUGIN_HOST_CHANNELS.MANAGE_FILE_GRANT_REVOKE, pluginId, grantId),
			},
		},
	};
}
