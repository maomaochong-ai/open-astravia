import type { PluginPermission } from "@preload/api";
import type { PluginChangeSet } from "../types";

/** What the user is about to allow; the caller decides when it is applied. */
export interface PluginSetupDraft {
	enabled: boolean;
	grantedPermissions: PluginPermission[];
	grantedCommands: string[];
}

export function changeSet<T extends string>(previous: readonly T[], next: readonly T[]): PluginChangeSet<T> {
	const before = new Set(previous);
	const after = new Set(next);
	return {
		added: next.filter((value) => !before.has(value)),
		removed: previous.filter((value) => !after.has(value)),
		retained: next.filter((value) => before.has(value)),
	};
}

/** 首装默认全开；替换已装版本时只自动勾选新增项，保留用户已有的授权选择。 */
export function initialPluginSetupDraft(
	declared: { permissions: readonly PluginPermission[]; commands: readonly string[] },
	previous?: PluginSetupDraft & { addedPermissions: readonly PluginPermission[]; addedCommands: readonly string[] },
): PluginSetupDraft {
	if (!previous) {
		return { enabled: true, grantedPermissions: [...declared.permissions], grantedCommands: [...declared.commands] };
	}
	const permissions = new Set([...previous.grantedPermissions, ...previous.addedPermissions]);
	const commands = new Set([...previous.grantedCommands, ...previous.addedCommands]);
	return {
		enabled: previous.enabled,
		grantedPermissions: declared.permissions.filter((permission) => permissions.has(permission)),
		grantedCommands: declared.commands.filter((command) => commands.has(command)),
	};
}
