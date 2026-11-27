import { describe, expect, it } from "vitest";
import {
	assignmentKey,
	assignTo,
	createGroup,
	DEFAULT_WORKSPACE_STATE,
	groupOf,
	keysInGroup,
	normalizeWorkspaceState,
	PRIMARY_WORKSPACE_ID,
	removeGroup,
	renameGroup,
	reorderGroup,
	selectGroup,
	setGroupIcon,
	stepGroup,
	WORKSPACE_STORAGE_VERSION,
} from "./desktop-workspaces";
import { PRIMARY_WORKSPACE_ICON, WORKSPACE_ICON_VALUES } from "./workspace-icons";

const projectA = assignmentKey("project", "/work/a");
const session1 = assignmentKey("session", "/sessions/1.conversation.jsonl");

function withGroup(id = "g1", name = "客户 A") {
	return createGroup(DEFAULT_WORKSPACE_STATE, name, id).state;
}

describe("工作空间归属", () => {
	it("项目与会话的归属键带类型前缀，路径相同也不会互相覆盖", () => {
		expect(assignmentKey("project", "/x")).toBe("project:/x");
		expect(assignmentKey("session", "/x")).toBe("session:/x");
	});

	it("未归属的内容属于主分组", () => {
		expect(groupOf(DEFAULT_WORKSPACE_STATE, projectA)).toBe(PRIMARY_WORKSPACE_ID);
	});

	it("放进自定义分组后从主分组移出，移回主分组则删掉归属记录", () => {
		const state = assignTo(withGroup(), [projectA], "g1");
		expect(groupOf(state, projectA)).toBe("g1");
		expect(state.assignments[projectA]).toBe("g1");

		const back = assignTo(state, [projectA], PRIMARY_WORKSPACE_ID);
		// 主分组用「没有归属记录」表达，避免两份事实源。
		expect(back.assignments[projectA]).toBeUndefined();
		expect(groupOf(back, projectA)).toBe(PRIMARY_WORKSPACE_ID);
	});

	it("同一项只能属于一个分组：后一次移动覆盖前一次", () => {
		const two = createGroup(withGroup(), "客户 B", "g2").state;
		const state = assignTo(assignTo(two, [projectA], "g1"), [projectA], "g2");
		expect(groupOf(state, projectA)).toBe("g2");
		expect(Object.values(state.assignments).filter((target) => target === "g1")).toHaveLength(0);
	});

	it("指向不存在分组的归属按主分组处理", () => {
		const state = normalizeWorkspaceState({
			groups: [{ id: PRIMARY_WORKSPACE_ID, name: "主空间" }],
			assignments: { [projectA]: "gone" },
			activeId: PRIMARY_WORKSPACE_ID,
		});
		expect(state.assignments[projectA]).toBeUndefined();
		expect(groupOf(state, projectA)).toBe(PRIMARY_WORKSPACE_ID);
	});

	it("删除分组只清归属，不动内容本身", () => {
		const state = assignTo(withGroup(), [projectA, session1], "g1");
		const after = removeGroup(state, "g1");
		expect(after.groups.map((group) => group.id)).toEqual([PRIMARY_WORKSPACE_ID]);
		expect(after.assignments).toEqual({});
		// 内容没有从任何列表里消失，只是回到主分组。
		expect(keysInGroup(after, PRIMARY_WORKSPACE_ID, [projectA, session1])).toEqual([projectA, session1]);
	});

	it("删掉当前分组时选中回落到主分组", () => {
		const state = selectGroup(assignTo(withGroup(), [projectA], "g1"), "g1");
		expect(removeGroup(state, "g1").activeId).toBe(PRIMARY_WORKSPACE_ID);
	});

	it("主分组不可删除也不可改名", () => {
		expect(removeGroup(DEFAULT_WORKSPACE_STATE, PRIMARY_WORKSPACE_ID)).toBe(DEFAULT_WORKSPACE_STATE);
		expect(renameGroup(DEFAULT_WORKSPACE_STATE, PRIMARY_WORKSPACE_ID, "别名")).toBe(DEFAULT_WORKSPACE_STATE);
	});

	it("新建分组重名时自动加序号", () => {
		const first = createGroup(DEFAULT_WORKSPACE_STATE, "客户", "g1");
		const second = createGroup(first.state, "客户", "g2");
		expect(second.state.groups.map((group) => group.name)).toEqual(["主空间", "客户", "客户 2"]);
	});
});

describe("工作空间切换", () => {
	it("按显示顺序移动并在两端回绕", () => {
		const two = createGroup(withGroup(), "客户 B", "g2").state;
		const forward = stepGroup(selectGroup(two, "g2"), 1);
		expect(forward.activeId).toBe(PRIMARY_WORKSPACE_ID);
		const backward = stepGroup(selectGroup(two, PRIMARY_WORKSPACE_ID), -1);
		expect(backward.activeId).toBe("g2");
	});

	it("选中不存在的分组时保持原样", () => {
		expect(selectGroup(DEFAULT_WORKSPACE_STATE, "nope")).toBe(DEFAULT_WORKSPACE_STATE);
	});
});

describe("工作空间配置的容错", () => {
	it("没有版本号或版本不符时回到默认状态", () => {
		expect(normalizeWorkspaceState(undefined)).toBe(DEFAULT_WORKSPACE_STATE);
		expect(normalizeWorkspaceState("junk")).toBe(DEFAULT_WORKSPACE_STATE);
		expect(WORKSPACE_STORAGE_VERSION).toBe(1);
	});

	it("损坏的分组项被丢弃，主分组补齐在最前", () => {
		const state = normalizeWorkspaceState({
			groups: [{ id: "", name: "空 id" }, { id: "g1", name: "客户" }, { id: "g1", name: "重复" }, { name: "无 id" }],
			assignments: {},
			activeId: "g1",
		});
		expect(state.groups.map((group) => group.id)).toEqual([PRIMARY_WORKSPACE_ID, "g1"]);
		expect(state.groups[0].name).toBe("主空间");
	});

	it("选中分组不存在时回落到主分组", () => {
		const state = normalizeWorkspaceState({
			groups: [{ id: "g1", name: "客户" }],
			assignments: {},
			activeId: "gone",
		});
		expect(state.activeId).toBe(PRIMARY_WORKSPACE_ID);
	});
});

describe("工作空间排序", () => {
	it("把一个分组拖到另一格，其余保持原相对顺序", () => {
		let state = withGroup("g1", "客户 A");
		state = createGroup(state, "客户 B", "g2").state;
		state = createGroup(state, "客户 C", "g3").state;

		const moved = reorderGroup(state, "g3", "g1");

		expect(moved.groups.map((group) => group.id)).toEqual([PRIMARY_WORKSPACE_ID, "g3", "g1", "g2"]);
	});

	it("主分组不参与排序，源或目标不存在时不动配置", () => {
		const state = withGroup("g1", "客户 A");

		expect(reorderGroup(state, "g1", PRIMARY_WORKSPACE_ID)).toBe(state);
		expect(reorderGroup(state, PRIMARY_WORKSPACE_ID, "g1")).toBe(state);
		expect(reorderGroup(state, "gone", "g1")).toBe(state);
		expect(reorderGroup(state, "g1", "g1")).toBe(state);
	});

	it("排序只改顺序，不动归属与选中", () => {
		let state = withGroup("g1", "客户 A");
		state = createGroup(state, "客户 B", "g2").state;
		const assigned = assignTo(state, [projectA], "g2");

		const moved = reorderGroup(assigned, "g2", "g1");

		expect(moved.assignments).toEqual(assigned.assignments);
		expect(moved.activeId).toBe(assigned.activeId);
		expect(groupOf(moved, projectA)).toBe("g2");
	});
});

describe("工作空间图标", () => {
	it("新建分组拿一个还没被占用的图标", () => {
		const first = createGroup(DEFAULT_WORKSPACE_STATE, "客户 A", "g1").state;
		const second = createGroup(first, "客户 B", "g2").state;
		expect(first.groups[1].icon).toBe(WORKSPACE_ICON_VALUES[0]);
		expect(second.groups[2].icon).not.toBe(second.groups[1].icon);
	});

	it("旧配置没有图标时按位置补一个，而不是全部画成同一个", () => {
		const state = normalizeWorkspaceState({
			groups: [
				{ id: "g1", name: "客户 A" },
				{ id: "g2", name: "客户 B" },
			],
			assignments: {},
			activeId: PRIMARY_WORKSPACE_ID,
		});
		expect(state.groups[0].icon).toBe(PRIMARY_WORKSPACE_ICON);
		expect(state.groups[1].icon).not.toBe(state.groups[2].icon);
	});

	it("非法图标值被丢弃并回落到默认，不是原样写进配置", () => {
		const state = normalizeWorkspaceState({
			groups: [{ id: "g1", name: "客户", icon: "not-an-icon" }],
			assignments: {},
			activeId: PRIMARY_WORKSPACE_ID,
		});
		expect(WORKSPACE_ICON_VALUES).toContain(state.groups[1].icon);
	});

	it("换图标只影响目标分组，主分组固定不变", () => {
		const state = withGroup();
		const changed = setGroupIcon(state, "g1", "rocket");
		expect(changed.groups[1].icon).toBe("rocket");
		expect(changed.groups[0].icon).toBe(PRIMARY_WORKSPACE_ICON);
		expect(setGroupIcon(changed, PRIMARY_WORKSPACE_ID, "rocket").groups[0].icon).toBe(PRIMARY_WORKSPACE_ICON);
	});
});
