// @vitest-environment jsdom

import { SettingsMenuActionButton } from "@astravia-org/theme-ui/sidebar/SettingsMenuActionButton";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

/**
 * 站内信入口从底栏收进设置展开列表后，未读数是它唯一的「有没有事」信号：
 * 有未读必须画出来，零未读必须什么都不画（否则会长期挂一个 0）。
 */
describe("设置菜单里的站内信项", () => {
	it("有未读时显示数字角标，点击触发打开", () => {
		const onClick = vi.fn();
		render(
			<SettingsMenuActionButton icon="icon-[solar--bell-linear]" badge={3} onClick={onClick}>
				消息
			</SettingsMenuActionButton>,
		);

		screen.getByRole("button", { name: /消息/ }).click();

		expect(onClick).toHaveBeenCalledOnce();
		expect(screen.getByText("3")).toBeTruthy();
	});

	it("零未读时不画角标", () => {
		const { container } = render(
			<SettingsMenuActionButton icon="icon-[solar--bell-linear]" badge={0} onClick={vi.fn()}>
				消息
			</SettingsMenuActionButton>,
		);

		expect(container.textContent).toContain("消息");
		expect(container.textContent).not.toContain("0");
	});
});
