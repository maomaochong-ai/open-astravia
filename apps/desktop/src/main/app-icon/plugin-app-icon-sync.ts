// 让「选了插件图标」跟上插件的启用、停用、更新与卸载。单独成文件，是因为插件目录很重，
// 而 app-icon-service 在创建窗口之前就要加载。

import { join } from "node:path";
import type { PluginAppIconId } from "../../shared/app-icon.js";
import { listPlugins, onPluginsChanged } from "../plugins/plugin-catalog.js";
import type { PluginAppIconSource } from "./plugin-app-icon-asset.js";

/** 图标在插件包里的位置；插件没启用或没有这枚图标时返回 undefined。 */
export function findPluginAppIcon(id: PluginAppIconId): PluginAppIconSource | undefined {
	const [pluginId, iconId] = id.split("/");
	const plugin = listPlugins().find((candidate) => candidate.id === pluginId && candidate.enabled);
	const icon = plugin?.appIcons?.find((candidate) => candidate.id === iconId);
	return plugin && icon ? { path: join(plugin.rootPath, icon.path), version: plugin.version } : undefined;
}

export function followPluginAppIcon(refresh: () => void): () => void {
	refresh();
	return onPluginsChanged(refresh);
}
