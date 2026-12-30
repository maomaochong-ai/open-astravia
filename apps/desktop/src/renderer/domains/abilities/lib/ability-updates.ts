import type { PluginPermission } from "@preload/api";
import { presetRequiresSecrets, presetUsesBrowserAuth } from "../../settings/mcp/builtin-mcp-presets";
import type { AbilityItem } from "../types";
import { changeSet } from "./plugin-setup-draft";

/** 可以更新的扩展。套装没有自己的产物，它的更新就是成员的更新，不重复计。 */
export function listAbilityUpdates(items: readonly AbilityItem[]): AbilityItem[] {
	return items.filter((item) => item.type !== "bundle" && item.installed && !item.readonly && item.needsUpdate);
}

/** 更新前就能看出来、需要用户留意的事。 */
export interface AbilityUpdateNotice {
	readonly addedPermissions: readonly PluginPermission[];
	readonly addedCommands: readonly string[];
	/** 更新要重新填写密钥或登录，不能在批量里代劳。 */
	readonly needsSetup: boolean;
}

export function describeAbilityUpdate(item: AbilityItem): AbilityUpdateNotice {
	if (item.type === "plugin") {
		// 已装插件的声明来自本机清单，市场条目里是新版本的声明。
		const next = item.market?.config;
		return {
			addedPermissions: next?.permissions
				? changeSet(item.permissions, next.permissions as PluginPermission[]).added
				: [],
			addedCommands: next?.commands ? changeSet(item.commands, next.commands).added : [],
			needsSetup: false,
		};
	}
	const preset = item.type === "mcp" ? item.preset : undefined;
	return {
		addedPermissions: [],
		addedCommands: [],
		needsSetup: preset !== undefined && (presetRequiresSecrets(preset) || presetUsesBrowserAuth(preset)),
	};
}
