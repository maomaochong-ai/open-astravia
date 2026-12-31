// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { PluginTabPickerView } from "@astravia-org/theme-ui/activity/PluginTabPickerView";
import { StandaloneTabsView } from "@astravia-org/theme-ui/activity";

afterEach(cleanup);

describe("标签卡菜单", () => {
	it("分屏：添加面板标签后收起，恢复隐藏标签时保持打开", async () => {
		const user = userEvent.setup();
		const picked: string[] = [];
		render(
			<PluginTabPickerView
				hiddenTabs={[{ key: "files", label: "文件" }]}
				onRestore={(key) => picked.push(`restore:${key}`)}
				overflowTabs={[]}
				onSelectOverflow={() => {}}
				availableTabs={[{ key: "git", label: "Git", subtitle: "版本管理" }]}
				onAttachTab={(key) => picked.push(`attach:${key}`)}
				labels={{ menu: "菜单", moreTabs: "更多", hiddenPanels: "已隐藏", availablePlugins: "可添加" }}
			/>,
		);
		await user.click(screen.getByRole("button", { name: "菜单" }));
		await user.click(screen.getByRole("menuitem", { name: /文件/ }));
		expect(screen.queryByRole("menu")).not.toBeNull();
		await user.click(screen.getByRole("menuitem", { name: /Git/ }));
		expect(screen.queryByRole("menu")).toBeNull();
		expect(picked).toEqual(["restore:files", "attach:git"]);
	});

	it("独立模式：「+」菜单可以用键盘选中要添加的标签", async () => {
		const user = userEvent.setup();
		const added: string[] = [];
		render(
			<StandaloneTabsView
				sessionTitle="会话"
				sessionStatus="idle"
				tabs={[]}
				active={null}
				addable={[
					{ key: "files", label: "文件" },
					{ key: "browser", label: "浏览器" },
				]}
				onSelect={() => {}}
				onClose={() => {}}
				onAdd={(key) => added.push(key)}
				onReorder={() => {}}
				labels={{ tabList: "标签", session: "对话", add: "添加", close: "关闭", running: "运行中", waiting: "等待" }}
			/>,
		);
		await user.click(screen.getByRole("button", { name: "添加" }));
		await user.keyboard("{ArrowDown}{ArrowDown}{Enter}");
		expect(added).toEqual(["browser"]);
		expect(screen.queryByRole("menu")).toBeNull();
	});
});
