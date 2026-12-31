import { type PluginLocaleCatalog, type PluginTranslate, useTranslation } from "@astravia-org/plugin-sdk";
import { resolveCatalogKey } from "@astravia-org/plugin-sdk";
import { useCallback } from "react";
import en from "../locales/en.json";
import zh from "../locales/zh.json";

const FARSIGHT_LOCALES: Record<string, PluginLocaleCatalog> = {
	zh: zh as PluginLocaleCatalog,
	en: en as PluginLocaleCatalog,
};

/**
 * 非 React 代码（执行编排、受管服务）的缺省翻译器。
 * 运行时由 `activate()` 注入 `ctx.i18n.t` 以跟随宿主语言切换；
 * 这里仅作为测试或独立调用时的回退，仍然读取同一份 locales 真源。
 */
export function translateFarsight(
	key: string,
	locale?: string,
	params?: Record<string, string | number>,
): string {
	return resolveCatalogKey(key, FARSIGHT_LOCALES, locale || "zh", "zh", params);
}

export function createFarsightTranslate(
	locale: () => string,
	override?: PluginTranslate,
): PluginTranslate {
	return (key, params) => override?.(key, params) ?? translateFarsight(key, locale(), params);
}

/**
 * 组件翻译：宿主 i18n 上下文在热重载瞬间可能还没注入本插件的 catalog，
 * 这时 t(key) 会原样返回 key；自动回退到随包 locale，避免界面闪烁显示原始变量名。
 */
export function useFarsightTranslation(): { locale: string; t: PluginTranslate } {
	const { locale, t } = useTranslation();
	const translate = useCallback<PluginTranslate>(
		(key, params) => {
			const value = t(key, params);
			return value === key ? translateFarsight(key, locale, params) : value;
		},
		[t, locale],
	);
	return { locale, t: translate };
}
