import { atom } from "jotai";
import {
	assignmentKey,
	assignTo,
	createGroup,
	groupOf,
	PRIMARY_WORKSPACE_ID,
	readWorkspaceState,
	removeGroup,
	renameGroup,
	reorderGroup,
	selectGroup,
	setGroupIcon,
	stepGroup,
	type WorkspaceAssignmentKind,
	type WorkspaceState,
	writeWorkspaceState,
} from "./desktop-workspaces";
import { isWorkspaceIconKey, type WorkspaceIconKey } from "./workspace-icons";

/**
 * 工作空间状态与动作。
 *
 * 每次写入都立刻落到本地配置：分组是侧栏的显示依据，丢一次就整列错位，没有理由延迟持久化。
 * 读取时的容错（版本、损坏、悬空归属）都在 `readWorkspaceState` 里，这里只做「改完存一份」。
 */
const baseWorkspaceAtom = atom<WorkspaceState>(readWorkspaceState());

export const workspaceStateAtom = atom(
	(get) => get(baseWorkspaceAtom),
	(_get, set, next: WorkspaceState) => {
		set(baseWorkspaceAtom, next);
		writeWorkspaceState(next);
	},
);

/** 选中某个分组（点 chip / 下拉）。 */
export const selectWorkspaceAtom = atom(null, (get, set, id: string) => {
	set(workspaceStateAtom, selectGroup(get(workspaceStateAtom), id));
});

/** 按显示顺序切换分组：`1` 下一组、`-1` 上一组，到头回绕。 */
export const stepWorkspaceAtom = atom(null, (get, set, delta: 1 | -1) => {
	set(workspaceStateAtom, stepGroup(get(workspaceStateAtom), delta));
});

/**
 * 新建分组并切过去：用户刚建完就是要往里放东西。
 *
 * `icon` 由编辑器传入；不再接受「无名字直接建一个」的调用——那样会靠连点凭空多出几个空分组。
 */
export const createWorkspaceAtom = atom(null, (get, set, input: { name: string; icon: WorkspaceIconKey }) => {
	const state = get(workspaceStateAtom);
	const id = `ws-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
	const created = createGroup(state, input.name, id, input.icon);
	set(workspaceStateAtom, selectGroup(created.state, created.id));
	return created.id;
});

export const renameWorkspaceAtom = atom(null, (get, set, input: { id: string; name: string }) => {
	set(workspaceStateAtom, renameGroup(get(workspaceStateAtom), input.id, input.name));
});

/** 换分组图标；传入非图标键时忽略，避免坏值把分组画成空白。 */
export const setWorkspaceIconAtom = atom(null, (get, set, input: { id: string; icon: string }) => {
	if (!isWorkspaceIconKey(input.icon)) return;
	set(workspaceStateAtom, setGroupIcon(get(workspaceStateAtom), input.id, input.icon));
});

/** 删除分组：只清归属，项目与会话本身由既有服务处理。 */
/** 拖拽排序：把一个分组拖到另一个分组的位置；主分组不参与。 */
export const reorderWorkspaceAtom = atom(null, (get, set, input: { sourceId: string; targetId: string }) => {
	set(workspaceStateAtom, reorderGroup(get(workspaceStateAtom), input.sourceId, input.targetId));
});

/** 删除分组：只清归属，项目与会话本身由既有服务处理。 */
export const removeWorkspaceAtom = atom(null, (get, set, id: string) => {
	set(workspaceStateAtom, removeGroup(get(workspaceStateAtom), id));
});

/** 把项目 / 会话放进某个分组（默认当前分组）。 */
export const assignWorkspaceAtom = atom(
	null,
	(get, set, input: { groupId?: string; items: readonly { id: string; kind: WorkspaceAssignmentKind }[] }) => {
		const state = get(workspaceStateAtom);
		const target = input.groupId ?? state.activeId;
		const keys = input.items.map((item) => assignmentKey(item.kind, item.id));
		set(workspaceStateAtom, assignTo(state, keys, target));
	},
);

/** 某项属于哪个分组：侧栏按它决定这一行是否出现在当前视图里。 */
export const workspaceGroupOfAtom = atom(
	(get) => (kind: WorkspaceAssignmentKind, id: string) => groupOf(get(workspaceStateAtom), assignmentKey(kind, id)),
);

export { PRIMARY_WORKSPACE_ID };
