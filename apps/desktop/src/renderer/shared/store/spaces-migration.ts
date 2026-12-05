import {
	assignSpace,
	INITIAL_SPACES,
	MAIN_SPACE,
	pickSpaceIcon,
	readSpaces,
	SPACE_ICON_VALUES,
	type Space,
	type SpaceIcon,
	type SpaceIconValue,
	type SpaceState,
} from "./spaces";

/** 旧版（自研分组）配置的存储键；只用于一次性迁移。 */
const LEGACY_WORKSPACES_KEY = "astravia-desktop-workspaces";

interface LegacyWorkspaceState {
	groups?: { id: string; name: string; icon?: string }[];
	assignments?: Record<string, string>;
	activeId?: string;
}

/**
 * 把旧版「自研分组」配置翻成参照实现同构的 SpaceState。
 *
 * 旧模型：`groups` 含主分组、`assignments` 用带类型前缀的键、`activeId`。
 * 新模型：`spaces` 不含主分组、项目与会话分两张表、`selected`。
 *
 * 迁移只发生在读到旧键且新键为空时；成功后删除旧键，之后不再执行。
 */
export function migrateLegacyWorkspaces(legacyRaw: string | null, current: SpaceState): SpaceState | null {
	if (current.spaces.length > 0 || current.selected !== MAIN_SPACE) return null;
	if (!legacyRaw) return null;
	let legacy: LegacyWorkspaceState;
	try {
		legacy = JSON.parse(legacyRaw) as LegacyWorkspaceState;
	} catch {
		return null;
	}
	const groups = Array.isArray(legacy.groups) ? legacy.groups : [];
	const spaces: Space[] = [];
	const idMap = new Map<string, string>();
	for (const group of groups) {
		if (!group || typeof group.id !== "string" || typeof group.name !== "string") continue;
		// 旧模型用 `primary` 之外的自生成 id；主分组在群里但迁移后不落进 spaces。
		if (group.icon === "home" || group.id === "primary") continue;
		// `home` 是主空间专用，不在可选列表里：旧配置里带它的自定义分组按未占用图标处理。
		const legacyIcon = group.icon as SpaceIconValue | undefined;
		const icon: SpaceIcon =
			legacyIcon && (SPACE_ICON_VALUES as readonly string[]).includes(legacyIcon)
				? { kind: "solar", value: legacyIcon as SpaceIconValue }
				: { kind: "solar", value: pickSpaceIcon(spaces.map((space) => space.icon)) };
		spaces.push({ id: group.id, name: group.name, icon });
		idMap.set(group.id, group.id);
	}
	if (spaces.length === 0) return null;
	let state: SpaceState = {
		...INITIAL_SPACES,
		spaces,
		selected: idMap.get(legacy.activeId ?? "") ?? MAIN_SPACE,
	};
	for (const [key, owner] of Object.entries(legacy.assignments ?? {})) {
		if (!idMap.has(owner)) continue;
		const separator = key.indexOf(":");
		if (separator <= 0) continue;
		const kind = key.slice(0, separator);
		const value = key.slice(separator + 1);
		if (!value) continue;
		if (kind === "project") state = assignSpace(state, { kind: "project", key: value }, owner);
		else if (kind === "session" || kind === "teamSession") {
			state = assignSpace(state, { kind: "conversation", key: value }, owner);
		}
	}
	return state;
}

/** 读一次旧配置并迁移；没有可迁移内容时返回 null。 */
export function migrateLegacyWorkspacesFromStorage(): SpaceState | null {
	if (typeof localStorage === "undefined") return null;
	try {
		return migrateLegacyWorkspaces(localStorage.getItem(LEGACY_WORKSPACES_KEY), readSpaces(undefined));
	} catch {
		return null;
	}
}

export { LEGACY_WORKSPACES_KEY };
