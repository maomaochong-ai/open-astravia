import type { PluginConnectionClient, PluginScheduleProgress } from "@astravia-org/plugin-sdk";
import { ipcMain } from "electron";
import {
	PLUGIN_HOST_CHANNELS,
	PLUGIN_HOST_EVENTS,
	type PluginSystemNotificationRequest,
} from "../../shared/plugin-host-ipc.js";
import { type PluginScheduleInput, parsePluginSchedule } from "../../shared/plugin-schedule.js";
import { getDesktopCapabilityHost } from "../capabilities/capability-host.js";
import { notify } from "../notifications/notification-service.js";
import { getPluginConnectionService, listPluginConnections } from "../plugins/plugin-connections-production.js";
import {
	getPluginFileGrants,
	type PluginFilePickRequest,
	pickPluginFileGrant,
} from "../plugins/plugin-file-grants-production.js";
import { getPluginScheduleService } from "../plugins/plugin-schedule-production.js";
import type { PluginScheduleRunResult } from "../plugins/plugin-schedule-service.js";
import { asPluginId, asRequiredString } from "./plugin-input-parsers.js";

const SCHEDULE_PERMISSION = "schedule.register";
const CONNECTION_PERMISSION = "connections.manage";

const asProviderId = (value: unknown): string => asRequiredString(value, "OAuth provider id");

function asSystemNotification(value: unknown): PluginSystemNotificationRequest {
	const raw = (value ?? {}) as Record<string, unknown>;
	const view = raw.openView as { viewId?: unknown; params?: unknown } | undefined;
	return {
		title: asRequiredString(raw.title, "notification title").slice(0, 120),
		message: asRequiredString(raw.message, "notification message").slice(0, 500),
		...(typeof view?.viewId === "string"
			? { openView: { viewId: view.viewId, params: asStringRecord(view.params) } }
			: {}),
	};
}

function asStringRecord(value: unknown): Record<string, string> {
	return Object.fromEntries(
		Object.entries((value ?? {}) as Record<string, unknown>).filter(
			(entry): entry is [string, string] => typeof entry[1] === "string",
		),
	);
}

function asScheduleProgress(value: unknown): PluginScheduleProgress {
	const { fraction, message } = (value ?? {}) as { fraction?: unknown; message?: unknown };
	return {
		...(typeof fraction === "number" && Number.isFinite(fraction)
			? { fraction: Math.min(1, Math.max(0, fraction)) }
			: {}),
		...(typeof message === "string" ? { message: message.slice(0, 200) } : {}),
	};
}

function asScheduleResult(value: unknown): PluginScheduleRunResult {
	const { status, error } = (value ?? {}) as { status?: unknown; error?: unknown };
	if (status !== "success" && status !== "failed" && status !== "cancelled") {
		throw new Error("Invalid plugin schedule result");
	}
	return { status, ...(typeof error === "string" ? { error: error.slice(0, 2_000) } : {}) };
}

function asFilePickRequest(value: unknown): PluginFilePickRequest {
	const raw = (value ?? {}) as Record<string, unknown>;
	const base = {
		access: raw.access === "write" ? ("write" as const) : ("read" as const),
		...(typeof raw.defaultPath === "string" ? { defaultPath: raw.defaultPath } : {}),
	};
	if (raw.kind !== "file") return { kind: "directory", ...base };
	const filters = (Array.isArray(raw.filters) ? raw.filters : []).flatMap((entry) => {
		const { name, extensions } = (entry ?? {}) as { name?: unknown; extensions?: unknown };
		if (typeof name !== "string" || !Array.isArray(extensions)) return [];
		return [{ name, extensions: extensions.filter((item): item is string => typeof item === "string") }];
	});
	return { kind: "file", ...base, ...(filters.length > 0 ? { filters } : {}) };
}

export function registerPluginHostIpc(): () => void {
	const adapter = getDesktopCapabilityHost().adapters.plugin;
	const schedules = getPluginScheduleService();
	const connections = getPluginConnectionService();
	/** 插件身份只认 capability session，不接受调用方自报的 id。 */
	const pluginIdFor = (sessionId: unknown, permission: string): string =>
		adapter.pluginIdForSession(asPluginId(sessionId), { permission });

	ipcMain.handle(PLUGIN_HOST_CHANNELS.FILE_GRANT_PICK, (_event, sessionId: unknown, input: unknown) => {
		const request = asFilePickRequest(input);
		const pluginId = pluginIdFor(sessionId, "fs.read");
		if (request.access === "write") pluginIdFor(sessionId, "fs.write");
		return pickPluginFileGrant(pluginId, request);
	});
	ipcMain.handle(PLUGIN_HOST_CHANNELS.FILE_GRANT_LIST, (_event, sessionId: unknown) =>
		getPluginFileGrants().list(pluginIdFor(sessionId, "fs.read")),
	);
	ipcMain.handle(PLUGIN_HOST_CHANNELS.FILE_GRANT_RELEASE, (_event, sessionId: unknown, grantId: unknown) =>
		getPluginFileGrants().remove(pluginIdFor(sessionId, "fs.read"), asRequiredString(grantId, "grant id")),
	);
	ipcMain.handle(PLUGIN_HOST_CHANNELS.SYSTEM_NOTIFICATION, (_event, sessionId: unknown, input: unknown) => {
		const pluginId = pluginIdFor(sessionId, "notifications.system");
		return notify({ type: "plugin", pluginId, ...asSystemNotification(input) });
	});
	ipcMain.handle(PLUGIN_HOST_CHANNELS.SCHEDULE_REGISTER, (event, sessionId: unknown, input: unknown) => {
		const pluginId = pluginIdFor(sessionId, SCHEDULE_PERMISSION);
		const { sender } = event;
		const send = (channel: string, payload: unknown): void => {
			if (!sender.isDestroyed()) sender.send(channel, payload);
		};
		schedules.register(
			{
				pluginId,
				sessionId: asPluginId(sessionId),
				run: (payload) => send(PLUGIN_HOST_EVENTS.SCHEDULE_RUN, payload),
				abort: (payload) => send(PLUGIN_HOST_EVENTS.SCHEDULE_ABORT, payload),
			},
			parsePluginSchedule(input as PluginScheduleInput),
		);
	});
	ipcMain.handle(PLUGIN_HOST_CHANNELS.SCHEDULE_UNREGISTER, (_event, sessionId: unknown, taskId: unknown) =>
		schedules.unregister(asPluginId(sessionId), asRequiredString(taskId, "schedule id")),
	);
	ipcMain.handle(PLUGIN_HOST_CHANNELS.SCHEDULE_RUN_NOW, (_event, sessionId: unknown, taskId: unknown) =>
		schedules.runNow(pluginIdFor(sessionId, SCHEDULE_PERMISSION), asRequiredString(taskId, "schedule id")),
	);
	ipcMain.handle(PLUGIN_HOST_CHANNELS.SCHEDULE_CANCEL, (_event, sessionId: unknown, taskId: unknown) =>
		schedules.cancel(pluginIdFor(sessionId, SCHEDULE_PERMISSION), asRequiredString(taskId, "schedule id")),
	);
	ipcMain.handle(PLUGIN_HOST_CHANNELS.SCHEDULE_STATUS, (_event, sessionId: unknown, taskId: unknown) =>
		schedules.status(pluginIdFor(sessionId, SCHEDULE_PERMISSION), asRequiredString(taskId, "schedule id")),
	);
	ipcMain.handle(
		PLUGIN_HOST_CHANNELS.SCHEDULE_PROGRESS,
		(_event, sessionId: unknown, runId: unknown, progress: unknown) =>
			schedules.reportProgress(
				asPluginId(sessionId),
				asRequiredString(runId, "run id"),
				asScheduleProgress(progress),
			),
	);
	ipcMain.handle(PLUGIN_HOST_CHANNELS.SCHEDULE_FINISH, (_event, sessionId: unknown, runId: unknown, result: unknown) =>
		schedules.finish(asPluginId(sessionId), asRequiredString(runId, "run id"), asScheduleResult(result)),
	);
	ipcMain.handle(PLUGIN_HOST_CHANNELS.MANAGE_SCHEDULE_LIST, (_event, pluginId: unknown) =>
		schedules.list(asPluginId(pluginId)),
	);
	ipcMain.handle(
		PLUGIN_HOST_CHANNELS.MANAGE_SCHEDULE_SET_ENABLED,
		(_event, pluginId: unknown, taskId: unknown, enabled: unknown) =>
			schedules.setDisabled(asPluginId(pluginId), asRequiredString(taskId, "schedule id"), enabled !== true),
	);
	ipcMain.handle(PLUGIN_HOST_CHANNELS.CONNECTION_STATUS, (_event, sessionId: unknown, providerId: unknown) =>
		connections.status(pluginIdFor(sessionId, CONNECTION_PERMISSION), asProviderId(providerId)),
	);
	ipcMain.handle(
		PLUGIN_HOST_CHANNELS.CONNECTION_SET_CLIENT,
		(_event, sessionId: unknown, providerId: unknown, client: unknown) =>
			connections.setClient(
				pluginIdFor(sessionId, CONNECTION_PERMISSION),
				asProviderId(providerId),
				client === null ? null : (client as PluginConnectionClient),
			),
	);
	ipcMain.handle(
		PLUGIN_HOST_CHANNELS.CONNECTION_AUTHORIZE,
		(_event, sessionId: unknown, providerId: unknown, scopes: unknown) =>
			connections.authorize(
				pluginIdFor(sessionId, CONNECTION_PERMISSION),
				asProviderId(providerId),
				Array.isArray(scopes) ? scopes.filter((scope): scope is string => typeof scope === "string") : undefined,
			),
	);
	ipcMain.handle(
		PLUGIN_HOST_CHANNELS.CONNECTION_ACCESS_TOKEN,
		(_event, sessionId: unknown, providerId: unknown, forceRefresh: unknown) =>
			connections.getAccessToken(
				pluginIdFor(sessionId, CONNECTION_PERMISSION),
				asProviderId(providerId),
				forceRefresh === true,
			),
	);
	ipcMain.handle(PLUGIN_HOST_CHANNELS.CONNECTION_DISCONNECT, (_event, sessionId: unknown, providerId: unknown) =>
		connections.disconnect(pluginIdFor(sessionId, CONNECTION_PERMISSION), asProviderId(providerId)),
	);
	ipcMain.handle(PLUGIN_HOST_CHANNELS.MANAGE_CONNECTION_LIST, (_event, pluginId: unknown) =>
		listPluginConnections(asPluginId(pluginId)),
	);
	ipcMain.handle(PLUGIN_HOST_CHANNELS.MANAGE_CONNECTION_DISCONNECT, (_event, pluginId: unknown, providerId: unknown) =>
		connections.disconnect(asPluginId(pluginId), asProviderId(providerId)),
	);
	ipcMain.handle(PLUGIN_HOST_CHANNELS.MANAGE_FILE_GRANT_LIST, (_event, pluginId: unknown) =>
		getPluginFileGrants().list(asPluginId(pluginId)),
	);
	ipcMain.handle(PLUGIN_HOST_CHANNELS.MANAGE_FILE_GRANT_REVOKE, (_event, pluginId: unknown, grantId: unknown) =>
		getPluginFileGrants().remove(asPluginId(pluginId), asRequiredString(grantId, "grant id")),
	);

	return () => {
		for (const channel of Object.values(PLUGIN_HOST_CHANNELS)) ipcMain.removeHandler(channel);
		schedules.dispose();
	};
}
