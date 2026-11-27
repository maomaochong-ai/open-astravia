// @vitest-environment jsdom
//
// 动作层会写 localStorage，没有 DOM 环境时读取与写入都抛错。

import { getDefaultStore } from "jotai";
import { beforeEach, describe, expect, it } from "vitest";
import { PRIMARY_WORKSPACE_ID } from "./desktop-workspaces";
import {
	assignWorkspaceAtom,
	createWorkspaceAtom,
	removeWorkspaceAtom,
	renameWorkspaceAtom,
	selectWorkspaceAtom,
	stepWorkspaceAtom,
	workspaceGroupOfAtom,
	workspaceStateAtom,
} from "./workspace-atoms";

/**
 * 动作层只做两件事：把纯函数的结果写回 atom，并立刻存盘。
 * 这里验证接线正确——纯逻辑本身的边界由 desktop-workspaces.test.ts 覆盖。
 */
function store() {
	return getDefaultStore();
}

beforeEach(() => {
	localStorage.clear();
	store().set(workspaceStateAtom, {
		groups: [{ id: PRIMARY_WORKSPACE_ID, name: "主空间", icon: "home" }],
		assignments: {},
		activeId: PRIMARY_WORKSPACE_ID,
	});
});

describe("工作空间动作", () => {
	it("新建分组后立刻切过去，并写入本地配置", () => {
		const s = store();
		const id = s.set(createWorkspaceAtom, { name: "客户 A", icon: "folder" });

		expect(s.get(workspaceStateAtom).activeId).toBe(id);
		expect(JSON.parse(localStorage.getItem("astravia-desktop-workspaces") ?? "{}").activeId).toBe(id);
	});

	it("切换与改名落到状态里", () => {
		const s = store();
		const id = s.set(createWorkspaceAtom, { name: "客户 A", icon: "folder" });
		s.set(selectWorkspaceAtom, PRIMARY_WORKSPACE_ID);
		expect(s.get(workspaceStateAtom).activeId).toBe(PRIMARY_WORKSPACE_ID);

		s.set(renameWorkspaceAtom, { id, name: "客户 B" });
		expect(s.get(workspaceStateAtom).groups.find((group) => group.id === id)?.name).toBe("客户 B");
	});

	it("键盘切换按显示顺序回绕", () => {
		const s = store();
		const id = s.set(createWorkspaceAtom, { name: "客户 A", icon: "folder" });
		s.set(stepWorkspaceAtom, 1);
		expect(s.get(workspaceStateAtom).activeId).toBe(PRIMARY_WORKSPACE_ID);
		s.set(stepWorkspaceAtom, -1);
		expect(s.get(workspaceStateAtom).activeId).toBe(id);
	});

	it("归属默认进当前分组，跨分组移动后只剩一处", () => {
		const s = store();
		const id = s.set(createWorkspaceAtom, { name: "客户 A", icon: "folder" });
		const of = s.get(workspaceGroupOfAtom);

		s.set(assignWorkspaceAtom, { items: [{ kind: "project", id: "/work/a" }] });
		expect(of("project", "/work/a")).toBe(id);

		s.set(assignWorkspaceAtom, { groupId: PRIMARY_WORKSPACE_ID, items: [{ kind: "project", id: "/work/a" }] });
		expect(of("project", "/work/a")).toBe(PRIMARY_WORKSPACE_ID);
		// 主分组用「没有记录」表达，因此配置里不留悬空项。
		expect(s.get(workspaceStateAtom).assignments).toEqual({});
	});

	it("删除分组后内容回到主分组", () => {
		const s = store();
		const id = s.set(createWorkspaceAtom, { name: "客户 A", icon: "folder" });
		const of = s.get(workspaceGroupOfAtom);
		s.set(assignWorkspaceAtom, { items: [{ kind: "session", id: "/sessions/1.jsonl" }] });

		s.set(removeWorkspaceAtom, id);

		expect(of("session", "/sessions/1.jsonl")).toBe(PRIMARY_WORKSPACE_ID);
		expect(s.get(workspaceStateAtom).activeId).toBe(PRIMARY_WORKSPACE_ID);
	});
});
