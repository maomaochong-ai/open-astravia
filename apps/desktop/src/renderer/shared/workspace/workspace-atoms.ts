import { atom } from "jotai";
import {
	assignSpace,
	MAIN_SPACE,
	MAIN_SPACE_ICON,
	SPACE_ICON_VALUES,
	type SpaceIconValue,
	type SpaceItem,
	type SpaceState,
	spaceExists,
	spaceOf,
	spacesAtom,
} from "../store/spaces";

/**
 * 侧栏看到的工作空间视图。
 *
 * 存储模型就是参照实现那份 `SpaceState`（见 `@shared/store/spaces`）；这里只做一层派生，
 * 把「主空间不在数组里」这件事摊平成调用方习惯的 `groups` 列表，并把项目 / 会话两张归属表
 * 合回一张带类型前缀的键表。这样各处的筛选逻辑只需要认识一种形状。
 */
export const PRIMARY_WORKSPACE_ID = MAIN_SPACE;

export type WorkspaceAssignmentKind = "project" | "session" | "teamSession";
export type WorkspaceIconKey = SpaceIconValue;

export interface WorkspaceGroupView {
	readonly id: string;
	readonly name: string;
	readonly icon: WorkspaceIconKey;
}

export interface WorkspaceView {
	readonly groups: WorkspaceGroupView[];
	readonly activeId: string;
	readonly assignments: Readonly<Record<string, string>>;
}

function iconValueOf(icon: SpaceState["spaces"][number]["icon"]): WorkspaceIconKey {
	if (icon.kind === "solar") return icon.value;
	// emoji 图标不在 `WorkspaceIconKey` 里；视图层只画 solar，emoji 交给切换器自己的 SpaceGlyph。
	return (SPACE_ICON_VALUES[0] as WorkspaceIconKey) ?? "folder";
}

/** 把存储状态摊平成视图。主空间排第一，名称由界面按语言给。 */
export function toWorkspaceView(state: SpaceState, mainName: string): WorkspaceView {
	const assignments: Record<string, string> = {};
	for (const [cwd, owner] of Object.entries(state.projects)) assignments[`project:${cwd}`] = owner;
	for (const [key, owner] of Object.entries(state.conversations)) assignments[`session:${key}`] = owner;
	return {
		groups: [
			{ id: MAIN_SPACE, name: mainName, icon: iconValueOf(MAIN_SPACE_ICON) },
			...state.spaces.map((space) => ({ id: space.id, name: space.name, icon: iconValueOf(space.icon) })),
		],
		activeId: state.selected,
		assignments,
	};
}

/** 归属键：带类型前缀，一张表同时表达项目与会话。 */
export function assignmentKey(kind: WorkspaceAssignmentKind, key: string): string {
	return `${kind}:${key}`;
}

/** 视图里查某个键属于哪个工作空间；没有记录就是主空间。 */
export function groupOf(view: WorkspaceView, key: string): string {
	return view.assignments[key] ?? MAIN_SPACE;
}

/** 视图键 → 存储层的 SpaceItem。 */
export function toSpaceItem(kind: WorkspaceAssignmentKind, key: string): SpaceItem {
	return kind === "project" ? { kind: "project", key } : { kind: "conversation", key };
}

/**
 * 工作空间视图（只读派生）。
 *
 * 主空间的名称是界面文案，因此不写进配置：默认给一个中性名，界面需要本地化时用
 * `toWorkspaceView(state, t(...))` 自己合成。
 */
export const workspaceViewAtom = atom((get) => toWorkspaceView(get(spacesAtom), "主工作空间"));

/** 兼容别名：调用方读的是「工作空间视图」，名字沿用改版前的叫法。 */
export const workspaceStateAtom = workspaceViewAtom;

/** 选中某个工作空间。 */
export const selectWorkspaceAtom = atom(null, (_get, set, id: string) => {
	set(spacesAtom, (state) => (spaceExists(state, id) ? { ...state, selected: id } : state));
});

/** 按序号直达工作空间：0 是主空间，其余按 `spaces` 顺序；越界时不动。 */
export const jumpToWorkspaceAtom = atom(null, (_get, set, index: number) => {
	set(spacesAtom, (state) => {
		const target = [MAIN_SPACE, ...state.spaces.map((space) => space.id)][index];
		return target && spaceExists(state, target) ? { ...state, selected: target } : state;
	});
});

/** 前后切换一个工作空间（键盘用）。主空间也算在内。 */
export const stepWorkspaceAtom = atom(null, (_get, set, delta: 1 | -1) => {
	set(spacesAtom, (state) => {
		const ids = [MAIN_SPACE, ...state.spaces.map((space) => space.id)];
		const current = Math.max(0, ids.indexOf(state.selected));
		const next = ids[(current + delta + ids.length) % ids.length];
		return next ? { ...state, selected: next } : state;
	});
});

export const createWorkspaceAtom = atom(null, (_get, set, input: { name: string; icon: WorkspaceIconKey }) => {
	const id = `space-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
	set(spacesAtom, (state) => ({
		...state,
		spaces: [
			...state.spaces,
			{ id, name: input.name.trim() || "新工作空间", icon: { kind: "solar", value: input.icon } },
		],
		selected: id,
	}));
	return id;
});

export const renameWorkspaceAtom = atom(null, (_get, set, input: { id: string; name: string }) => {
	const name = input.name.trim();
	if (!name || input.id === MAIN_SPACE) return;
	set(spacesAtom, (state) => ({
		...state,
		spaces: state.spaces.map((space) => (space.id === input.id ? { ...space, name } : space)),
	}));
});

export const setWorkspaceIconAtom = atom(null, (_get, set, input: { id: string; icon: string }) => {
	if (input.id === MAIN_SPACE) return;
	if (!(SPACE_ICON_VALUES as readonly string[]).includes(input.icon)) return;
	const value = input.icon as SpaceIconValue;
	set(spacesAtom, (state) => ({
		...state,
		spaces: state.spaces.map((space) =>
			space.id === input.id ? { ...space, icon: { kind: "solar", value } } : space,
		),
	}));
});

export const reorderWorkspaceAtom = atom(null, (_get, set, input: { sourceId: string; targetId: string }) => {
	set(spacesAtom, (state) => {
		const from = state.spaces.findIndex((space) => space.id === input.sourceId);
		const to = state.spaces.findIndex((space) => space.id === input.targetId);
		if (from < 0 || to < 0 || from === to || input.sourceId === MAIN_SPACE || input.targetId === MAIN_SPACE)
			return state;
		const spaces = [...state.spaces];
		spaces.splice(to, 0, ...spaces.splice(from, 1));
		return { ...state, spaces };
	});
});

/** 删除工作空间：只清归属，项目与会话本身不动。 */
export const removeWorkspaceAtom = atom(null, (_get, set, id: string) => {
	if (id === MAIN_SPACE) return;
	set(spacesAtom, (state) => ({
		spaces: state.spaces.filter((space) => space.id !== id),
		selected: state.selected === id ? MAIN_SPACE : state.selected,
		projects: Object.fromEntries(Object.entries(state.projects).filter(([, owner]) => owner !== id)),
		conversations: Object.fromEntries(Object.entries(state.conversations).filter(([, owner]) => owner !== id)),
		locations: Object.fromEntries(Object.entries(state.locations).filter(([key]) => key !== id)),
	}));
});

/** 把项目 / 会话放进某个工作空间（默认当前选中的那个）。 */
export const assignWorkspaceAtom = atom(
	null,
	(get, set, input: { groupId?: string; items: readonly { id: string; kind: WorkspaceAssignmentKind }[] }) => {
		const target = input.groupId ?? get(spacesAtom).selected;
		set(spacesAtom, (state) => {
			let next = state;
			for (const item of input.items) next = assignSpace(next, toSpaceItem(item.kind, item.id), target);
			return next;
		});
	},
);

/** 某个项目 / 会话属于哪个工作空间。支持 (item) 与 (kind, id) 两种调用。 */
export const workspaceGroupOfAtom = atom((get) => {
	const state = get(spacesAtom);
	return (
		item: { readonly id: string; readonly kind: WorkspaceAssignmentKind } | WorkspaceAssignmentKind,
		id?: string,
	): string =>
		typeof item === "string"
			? spaceOf(state, toSpaceItem(item, id ?? ""))
			: spaceOf(state, toSpaceItem(item.kind, item.id));
});

export { spacesAtom };
