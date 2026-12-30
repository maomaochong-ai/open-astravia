import { join } from "node:path";
import { getAstraviaHomePath } from "@astravia/action-rpc";
import type { PluginFsGrant, PluginFsPickDirectoryOptions, PluginFsPickFileOptions } from "@astravia-org/plugin-sdk";
import { BrowserWindow, dialog, type OpenDialogOptions } from "electron";
import { PLUGIN_HOST_EVENTS } from "../../shared/plugin-host-ipc.js";
import { getAppLanguage, mainT } from "../i18n/index.js";
import { expandHomePath } from "../utils/home-path.js";
import { getMainWindow } from "../window-manager.js";
import { listPlugins } from "./plugin-catalog.js";
import { pluginDisplayName } from "./plugin-display-name.js";
import { PluginFileGrants } from "./plugin-file-grants.js";
import { broadcastPluginHostEvent } from "./plugin-host-events.js";

let grants: PluginFileGrants | undefined;

export function getPluginFileGrants(): PluginFileGrants {
	grants ??= new PluginFileGrants(join(getAstraviaHomePath(), "plugin-file-grants.v1.json"), (pluginId) =>
		broadcastPluginHostEvent(PLUGIN_HOST_EVENTS.FILE_GRANTS_CHANGED, { pluginId }),
	);
	return grants;
}

export type PluginFilePickRequest =
	| ({ readonly kind: "directory" } & PluginFsPickDirectoryOptions)
	| ({ readonly kind: "file" } & PluginFsPickFileOptions);

/** 弹系统选择框；用户选中即授权给这个插件，取消返回 null。 */
export async function pickPluginFileGrant(
	pluginId: string,
	request: PluginFilePickRequest,
): Promise<PluginFsGrant | null> {
	const plugin = listPlugins().find((candidate) => candidate.id === pluginId);
	if (!plugin) throw new Error(`Plugin not found: ${pluginId}`);
	const access = request.access === "write" ? "write" : "read";
	// 说明由宿主写：用户要知道是谁在要、要多大的权限，不能由插件自己措辞。
	const message = mainT(`pluginFileGrant.${request.kind}.${access}`, {
		plugin: pluginDisplayName(plugin, getAppLanguage()),
	});
	const options: OpenDialogOptions = {
		title: message,
		message,
		properties: request.kind === "directory" ? ["openDirectory", "createDirectory"] : ["openFile"],
		...(request.defaultPath?.trim() ? { defaultPath: expandHomePath(request.defaultPath.trim()) } : {}),
		...(request.kind === "file" && request.filters ? { filters: request.filters.map(copyFilter) } : {}),
	};
	const parent = getMainWindow() ?? BrowserWindow.getFocusedWindow();
	const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
	const path = result.canceled ? undefined : result.filePaths[0];
	return path ? getPluginFileGrants().add(pluginId, { kind: request.kind, path, access }) : null;
}

function copyFilter(filter: { readonly name: string; readonly extensions: readonly string[] }): {
	name: string;
	extensions: string[];
} {
	return { name: filter.name, extensions: [...filter.extensions] };
}
