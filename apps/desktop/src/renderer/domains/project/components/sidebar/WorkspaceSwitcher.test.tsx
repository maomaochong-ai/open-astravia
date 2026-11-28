// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { INITIAL_SPACES, MAIN_SPACE, spacesAtom } from "@shared/store/spaces";
import { createStore, Provider } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceSwitcher } from "./WorkspaceSwitcher";

/**
 * 侧栏底栏只有一排图标格：
 * - 名称只出现在 aria-label / title，不渲染可见文字；
 * - 点最后一格是「新建」，它会先开编辑器，不能凭空多出一个工作空间；
 * - 点某个图标直接切过去。
 */

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

beforeEach(() => {
	localStorage.clear();
});

function renderSwitcher() {
	const store = createStore();
	store.set(spacesAtom, {
		...INITIAL_SPACES,
		spaces: [
			{ id: "g1", name: "客户 A", icon: { kind: "solar", value: "rocket" } },
			{ id: "g2", name: "客户 B", icon: { kind: "solar", value: "star" } },
		],
	});
	const view = render(
		<Provider store={store}>
			<WorkspaceSwitcher />
		</Provider>,
	);
	return { view, store };
}

describe("工作空间切换器", () => {
	it("用图标呈现，不把工作空间名写成可见文字", () => {
		const { view } = renderSwitcher();
		expect(view.container.querySelector("[data-workspace-switcher]")).not.toBeNull();
		expect(view.container.textContent?.trim()).toBe("");
		expect(view.getByLabelText("客户 A")).toBeTruthy();
	});

	it("点另一个工作空间会切过去，当前项保持选中语义", () => {
		const { view, store } = renderSwitcher();
		expect(view.getByLabelText("客户 A").getAttribute("aria-pressed")).toBe("false");

		fireEvent.click(view.getByLabelText("客户 A"));

		expect(store.get(spacesAtom).selected).toBe("g1");
		expect(view.getByLabelText("客户 A").getAttribute("aria-pressed")).toBe("true");
	});

	it("点「新建」只打开编辑器，不会直接多出一个工作空间", async () => {
		const { view, store } = renderSwitcher();
		const before = store.get(spacesAtom).spaces.length;

		fireEvent.click(view.getByLabelText("workspace.new"));

		expect(await screen.findByRole("dialog")).toBeTruthy();
		expect(store.get(spacesAtom).spaces.length).toBe(before);
	});

	it("在编辑器里填名字并保存后才会新增", async () => {
		const { view, store } = renderSwitcher();
		const before = store.get(spacesAtom).spaces.length;

		fireEvent.click(view.getByLabelText("workspace.new"));
		const input = await screen.findByLabelText("workspace.nameLabel");
		fireEvent.change(input, { target: { value: "客户 C" } });
		fireEvent.click(screen.getByText("workspace.save"));

		const spaces = store.get(spacesAtom).spaces;
		expect(spaces.length).toBe(before + 1);
		expect(spaces[spaces.length - 1]?.name).toBe("客户 C");
		// 新建之后立刻切到它：用户刚建完就是要往里放东西。
		expect(store.get(spacesAtom).selected).toBe(spaces[spaces.length - 1]?.id);
	});

	it("右键工作空间打开编辑器，改名后落盘", async () => {
		const { view, store } = renderSwitcher();

		fireEvent.contextMenu(view.getByLabelText("客户 A"));
		const input = await screen.findByLabelText("workspace.nameLabel");
		fireEvent.change(input, { target: { value: "客户 C" } });
		fireEvent.click(screen.getByText("workspace.save"));

		expect(store.get(spacesAtom).spaces.find((space) => space.id === "g1")?.name).toBe("客户 C");
		const persisted = JSON.parse(localStorage.getItem("astravia.desktop-spaces.v1") ?? "{}");
		expect(persisted.spaces[0]?.name).toBe("客户 C");
	});

	it("删除工作空间后回到主空间，归属清空", async () => {
		const { view, store } = renderSwitcher();
		store.set(spacesAtom, {
			...store.get(spacesAtom),
			selected: "g1",
			projects: { "/work/a": "g1" },
		});

		fireEvent.contextMenu(view.getByLabelText("客户 A"));
		fireEvent.click(await screen.findByText("workspace.remove"));

		const next = store.get(spacesAtom);
		expect(next.spaces.map((space) => space.id)).toEqual(["g2"]);
		expect(next.selected).toBe(MAIN_SPACE);
		expect(next.projects).toEqual({});
	});
});
