// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ArchivedProjectsSettingsView } from "./ArchivedProjectsSettingsView";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const labels = {
	batchFailed: "1 个未能处理",
	clearSelection: "取消选择",
	deleteProject: "删除项目",
	deleteSelected: "删除所选",
	empty: "没有已归档的项目",
	sectionTitle: "已归档",
	selectAll: "全选",
	selectedCount: "已选 1 个",
	selectProject: (name: string) => `选择 ${name}`,
	title: "已归档",
	unarchive: "恢复",
	unarchiveSelected: "恢复所选",
};

const section = {
	tab: "archive",
	id: "archived-list",
	title: "已归档",
	titleKey: "section_archived-list",
} as unknown as React.ComponentProps<typeof ArchivedProjectsSettingsView>["section"];
const projects = [
	{ name: "alpha", path: "/p/alpha" },
	{ name: "beta", path: "/p/beta" },
];

let root: Root | undefined;
let container: HTMLDivElement | undefined;

afterEach(() => {
	if (root) act(() => root?.unmount());
	container?.remove();
	root = undefined;
	container = undefined;
});

function renderView(overrides: Partial<React.ComponentProps<typeof ArchivedProjectsSettingsView>> = {}) {
	const handlers = {
		onUnarchive: vi.fn(),
		onDelete: vi.fn(),
		onToggleSelected: vi.fn(),
		onToggleAll: vi.fn(),
		onClearSelection: vi.fn(),
		onUnarchiveSelected: vi.fn(),
		onDeleteSelected: vi.fn(),
	};
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	act(() => {
		root?.render(
			<ArchivedProjectsSettingsView
				labels={labels}
				projects={projects}
				section={section}
				selected={new Set<string>()}
				busy={false}
				{...handlers}
				{...overrides}
			/>,
		);
	});
	return { el: container, ...handlers };
}

function clickByLabel(el: HTMLElement, label: string) {
	const node = el.querySelector<HTMLElement>(`[aria-label="${label}"], input[type="checkbox"][aria-label="${label}"]`);
	if (!node) throw new Error(`找不到 ${label}`);
	act(() => node.click());
}

describe("已归档项目的批量操作", () => {
	it("每行都能勾选，标题行能一键全选", () => {
		const { el, onToggleSelected, onToggleAll } = renderView();

		clickByLabel(el, "选择 alpha");
		expect(onToggleSelected).toHaveBeenCalledWith("/p/alpha");

		clickByLabel(el, "全选");
		expect(onToggleAll).toHaveBeenCalled();
	});

	it("选中后底部出现批量按钮，并显示已选个数", () => {
		const { el } = renderView({ selected: new Set(["/p/alpha"]) });

		expect(el.textContent).toContain("已选 1 个");
		expect(el.textContent).toContain("恢复所选");
		expect(el.textContent).toContain("删除所选");
	});

	it("批量操作进行中时按钮置灰，避免重复提交", () => {
		const { el } = renderView({ selected: new Set(["/p/alpha"]), busy: true });

		const buttons = [...el.querySelectorAll("button")].filter((node) => node.textContent?.includes("恢复所选"));
		expect(buttons.length).toBeGreaterThan(0);
		expect(buttons.every((node) => node.disabled)).toBe(true);
	});
});
