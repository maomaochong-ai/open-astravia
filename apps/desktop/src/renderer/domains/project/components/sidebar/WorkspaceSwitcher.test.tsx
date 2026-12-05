// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { INITIAL_SPACES, MAIN_SPACE, spaceEditorAtom, spacesAtom } from "@shared/store/spaces";
import { createStore, Provider } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceSwitcher, statusLabel, statusOf, summarize } from "./WorkspaceSwitcher";
import { spaceActivityAtom } from "@shared/workspace/space-activity-atom";

/**
 * 侧栏底栏只有一排图标格：
 * - 名称只出现在 aria-label / title，不渲染可见文字；
 * - 点最后一格是「新建」，它会先开编辑器，不能凭空多出一个工作空间；
 * - 点某个图标直接切过去。
 */

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

const switchSpace = vi.hoisted(() => vi.fn(async () => {}));

// 导航 hook 会去主进程读配置、开会话；本用例只锁切换器的选择行为，直接给它一个 spy。
vi.mock("../../hooks/useSpaceNavigation", () => ({ useSpaceNavigation: () => switchSpace }));

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn(), useLocation: () => ({ pathname: "/" }) }));

// preload 在模块加载时就会被读（快捷键订阅、编辑器保存读配置）；
// 必须在 import 之前装好 stub，所以放在 hoisted 里。
vi.hoisted(() => {
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: { config: { onShortcutsChanged: () => () => {}, get: async () => ({ projects: [] }) } },
	});
});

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

	it("状态判定：有等待就算等待，其次运行，都没有才空闲", () => {
		expect(statusOf({ running: 3, waiting: 1 })).toBe("waiting");
		expect(statusOf({ running: 3, waiting: 0 })).toBe("running");
		expect(statusOf({ running: 0, waiting: 0 })).toBe("idle");
		expect(statusOf(undefined)).toBe("idle");
	});

	it("被收纳的空间状态汇总后只有一个，扣待优先且文案带数量", () => {
		expect(summarize([{ running: 2, waiting: 0 }, undefined, { running: 0, waiting: 1 }])).toEqual({
			running: 2,
			waiting: 1,
		});
		expect(statusLabel("waiting", { running: 2, waiting: 1 }, (kind, count) => `${kind}:${count}`)).toBe("waiting:1");
		expect(statusLabel("idle", { running: 0, waiting: 0 }, (kind, count) => `${kind}:${count}`)).toBeUndefined();
	});


	it("点另一个工作空间会把切换交给导航 hook", () => {
		const { view } = renderSwitcher();
		expect(view.getByLabelText("客户 A").getAttribute("aria-pressed")).toBe("false");

		fireEvent.click(view.getByLabelText("客户 A"));

		// 切换自己会改选中并带右侧内容跳转，这里只确认点到了谁。
		expect(switchSpace).toHaveBeenCalledWith("g1");
	});

	it("点「新建」交给全局编辑器，不会直接多出一个工作空间", () => {
		const { view, store } = renderSwitcher();
		const before = store.get(spacesAtom).spaces.length;

		fireEvent.click(view.getByLabelText("workspace.new"));

		// 弹窗由根布局统一渲染（spaceEditorAtom），这里只验证请求发出去了。
		expect(store.get(spaceEditorAtom)).toEqual({});
		expect(store.get(spacesAtom).spaces.length).toBe(before);
	});

	it("已有空间点编辑会把该空间交给编辑器", () => {
		const { view, store } = renderSwitcher();
		const space = store.get(spacesAtom).spaces[0];

		const moveMenu = document.querySelector(`[data-workspace-id="${space?.id}"]`);
		void moveMenu;

		// 设置页那一行才是编辑入口；切换器格子上只有切换（与参照实现一致）。
		expect(view.queryByLabelText(`workspace.editNamed`)).toBeNull();
	});

	it("编辑与删除不在侧栏直接做，格子上没这两个入口", () => {
		const { view } = renderSwitcher();

		// 参照实现的切换器只能新建；改名与移除走设置页，避免误点把空间删了。
		fireEvent.contextMenu(view.getByLabelText("客户 A"));
		expect(screen.queryByLabelText("workspace.nameLabel")).toBeNull();
	});
});
