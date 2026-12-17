import { ipcMain } from "electron";
import {
	PLUGIN_REMOTE_VIEW_CHANNELS,
	type PluginRemoteCallResult,
	type PluginRemoteViewSlot,
} from "../../shared/plugin-remote-views-ipc.js";
import type { RemotePluginCallBridge } from "../remote-control/remote-plugin-call.js";
import type { RemotePluginViewsHost } from "../remote-control/remote-plugin-views.js";

export interface RemotePluginViewsIpcDependencies {
	readonly views: Pick<RemotePluginViewsHost, "setSlots">;
	readonly calls: Pick<RemotePluginCallBridge, "respond" | "dispose">;
}

function asSlots(value: unknown): PluginRemoteViewSlot[] {
	if (!Array.isArray(value)) return [];
	return value.flatMap((item): PluginRemoteViewSlot[] => {
		const { toolName, pluginId } = (typeof item === "object" && item !== null ? item : {}) as Record<string, unknown>;
		return typeof toolName === "string" && toolName && typeof pluginId === "string" && pluginId
			? [{ toolName, pluginId }]
			: [];
	});
}

function asCallResult(value: unknown): PluginRemoteCallResult {
	const record = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
	if (record.ok === true) return { ok: true, value: record.value };
	return {
		ok: false,
		code: record.code === "inactive" ? "inactive" : "failed",
		message: typeof record.message === "string" ? record.message : "The plugin call failed",
	};
}

/** The renderer's side of phones rendering plugin tool-call views. */
export function registerRemotePluginViewsIpc({ views, calls }: RemotePluginViewsIpcDependencies): () => void {
	ipcMain.handle(PLUGIN_REMOTE_VIEW_CHANNELS.SET_SLOTS, (_event, slots: unknown) => {
		views.setSlots(asSlots(slots));
	});
	ipcMain.handle(PLUGIN_REMOTE_VIEW_CHANNELS.CALL_RESPONSE, (_event, requestId: unknown, result: unknown) => {
		if (typeof requestId === "string") calls.respond(requestId, asCallResult(result));
	});
	return () => {
		ipcMain.removeHandler(PLUGIN_REMOTE_VIEW_CHANNELS.SET_SLOTS);
		ipcMain.removeHandler(PLUGIN_REMOTE_VIEW_CHANNELS.CALL_RESPONSE);
		calls.dispose();
	};
}
