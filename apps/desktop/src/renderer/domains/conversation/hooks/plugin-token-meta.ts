import type { InstalledPlugin } from "@preload/api";

/** 与 SDK `resolvePluginText` 同一条约定：整串形如 `%catalogKey%` 才是语料键。 */
const CATALOG_KEY = /^%([^%]+)%$/;

/**
 * 消息气泡里 `@plugin:<slug>` 胶囊的显示名。
 *
 * 插件清单的 `name` 允许写成 `%catalogKey%`（见插件手册 i18n 一节），由宿主按插件
 * 自带语料解析；`InstalledPlugin.name` 保留的是清单原文。把它直接塞进胶囊，气泡里就会
 * 出现 `%name%` —— 而输入框里刚插入的那一枚显示的是解析后的标题，两处必须长一样。
 */
export function resolvePluginTokenLabel(
	plugin: Pick<InstalledPlugin, "id" | "name" | "locales" | "defaultLocale">,
	language: string,
): string {
	const raw = plugin.name || plugin.id;
	const match = CATALOG_KEY.exec(raw);
	if (!match) return raw;
	const key = match[1] as string;
	const locales = plugin.locales ?? {};
	// 与磁盘上的解析链一致：当前语言 → defaultLocale → 裸 key。裸 key 是缺译信号，
	// 不是给用户看的文案——胶囊宁可退回 slug。
	return locales[language]?.[key] ?? locales[plugin.defaultLocale || "zh"]?.[key] ?? plugin.id;
}
