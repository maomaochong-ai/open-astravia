// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { PRIMARY_WORKSPACE_ID, workspaceStateAtom } from "@shared/workspace/workspace-atoms";
import { createStore, Provider } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceSwitcher } from "./WorkspaceSwitcher";

/**
 * 侧栏底栏只有一排位置：工作空间必须以图标呈现，名称走 aria-label / title。
 * 这两条断言就是「不要把文字塞回侧栏」的守门人。
 */

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

beforeEach(() => {
	localStorage.clear();
});

function renderSwitcher() {
	const store = createStore();
	store.set(workspaceStateAtom, {
		groups: [
			{ id: PRIMARY_WORKSPACE_ID, name: "主空间", icon: "home" },
			{ id: "g1", name: "客户 A", icon: "rocket" },
		],
		assignments: {},
		activeId: PRIMARY_WORKSPACE_ID,
	});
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
		// 分组名只能出现在 aria-label / title 里。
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

	it("右键自定义分组可以改名并写进配置，主分组不给入口", async () => {
		const { view, store } = renderSwitcher();

		// 主分组没有管理入口：右键不弹面板。
		fireEvent.contextMenu(view.getByLabelText("workspace.main"));
		expect(screen.queryByRole("textbox")).toBeNull();

		fireEvent.contextMenu(view.getByLabelText("客户 A"));

		const input = await screen.findByRole("textbox");
		fireEvent.change(input, { target: { value: "客户 B" } });
		fireEvent.click(screen.getByText("workspace.save"));

		expect(store.get(workspaceStateAtom).groups[1].name).toBe("客户 B");
		const persisted = JSON.parse(localStorage.getItem("astravia-desktop-workspaces") ?? "{}");
		expect(persisted.groups[1].name).toBe("客户 B");
	});

	it("删除分组后回到主分组，内容不被删除", async () => {
		const { view, store } = renderSwitcher();
		store.set(workspaceStateAtom, {
			groups: [
				{ id: PRIMARY_WORKSPACE_ID, name: "主空间", icon: "home" },
				{ id: "g1", name: "客户 A", icon: "rocket" },
			],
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