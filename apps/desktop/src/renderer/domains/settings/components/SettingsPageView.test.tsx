// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SettingsPageView } from "./SettingsPageView";
import type { SettingsPageModel } from "./types";

vi.mock("./SettingsSidebar", () => ({
	SettingsSidebar: () => <aside data-testid="sidebar" />,
}));

const model: SettingsPageModel = {
	activeTab: "about",
	betaBadgeLabel: "Beta",
	narrow: false,
	embeddedViewParams: {},
	onSelectTab: vi.fn(),
	groups: [],
	onSelectNavigationChild: vi.fn(),
	onCloseEmbeddedView: vi.fn(),
};

describe("SettingsPageView", () => {
	it("marks the settings page as selectable text so settings content can be copied", () => {
		const { container, getByText } = render(
			<SettingsPageView model={model} content={<p>复制设置文字</p>} />,
		);
		const root = container.firstElementChild as HTMLElement;
		expect(root).not.toBeNull();
		expect(root.hasAttribute("data-settings-page")).toBe(true);
		expect(getByText("复制设置文字")).toBeTruthy();
	});
});
