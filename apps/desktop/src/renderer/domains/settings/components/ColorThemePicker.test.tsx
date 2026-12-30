// @vitest-environment jsdom
import { THEMES } from "@shared/theme/themes";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ColorThemePicker } from "./ColorThemePicker";

const base = THEMES[0];
if (!base) throw new Error("missing built-in theme");

const THEME_LIST = Array.from({ length: 10 }, (_, index) => ({
	...base,
	id: `theme-${index}`,
	label: `配色 ${index + 1}`,
}));

beforeEach(() => {
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe(): void {}
			unobserve(): void {}
			disconnect(): void {}
		},
	);
});

describe("ColorThemePicker", () => {
	it("marks the full theme grid as stage backdrop so gaps between cards can close the stage", async () => {
		const user = userEvent.setup();
		render(
			<ColorThemePicker
				themes={THEME_LIST}
				activeId="theme-0"
				labels={{ title: "主题颜色", description: "选一款", close: "关闭", viewMore: "查看更多" }}
				onSelect={vi.fn()}
			/>,
		);

		await user.click(screen.getByRole("button", { name: /查看更多/ }));
		const grid = document.querySelector('[data-slot="dialog-stage"] [data-stage-backdrop]');
		expect(grid).not.toBeNull();
		expect(grid?.querySelectorAll("button").length).toBe(10);
	});
});
