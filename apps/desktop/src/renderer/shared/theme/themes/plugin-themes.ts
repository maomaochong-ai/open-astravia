import type { InstalledPluginTheme } from "@preload/api";
import type { ThemeDef, ThemePairing } from "../tokens";
import { monoTheme } from "./mono";

/**
 * 当前选中的插件主题的副本。插件列表要等渲染进程起来后才从主进程拿到，而上色发生在
 * React 挂载之前；没有这份副本，每次启动都会先闪一下默认主题。桌面宠物、引导窗不加载
 * 插件，也靠它跟随主窗口。
 */
export const PLUGIN_THEME_CACHE_KEY = "astravia-color-theme-cache";

/** 已本地化的插件主题；`id` 为 `<pluginId>/<themeId>`。 */
export interface PluginTheme extends Pick<InstalledPluginTheme, "light" | "dark" | "label"> {
	id: string;
	pluginName: string;
	pairing?: ThemePairing;
}

let registered: readonly PluginTheme[] = [];
let definitions: readonly ThemeDef[] = [];
const listeners = new Set<() => void>();

/** 插件 id 与内置主题 id 都不含 `/`，所以带 `/` 的一定是插件主题。 */
export function isPluginThemeId(id: string): boolean {
	return id.includes("/");
}

export function pluginThemeId(pluginId: string, themeId: string): string {
	return `${pluginId}/${themeId}`;
}

function toThemeDef(theme: PluginTheme): ThemeDef {
	return {
		id: theme.id,
		label: theme.label,
		pluginName: theme.pluginName,
		pairing: theme.pairing,
		light: { ...monoTheme.light, ...theme.light },
		dark: { ...monoTheme.dark, ...theme.dark },
		...(theme.light && theme.dark ? {} : { onlyMode: theme.light ? "light" : "dark" }),
	};
}

function readCachedPluginTheme(id: string): ThemeDef | undefined {
	const raw = localStorage.getItem(PLUGIN_THEME_CACHE_KEY);
	if (!raw) return undefined;
	try {
		const cached = JSON.parse(raw) as PluginTheme;
		return cached.id === id ? toThemeDef(cached) : undefined;
	} catch {
		return undefined;
	}
}

export function listPluginThemes(): readonly ThemeDef[] {
	return definitions;
}

export function subscribePluginThemes(listener: () => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function findPluginTheme(id: string): ThemeDef | undefined {
	return definitions.find((theme) => theme.id === id) ?? readCachedPluginTheme(id);
}

/** 记下选中的插件主题；内置主题或还没注册的主题不改动缓存。返回缓存是否变化。 */
export function cachePluginTheme(selectedId: string): boolean {
	const selected = registered.find((theme) => theme.id === selectedId);
	if (!selected) return false;
	const next = JSON.stringify(selected);
	if (localStorage.getItem(PLUGIN_THEME_CACHE_KEY) === next) return false;
	localStorage.setItem(PLUGIN_THEME_CACHE_KEY, next);
	return true;
}

/**
 * 插件列表到齐后校准缓存：选中的插件主题已经不在（停用、卸载、新版本删掉了它）就清掉，
 * 让配色回落默认。返回 true 表示当前配色需要重新应用。
 */
export function syncPluginThemeCache(selectedId: string): boolean {
	if (!isPluginThemeId(selectedId)) return false;
	if (registered.some((theme) => theme.id === selectedId)) return cachePluginTheme(selectedId);
	if (localStorage.getItem(PLUGIN_THEME_CACHE_KEY) === null) return false;
	localStorage.removeItem(PLUGIN_THEME_CACHE_KEY);
	return true;
}

/** 用最新的插件列表整体替换已注册的主题。 */
export function setPluginThemes(themes: readonly PluginTheme[]): void {
	registered = themes;
	definitions = themes.map(toThemeDef);
	for (const listener of listeners) listener();
}
