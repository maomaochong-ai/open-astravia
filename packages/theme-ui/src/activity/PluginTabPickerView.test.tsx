// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PluginTabPickerView, type TabPickerEntryView } from "./PluginTabPickerView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const labels = {
	menu: "Open tab menu",
	moreTabs: "More tabs",
	hiddenPanels: "Hidden panels",
	availablePlugins: "Available plugins",
};

let root: Root | null = null;

function mount(ui: React.ReactElement): HTMLElement {
	const container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
	act(() => {
		root?.render(ui);
	});
	return container;
}

function entry(key: string, label: string): TabPickerEntryView {
	return { key, label };
}

async function openMenu(container: HTMLElement): Promise<void> {
	const trigger = container.querySelector("button");
	expect(trigger).not.toBeNull();
	await act(async () => {
		trigger?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
	});
}

function menuItems(): HTMLElement[] {
	return Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'));
}

function findMenuItem(text: string): HTMLElement | undefined {
	return menuItems().find((candidate) => candidate.textContent?.includes(text));
}

async function clickMenuItem(text: string): Promise<void> {
	const item = findMenuItem(text);
	expect(item).toBeDefined();
	await act(async () => {
		item?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
	});
}

describe("PluginTabPickerView", () => {
	afterEach(() => {
		act(() => {
			root?.unmount();
		});
		root = null;
		document.body.innerHTML = "";
	});

	it("安装的插件面板变多时，展开后的列表自身可滚动", async () => {
		const availableTabs = Array.from({ length: 30 }, (_, index) =>
			entry(`plugin-${index}`, `Plugin panel ${index}`),
		);

		const container = mount(
			<PluginTabPickerView
				hiddenTabs={[]}
				onRestore={() => {}}
				overflowTabs={[]}
				onSelectOverflow={() => {}}
				availableTabs={availableTabs}
				onAttachTab={() => {}}
				labels={labels}
			/>,
		);

		await openMenu(container);

		const sectionTitle = document.querySelector<HTMLElement>('[data-slot="dropdown-menu-label"]');
		expect(sectionTitle?.textContent).toBe(labels.availablePlugins);

		const content = sectionTitle?.closest<HTMLElement>('[data-slot="dropdown-menu-content"]');
		// 菜单内容必须限定高度并允许纵向滚动，否则插件多到超出视口就切换不动了。
		expect(content?.className).toContain("overflow-y-auto");
		expect(content?.className).toContain("max-h-");
		expect(menuItems()).toHaveLength(availableTabs.length);
	});

	it("从菜单里添加面板、切到收纳页签或恢复隐藏页签都会回传对应的 key", async () => {
		const onAttachTab = vi.fn();
		const onSelectOverflow = vi.fn();
		const onRestore = vi.fn();

		const container = mount(
			<PluginTabPickerView
				hiddenTabs={[entry("debug", "Debug")]}
				onRestore={onRestore}
				overflowTabs={[entry("ports", "Ports")]}
				onSelectOverflow={onSelectOverflow}
				availableTabs={[entry("browser", "Browser")]}
				onAttachTab={onAttachTab}
				labels={labels}
			/>,
		);

		await openMenu(container);
		await clickMenuItem("Browser");
		expect(onAttachTab).toHaveBeenCalledWith("browser");
		expect(menuItems()).toHaveLength(0);

		await openMenu(container);
		await clickMenuItem("Ports");
		expect(onSelectOverflow).toHaveBeenCalledWith("ports");

		await openMenu(container);
		await clickMenuItem("Debug");
		expect(onRestore).toHaveBeenCalledWith("debug");
		// 恢复隐藏页签时不收起菜单，方便连续操作。
		expect(menuItems().length).toBeGreaterThan(0);
	});

	it("有收纳页签时按钮显示数量，只有可添加面板时显示加号图标", () => {
		const withOverflow = mount(
			<PluginTabPickerView
				hiddenTabs={[]}
				onRestore={() => {}}
				overflowTabs={[entry("a", "A"), entry("b", "B")]}
				onSelectOverflow={() => {}}
				labels={labels}
			/>,
		);
		expect(withOverflow.querySelector("button")?.textContent).toContain("2");

		act(() => {
			root?.unmount();
		});
		root = null;
		document.body.innerHTML = "";

		const withAvailable = mount(
			<PluginTabPickerView
				hiddenTabs={[]}
				onRestore={() => {}}
				overflowTabs={[]}
				onSelectOverflow={() => {}}
				availableTabs={[entry("browser", "Browser")]}
				onAttachTab={() => {}}
				labels={labels}
			/>,
		);
		// 加号不再套外圈：与页头按钮组的图标风格一致（无边框加号）。
		expect(withAvailable.querySelector("button")?.innerHTML).toContain("icon-[mdi--plus]");
	});
});
