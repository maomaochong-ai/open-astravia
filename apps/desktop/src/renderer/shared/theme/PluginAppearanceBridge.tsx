import type { InstalledPlugin, InstalledPluginTheme } from "@preload/api";
import { resolvePluginText } from "@astravia-org/plugin-sdk";
import type { PluginThemeBubble } from "@astravia-org/plugin-sdk/manifest";
import { useAtomValue, useSetAtom } from "jotai";
import { useEffect } from "react";
import { appIconIdAtom, languageAtom, pluginDecorAtom, themeNameAtom } from "../store/atoms";
import { applyStoredTheme, THEME_STORAGE_KEY } from "./apply";
import { type PluginDecor, pluginDecorId } from "./plugin-decor";
import { DEFAULT_THEME_ID, resolveThemeId } from "./themes";
import { type PluginTheme, pluginThemeId, setPluginThemes, syncPluginThemeCache } from "./themes/plugin-themes";
import type { ThemePairing } from "./tokens";
import type { UserBubbleColorChoice, UserBubbleColorPair, UserBubbleCustomColor } from "./user-bubble-appearance";

interface PluginAppearance extends PluginDecor {
	themes: PluginTheme[];
}

/** 清单里写的是插件内的 id，选择里存的是带插件前缀的 id。 */
function qualifyPairing(
	pluginId: string,
	{ newSession, chat, ornament, bubble, appIcon }: NonNullable<InstalledPluginTheme["pairing"]>,
): ThemePairing {
	return {
		...(newSession && { newSession: pluginDecorId(pluginId, newSession) }),
		...(chat && { chat: pluginDecorId(pluginId, chat) }),
		...(ornament && { ornament: pluginDecorId(pluginId, ornament) }),
		...(bubble && { bubble: toBubbleColor(bubble) }),
		...(appIcon && { appIcon: pluginDecorId(pluginId, appIcon) }),
	};
}

function toBubbleColor(bubble: PluginThemeBubble): UserBubbleColorChoice {
	if (typeof bubble === "string") return bubble;
	const background = bubble.background.toLowerCase() as UserBubbleCustomColor;
	return bubble.foreground ? (`${background}/${bubble.foreground.toLowerCase()}` as UserBubbleColorPair) : background;
}

function collectPluginAppearance(plugins: readonly InstalledPlugin[], locale: string): PluginAppearance {
	const packs = plugins
		.filter((plugin) => plugin.enabled)
		.map((plugin) => {
			const text = (raw: string) => resolvePluginText(raw, plugin.locales, locale, plugin.defaultLocale);
			const localized = <Item extends { label: string }>(item: Item) => ({
				...item,
				label: text(item.label),
				pluginName: text(plugin.name),
			});
			return {
				themes: (plugin.themes ?? []).map((theme) => ({
					...localized(theme),
					id: pluginThemeId(plugin.id, theme.id),
					pairing: theme.pairing && qualifyPairing(plugin.id, theme.pairing),
				})),
				backgrounds: (plugin.backgrounds ?? []).map((background) => ({
					...localized(background),
					id: pluginDecorId(plugin.id, background.id),
				})),
				ornaments: (plugin.ornaments ?? []).map((ornament) => ({
					...localized(ornament),
					id: pluginDecorId(plugin.id, ornament.id),
				})),
				appIcons: (plugin.appIcons ?? []).map(({ path: _path, ...appIcon }) => ({
					...localized(appIcon),
					id: pluginDecorId(plugin.id, appIcon.id),
				})),
			};
		});
	return {
		themes: packs.flatMap((pack) => pack.themes),
		backgrounds: packs.flatMap((pack) => pack.backgrounds),
		ornaments: packs.flatMap((pack) => pack.ornaments),
		appIcons: packs.flatMap((pack) => pack.appIcons),
	};
}

/**
 * 把已启用插件携带的主题、背景与装饰件交给外观设置和各个页面，并跟上插件的启用、停用、
 * 更新与卸载。
 *
 * 它们是清单里的静态数据，所以直接从插件列表取，不经过插件激活：插件代码加载失败时
 * 它带的外观照样能用。
 */
export function PluginAppearanceBridge(): null {
	const locale = useAtomValue(languageAtom);
	const setThemeName = useSetAtom(themeNameAtom);
	const setDecor = useSetAtom(pluginDecorAtom);
	// 换主题时要读「当前用的是哪枚图标」，而图标的界面不一定挂着，这里保持它已就绪。
	useAtomValue(appIconIdAtom);

	useEffect(() => {
		let latestRequest = 0;
		let disposed = false;
		let retryTimer: number | undefined;
		let retries = 0;
		const refresh = async (): Promise<void> => {
			if (retryTimer !== undefined) {
				window.clearTimeout(retryTimer);
				retryTimer = undefined;
			}
			const request = ++latestRequest;
			let plugins: InstalledPlugin[];
			try {
				plugins = await window.astravia.plugins.list();
				retries = 0;
			} catch (error) {
				console.error("[plugin-appearance] failed to list plugins", error);
				// 不能一直停在「还没加载」：选了插件背景或主题的页面会始终空着。启动早期主进程
				// 还没装好时短暂重试几次，之后保留空外观等待插件变更事件。
				if (disposed || request !== latestRequest) return;
				setDecor((current) => current ?? { backgrounds: [], ornaments: [], appIcons: [] });
				if (retries < 5) {
					retries += 1;
					if (retryTimer !== undefined) window.clearTimeout(retryTimer);
					retryTimer = window.setTimeout(() => void refresh(), 800 * retries);
				}
				return;
			}
			if (disposed || request !== latestRequest) return;
			const { themes, ...decor } = collectPluginAppearance(plugins, locale);
			setDecor(decor);
			setPluginThemes(themes);
			const selectedId = localStorage.getItem(THEME_STORAGE_KEY) ?? DEFAULT_THEME_ID;
			if (syncPluginThemeCache(selectedId)) applyStoredTheme();
			setThemeName(resolveThemeId(selectedId));
		};
		void refresh();
		const unsubscribe = window.astravia.plugins.onPluginsChanged((event) => {
			if (event?.reload !== false) void refresh();
		});
		return () => {
			disposed = true;
			if (retryTimer !== undefined) window.clearTimeout(retryTimer);
			unsubscribe();
		};
	}, [locale, setDecor, setThemeName]);

	return null;
}
