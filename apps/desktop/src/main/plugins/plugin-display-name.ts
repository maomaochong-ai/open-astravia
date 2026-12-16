import { resolvePluginText } from "@astravia-org/plugin-sdk";
import type { InstalledPlugin } from "../../preload/api-types/plugins.js";

type PluginNameSource = Pick<InstalledPlugin, "id" | "name"> &
	Partial<Pick<InstalledPlugin, "locales" | "defaultLocale">>;

/**
 * 主进程弹窗里给用户看的插件名。
 *
 * manifest 的 name 常是 `%plugin.name%` 这样的语言包 key，按界面语言查表；查不到（比如安装前
 * 只读到 plugin.json、还没有语言包）就用插件 id，不把占位符原样露给用户。
 */
export function pluginDisplayName(plugin: PluginNameSource, language: string): string {
	const key = /^%([^%]+)%$/.exec(plugin.name)?.[1];
	if (key === undefined) return plugin.name;
	const resolved = resolvePluginText(plugin.name, plugin.locales ?? {}, language, plugin.defaultLocale ?? "zh");
	return resolved === key ? plugin.id : resolved;
}
