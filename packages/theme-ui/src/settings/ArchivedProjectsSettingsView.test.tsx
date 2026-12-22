// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	type ArchivedProjectsSettingsViewLabels,
	ArchivedProjectsSettingsView,
} from "./ArchivedProjectsSettingsView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const labels: ArchivedProjectsSettingsViewLabels = {
	title: "已归档",
	empty: "没有已归档的项目",
	sectionTitle: "已归档",
	unarchive: "恢复",
	deleteProject: "删除",
	selectProject: (name: string) => `选择 ${name}`,
	batchFailed: "有 1 个未能处理",
};

const projects = [
	{ path: "/p/alpha", name: "alpha" },
	{ path: "/p/beta", name: "beta" },
];
const section = { id: "archived-list", title: "已归档" } as never;

let root: Root | undefined;
let container: HTMLElement | undefined;

beforeEach(() => {
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
});

afterEach(() => {
	act(() => {
		root?.unmount();
	});
	container?.remove();
	root = undefined;
	container = undefined;
});

function renderView(overrides: Partial<React.ComponentProps<typeof ArchivedProjectsSettingsView>> = {}) {
	const handlers = {
		onUnarchive: vi.fn(),
		onDelete: vi.fn(),
		onToggleSelected: vi.fn(),
	};
	act(() => {
		root?.render(
			<ArchivedProjectsSettingsView
				labels={labels}
				projects={projects}
				section={section}
				selected={new Set<string>()}
				selecting={false}
				busy={false}
				{...handlers}
				{...overrides}
			/>,
		);
	});
	return { el: container as HTMLElement, ...handlers };
}

function clickByLabel(el: HTMLElement, label: string) {
	const node = el.querySelector<HTMLElement>(`[aria-label="${label}"]`);
	if (!node) throw new Error(`找不到 ${label}`);
	act(() => node.click());
}

/**
 * 已归档改成「页头选择 / 完成」的多选模式：批量按钮不再占列表头部，
 * 行首选框也只在多选时出现——平时只有干净的行与行内按钮组。
 */
describe("已归档列表", () => {
	it("平时不显示选框，只有行内的恢复与删除", () => {
		const { el } = renderView();

		expect(el.querySelector('[role="checkbox"]')).toBeNull();
		expect(el.querySelector('[aria-label="恢复"]')).not.toBeNull();
		expect(el.querySelector('[aria-label="删除"]')).not.toBeNull();
	});

	it("多选时行首出现选框，点击交给调用方切换选中", () => {
		const { el, onToggleSelected } = renderView({ selecting: true });

		expect(el.querySelectorAll('[role="checkbox"]')).toHaveLength(2);
		clickByLabel(el, "选择 alpha");
		expect(onToggleSelected).toHaveBeenCalledWith("/p/alpha");
	});

	it("多选时整行可点，点行内按钮不会连带切换选中", () => {
		const { el, onToggleSelected, onUnarchive } = renderView({ selecting: true });

		const row = el.querySelector<HTMLElement>('[aria-label="选择 alpha"]')?.closest<HTMLElement>("div.relative");
		expect(row).not.toBeNull();
		act(() => row?.click());
		expect(onToggleSelected).toHaveBeenCalledWith("/p/alpha");

		onToggleSelected.mockClear();
		clickByLabel(el, "恢复");
		expect(onUnarchive).toHaveBeenCalledWith("/p/alpha");
		expect(onToggleSelected).not.toHaveBeenCalled();
	});

	it("批量失败时在列表顶部给出一条提示", () => {
		const { el } = renderView({ failedCount: 1 });

		expect(el.querySelector('[role="alert"]')?.textContent).toBe("有 1 个未能处理");
	});

	it("空态时仍保留标题与卡片容器，空态文案放进卡片内", () => {
		const { el } = renderView({ projects: [] });

		expect(el.querySelector("h2")?.textContent).toBe("已归档");

		const card = el.querySelector('[data-setting-section-id="archived-list"]');
		expect(card).not.toBeNull();
		expect(card?.textContent).toContain("没有已归档的项目");
	});
});
