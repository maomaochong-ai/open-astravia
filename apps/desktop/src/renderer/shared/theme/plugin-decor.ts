import type { PluginBackgroundSurface } from "@astravia-org/plugin-sdk";
import type { InstalledPluginAppIcon, InstalledPluginBackground, InstalledPluginOrnament } from "@preload/api";
import type { PluginAppIconId } from "@/shared/app-icon";

/**
 * 插件随包携带的页面背景、装饰件与应用图标。
 *
 * 它们与内置的纹理、聊天背景、装饰件排在同一个选择器里，选中的 id 也存在同一个
 * localStorage 键下：内置 id 不含 `/`，插件的写成 `<pluginId>/<id>`。
 */
export type PluginDecorId = `${string}/${string}`;

export type PluginBackground = Omit<InstalledPluginBackground, "id"> & { id: PluginDecorId; pluginName: string };
export type PluginOrnament = Omit<InstalledPluginOrnament, "id"> & { id: PluginDecorId; pluginName: string };

export type PluginAppIcon = Omit<InstalledPluginAppIcon, "id" | "path"> & { id: PluginAppIconId; pluginName: string };

export interface PluginDecor {
	readonly backgrounds: readonly PluginBackground[];
	readonly ornaments: readonly PluginOrnament[];
	readonly appIcons: readonly PluginAppIcon[];
}

/** 选中项当前该怎么画。`pending`：选的是插件的，而插件列表还没到，先什么都不画。 */
export type DecorSelection<BuiltinId extends string, Item> =
	| { readonly kind: "builtin"; readonly id: BuiltinId }
	| { readonly kind: "plugin"; readonly id: PluginDecorId; readonly item: Item }
	| { readonly kind: "pending"; readonly id: PluginDecorId };

/** 某个页面可选的插件背景；插件列表还没加载时为 null。 */
export function pluginBackgroundsFor(
	decor: PluginDecor | null,
	surface: PluginBackgroundSurface,
): readonly PluginBackground[] | null {
	return decor?.backgrounds.filter((background) => background.surfaces.includes(surface)) ?? null;
}

export function pluginDecorId(pluginId: string, id: string): PluginDecorId {
	return `${pluginId}/${id}`;
}

export function isPluginDecorId(value: string | null | undefined): value is PluginDecorId {
	return value?.includes("/") ?? false;
}

/**
 * 把存储的选择解析成要画的东西。插件停用、卸载或新版本删掉了这一项时回落默认，
 * 但不改存储：重新启用后要能恢复用户原来的选择。
 *
 * @param items 可选的插件项；插件列表还没加载时为 null
 */
export function resolveDecorSelection<BuiltinId extends string, Item extends { id: PluginDecorId }>(
	selected: BuiltinId | PluginDecorId,
	items: readonly Item[] | null,
	fallback: BuiltinId,
): DecorSelection<BuiltinId, Item> {
	if (!isPluginDecorId(selected)) return { kind: "builtin", id: selected };
	if (!items) return { kind: "pending", id: selected };
	const item = items.find((candidate) => candidate.id === selected);
	return item ? { kind: "plugin", id: selected, item } : { kind: "builtin", id: fallback };
}
