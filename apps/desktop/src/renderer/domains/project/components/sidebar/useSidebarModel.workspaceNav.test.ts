// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { toWorkspaceNavItem } from "./useSidebarModel";

const CATALOG: Record<string, string> = {
	"%gallery.nav.label%": "设计",
	"%gallery.nav.description%": "所有带设计稿的项目",
	"%plugin.name%": "Astravia UI Design",
};

function resolveText(raw: string): string {
	return CATALOG[raw] ?? raw;
}

describe("toWorkspaceNavItem", () => {
	it("resolves catalog placeholders in the label and hover description", () => {
		const item = toWorkspaceNavItem(
			{
				pluginId: "astravia-ui-design",
				pluginName: "%plugin.name%",
				viewId: "gallery",
				label: "%gallery.nav.label%",
				description: "%gallery.nav.description%",
			},
			resolveText,
			"/workspace/astravia-ui-design/gallery",
		);

		expect(item.label).toBe("设计");
		expect(item.title).toBe("设计 · 所有带设计稿的项目");
		expect(item.title).not.toContain("%");
	});

	it("resolves the plugin name fallback when the view has no description", () => {
		const item = toWorkspaceNavItem(
			{
				pluginId: "astravia-ui-design",
				pluginName: "%plugin.name%",
				viewId: "board",
				label: "%gallery.nav.label%",
			},
			resolveText,
			"/",
		);

		expect(item.title).toBe("设计 · Astravia UI Design");
	});
});
