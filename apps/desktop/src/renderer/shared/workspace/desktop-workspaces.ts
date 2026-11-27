/**
 * 侧栏工作空间：分组与归属。
 *
 * 只做「谁属于哪个分组」，不碰项目与会话的身份——项目按注册路径、独立会话按会话路径、
 * 团队会话按 Team 会话 ID（见 ADR-0192）。因此这里全程只处理字符串键，不认识任何
 * 领域对象，也就不会因为某次重构把身份改掉。
 *
 * 三条不变量：
 * 1. 每个归属键**最多属于一个分组**；
 * 2. 主分组恒定存在且排在最前，不能删也不能改 id；
 * 3. 读到的配置缺失、版本不符或结构损坏时，一律回落到「只有主分组、无归属」，
 *    也就是所有内容回到主分组——既有用户升级后不需要迁移。
 */
import {
	isWorkspaceIconKey,
	PRIMARY_WORKSPACE_ICON,
	pickWorkspaceIcon,
	WORKSPACE_ICON_VALUES,
	type WorkspaceIconKey,
} from "./workspace-icons";

export const WORKSPACE_STORAGE_KEY = "astravia-desktop-workspaces";
export const WORKSPACE_STORAGE_VERSION = 1;
/** 主分组的固定 id：缺归属的内容全部落在这里。 */
export const PRIMARY_WORKSPACE_ID = "primary";

export type WorkspaceAssignmentKind = "project" | "session" | "teamSession";

/** 归属键带类型前缀，避免项目路径与会话路径恰好同串时互相覆盖。 */
export function assignmentKey(kind: WorkspaceAssignmentKind, id: string): string {
	return `${kind}:${id}`;
}

export interface WorkspaceGroup {
	readonly id: string;
	readonly name: string;
	/** 侧栏只画图标，名称靠 aria-label / title 传达（ADR-0193）。 */
	readonly icon: WorkspaceIconKey;
}

export interface WorkspaceState {
	readonly groups: readonly WorkspaceGroup[];
	/** 归属键 → 分组 id。未出现的键属于主分组。 */
	readonly assignments: Readonly<Record<string, string>>;
	/** 上次停留的分组；找不到对应分组时用主分组。 */
	readonly activeId: string;
}

export const DEFAULT_WORKSPACE_STATE: WorkspaceState = {
	groups: [{ id: PRIMARY_WORKSPACE_ID, name: "主空间", icon: PRIMARY_WORKSPACE_ICON }],
	assignments: {},
	activeId: PRIMARY_WORKSPACE_ID,
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function storage(): Storage | null {
	return typeof localStorage === "undefined" ? null : localStorage;
}

/**
 * 只保留 id/name 都是非空字符串且 id 唯一的分组。
 *
 * 图标是后加的字段：旧配置里没有，读到时按位置补一个固定图标，让升级后的侧栏立刻有图可画，
 * 而不是把所有分组都画成同一个默认图标。
 */
function parseGroups(value: unknown): WorkspaceGroup[] {
	if (!Array.isArray(value)) return [];
	const seen = new Set<string>();
	const groups: WorkspaceGroup[] = [];
	for (const entry of value) {
		if (!isRecord(entry)) continue;
		const { id, name, icon } = entry;
		if (typeof id !== "string" || id.length === 0) continue;
		if (typeof name !== "string" || name.length === 0) continue;
		if (seen.has(id)) continue;
		seen.add(id);
		// 按位置取一个不重复的图标：取「第一个空闲」会让旧配置里所有分组都画成 folder。
		const fallback = WORKSPACE_ICON_VALUES[groups.length % WORKSPACE_ICON_VALUES.length];
		groups.push({ id, name, icon: isWorkspaceIconKey(icon) ? icon : fallback });
	}
	return groups;
}

/** 归属表：只保留「目标分组存在」的条目，悬空归属按未归属处理。 */
function parseAssignments(value: unknown, groups: readonly WorkspaceGroup[]): Record<string, string> {
	if (!isRecord(value)) return {};
	const ids = new Set(groups.map((group) => group.id));
	const assignments: Record<string, string> = {};
	for (const [key, target] of Object.entries(value)) {
		if (typeof target !== "string" || !ids.has(target)) continue;
		assignments[key] = target;
	}
	return assignments;
}

export function normalizeWorkspaceState(value: unknown): WorkspaceState {
	if (!isRecord(value)) return DEFAULT_WORKSPACE_STATE;

	const rawGroups = Array.isArray(value.groups) ? value.groups : [];
	const primary = rawGroups.find((entry) => isRecord(entry) && entry.id === PRIMARY_WORKSPACE_ID);
	const primaryName =
		isRecord(primary) && typeof primary.name === "string" && primary.name.length > 0
			? primary.name
			: DEFAULT_WORKSPACE_STATE.groups[0].name;

	// 主分组恒定存在且排在最前：自定义分组里若混进同 id 的项，直接丢掉。
	const groups: WorkspaceGroup[] = [
		{ id: PRIMARY_WORKSPACE_ID, name: primaryName, icon: PRIMARY_WORKSPACE_ICON },
		...parseGroups(rawGroups).filter((group) => group.id !== PRIMARY_WORKSPACE_ID),
	];
	const assignments = parseAssignments(value.assignments, groups);
	const activeId =
		typeof value.activeId === "string" && groups.some((group) => group.id === value.activeId)
			? value.activeId
			: PRIMARY_WORKSPACE_ID;
	return { groups, assignments, activeId };
}

export function readWorkspaceState(): WorkspaceState {
	try {
		const raw = storage()?.getItem(WORKSPACE_STORAGE_KEY);
		if (!raw) return DEFAULT_WORKSPACE_STATE;
		const parsed: unknown = JSON.parse(raw);
		if (!isRecord(parsed) || parsed.version !== WORKSPACE_STORAGE_VERSION) return DEFAULT_WORKSPACE_STATE;
		return normalizeWorkspaceState(parsed);
	} catch {
		// 坏数据按默认处理：宁可全部回到主分组，也不让侧栏因为读配置而白屏。
		return DEFAULT_WORKSPACE_STATE;
	}
}

export function writeWorkspaceState(state: WorkspaceState): void {
	try {
		storage()?.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify({ ...state, version: WORKSPACE_STORAGE_VERSION }));
	} catch {
		// 存储不可用时当前窗口仍按新状态显示。
	}
}

/** 某个归属键所在的分组；未归属或悬空都属于主分组。 */
export function groupOf(state: WorkspaceState, key: string): string {
	const target = state.assignments[key];
	return target && state.groups.some((group) => group.id === target) ? target : PRIMARY_WORKSPACE_ID;
}

/** 把一批归属键放进某个分组；单一归属由这里保证——旧分组里的同名项会被覆盖。 */
export function assignTo(state: WorkspaceState, keys: readonly string[], groupId: string): WorkspaceState {
	if (!state.groups.some((group) => group.id === groupId)) return state;
	const assignments = { ...state.assignments };
	for (const key of keys) {
		if (groupId === PRIMARY_WORKSPACE_ID) delete assignments[key];
		else assignments[key] = groupId;
	}
	return { ...state, assignments };
}

/** 新建分组；返回新状态与分组 id，名称重复时自动加序号。 */
export function createGroup(
	state: WorkspaceState,
	name: string,
	id: string,
	icon?: WorkspaceIconKey,
): { id: string; state: WorkspaceState } {
	const trimmed = name.trim() || "新空间";
	const existing = new Set(state.groups.map((group) => group.name));
	let finalName = trimmed;
	let index = 2;
	while (existing.has(finalName)) {
		finalName = `${trimmed} ${index}`;
		index += 1;
	}
	// 默认给一个还没被占用的图标：一排分组都画成同样的图标就失去了「图标代替文字」的意义。
	const used = state.groups.map((group) => group.icon);
	const finalIcon = icon ?? pickWorkspaceIcon(used, state.groups.length - 1);
	return { id, state: { ...state, groups: [...state.groups, { id, name: finalName, icon: finalIcon }] } };
}

/**
 * 把一个分组拖到另一个分组的位置，其余按原相对顺序让位。
 *
 * 主分组恒定在第一格，不参与排序：它代表「没有归属的那些」，给它换个位置只会让人找不到默认视图。
 * 源或目标不存在、或任一方是主分组时不动配置。
 */
export function reorderGroup(state: WorkspaceState, sourceId: string, targetId: string): WorkspaceState {
	if (sourceId === targetId || sourceId === PRIMARY_WORKSPACE_ID || targetId === PRIMARY_WORKSPACE_ID) return state;
	const from = state.groups.findIndex((group) => group.id === sourceId);
	const to = state.groups.findIndex((group) => group.id === targetId);
	if (from < 0 || to < 0) return state;
	const groups = [...state.groups];
	const [moved] = groups.splice(from, 1);
	if (!moved) return state;
	groups.splice(to, 0, moved);
	return { ...state, groups };
}

/** 换分组图标；主分组图标固定，不参与改名与换图。 */
export function setGroupIcon(state: WorkspaceState, id: string, icon: WorkspaceIconKey): WorkspaceState {
	if (id === PRIMARY_WORKSPACE_ID) return state;
	return { ...state, groups: state.groups.map((group) => (group.id === id ? { ...group, icon } : group)) };
}

export function renameGroup(state: WorkspaceState, id: string, name: string): WorkspaceState {
	const trimmed = name.trim();
	if (id === PRIMARY_WORKSPACE_ID || trimmed.length === 0) return state;
	return { ...state, groups: state.groups.map((group) => (group.id === id ? { ...group, name: trimmed } : group)) };
}

/**
 * 删除分组：只清归属，项目与会话本身不动（交给既有服务处理）。
 * 主分组不可删；删掉的若是当前分组，选中回落到主分组。
 */
export function removeGroup(state: WorkspaceState, id: string): WorkspaceState {
	if (id === PRIMARY_WORKSPACE_ID) return state;
	const assignments: Record<string, string> = {};
	for (const [key, target] of Object.entries(state.assignments)) {
		if (target !== id) assignments[key] = target;
	}
	return {
		groups: state.groups.filter((group) => group.id !== id),
		assignments,
		activeId: state.activeId === id ? PRIMARY_WORKSPACE_ID : state.activeId,
	};
}

/** 键盘切换：按侧栏显示顺序在分组之间移动，到头回绕。 */
export function stepGroup(state: WorkspaceState, delta: 1 | -1): WorkspaceState {
	const index = state.groups.findIndex((group) => group.id === state.activeId);
	if (index < 0) return { ...state, activeId: PRIMARY_WORKSPACE_ID };
	const next = (index + delta + state.groups.length) % state.groups.length;
	return { ...state, activeId: state.groups[next].id };
}

export function selectGroup(state: WorkspaceState, id: string): WorkspaceState {
	return state.groups.some((group) => group.id === id) ? { ...state, activeId: id } : state;
}

/** 某个分组下的归属键集合；主分组需要调用方传入全部键，由它减去其它分组的归属。 */
export function keysInGroup(state: WorkspaceState, groupId: string, allKeys: readonly string[]): string[] {
	return allKeys.filter((key) => groupOf(state, key) === groupId);
}
