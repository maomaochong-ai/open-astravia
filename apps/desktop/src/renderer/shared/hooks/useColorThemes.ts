import { useMemo, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { THEMES, themeLabel } from "../theme/themes";
import { listPluginThemes, subscribePluginThemes } from "../theme/themes/plugin-themes";
import type { ThemeDef } from "../theme/tokens";

/** 可选的配色主题：内置主题在前，已启用插件携带的主题在后；`label` 已按当前语言解析。 */
export function useColorThemes(): ThemeDef[] {
	const { t } = useTranslation(["common", "settings"]);
	const pluginThemes = useSyncExternalStore(subscribePluginThemes, listPluginThemes);
	return useMemo(
		() => [...THEMES, ...pluginThemes].map((theme) => ({ ...theme, label: themeLabel(theme, t) })),
		[pluginThemes, t],
	);
}
