// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { PRIMARY_WORKSPACE_ID, workspaceStateAtom } from "@shared/workspace/workspace-atoms";
import { createStore, Provider } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceSwitcher } from "./WorkspaceSwitcher";

/**
 * 侧栏底栏只有一排图标格：
 * - 名称只出现在 aria-label / title，不渲染可见文字；
 * - 点「新建」要先开编辑器，不能凭空多出一个分组（连点几次就会多出好几个）；
 * - 点分组图标直接切过去。
 */

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

beforeEach(() => {
	localStorage.clear();
});

function renderSwitcher(groups = [
	{ id: PRIMARY_WORKSPACE_ID, name: "主空间", icon: "home" as const },
	{ id: "g1", name: "客户 A", icon: "rocket" as const },
]) {
	const store = createStore();
	store.set(workspaceStateAtom, { groups, assignments: {}, activeId: PRIMARY_WORKSPACE_ID });
	const view = render(
		<Provider store={store}>
			<WorkspaceSwitcher />
		</Provider>,
	);
	return { view, store };
}

describe("工作空间切换器", () => {
	it("用图标呈现，不把分组名写成可见文字", () => {
		const { view } = renderSwitcher();
		expect(view.container.querySelector("[data-workspace-switcher]")).not.toBeNull();
		expect(view.container.textContent?.trim()).toBe("");
		expect(view.getByLabelText("客户 A")).toBeTruthy();
	});

	it("点另一个分组会切过去，当前分组保持选中语义", () => {
		const { view, store } = renderSwitcher();
		expect(view.getByLabelText("客户 A").getAttribute("aria-pressed")).toBe("false");

		fireEvent.click(view.getByLabelText("客户 A"));

		expect(store.get(workspaceStateAtom).activeId).toBe("g1");
		expect(view.getByLabelText("客户 A").getAttribute("aria-pressed")).toBe("true");
	});

	it("点新建只打开编辑器，不会直接多出一个分组", async () => {
		const { view, store } = renderSwitcher();
		const before = store.get(workspaceStateAtom).groups.length;

		fireEvent.click(view.getByLabelText("workspace.new"));

		// 编辑器出现，分组数量不变。
		expect(await screen.findByRole("dialog")).toBeTruthy();
		expect(store.get(workspaceStateAtom).groups.length).toBe(before);
	});

	it("在编辑器里填名字并保存后才会新增分组", async () => {
		const { view, store } = renderSwitcher();
		const before = store.get(workspaceStateAtom).groups.length;

		fireEvent.click(view.getByLabelText("workspace.new"));
		const input = await screen.findByLabelText("workspace.nameLabel");
		fireEvent.change(input, { target: { value: "客户 B" } });
		fireEvent.click(screen.getByText("workspace.save"));

		const groups = store.get(workspaceStateAtom).groups;
		expect(groups.length).toBe(before + 1);
		expect(groups[groups.length - 1].name).toBe("客户 B");
	});

	it("右键分组打开编辑器，改名后落盘", async () => {
		const { view, store } = renderSwitcher();

		fireEvent.contextMenu(view.getByLabelText("客户 A"));
		const input = await screen.findByLabelText("workspace.nameLabel");
		fireEvent.change(input, { target: { value: "客户 C" } });
		fireEvent.click(screen.getByText("workspace.save"));

		expect(store.get(workspaceStateAtom).groups[1].name).toBe("客户 C");
		const persisted = JSON.parse(localStorage.getItem("astravia-desktop-workspaces") ?? "{}");
		expect(persisted.groups[1].name).toBe("客户 C");
	});

	it("删除分组后回到主分组，归属清空", async () => {
		const { view, store } = renderSwitcher([
			{ id: PRIMARY_WORKSPACE_ID, name: "主空间", icon: "home" as const },
			{ id: "g1", name: "客户 A", icon: "rocket" as const },
		]);
		store.set(workspaceStateAtom, {
			groups: store.get(workspaceStateAtom).groups,
			assignments: { "project:/work/a": "g1" },
			activeId: "g1",
		});

		fireEvent.contextMenu(view.getByLabelText("客户 A"));
		fireEvent.click(await screen.findByText("workspace.remove"));

		const next = store.get(workspaceStateAtom);
		expect(next.groups).toHaveLength(1);
		expect(next.activeId).toBe(PRIMARY_WORKSPACE_ID);
		expect(next.assignments).toEqual({});
	});
});
