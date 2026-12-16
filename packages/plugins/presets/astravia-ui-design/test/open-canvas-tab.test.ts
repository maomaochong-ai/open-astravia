import type { PluginActivityTabTargetOptions, PluginOpenActivityTabOptions, PluginUiApi } from "@astravia-org/plugin-sdk";
import { describe, expect, it } from "vitest";
import { openCanvasTab } from "../src/canvas/open-canvas-tab";

/** 没带 cwd 的请求落到宿主当前项目。 */
const ACTIVE_PROJECT = "<active>";

/**
 * 假宿主活动面板：按项目记标签栏上有哪些标签卡、选中哪张、面板宽度，以及打开请求是替哪个会话发的。
 * 上栏（visibleTabs）只由 setActivityTabVisible 定，打开（selected）是「用户此刻要看它」。
 * 宽度按标签卡记，`setActivityPanelWidth` 改的是整块面板宽度，单独记一份看有没有被动过。
 */
function fakeActivityPanel() {
	const projects = new Map<
		string,
		{ visibleTabs: Set<string>; selected: string | null; tabWidth: PluginOpenActivityTabOptions["width"] | null; requestedBy: string | null }
	>();
	const panel = { panelWidth: null as unknown };
	const project = (cwd?: string) => {
		const key = cwd ?? ACTIVE_PROJECT;
		let entry = projects.get(key);
		if (!entry) {
			entry = { visibleTabs: new Set(), selected: null, tabWidth: null, requestedBy: null };
			projects.set(key, entry);
		}
		return entry;
	};
	const ui = {
		openActivityTab(tabId: string, options?: PluginOpenActivityTabOptions) {
			const entry = project(options?.cwd);
			entry.selected = tabId;
			entry.tabWidth = options?.width ?? null;
			entry.requestedBy = options?.sessionId ?? null;
		},
		setActivityTabVisible(tabId: string, visible: boolean, options?: PluginActivityTabTargetOptions) {
			const entry = project(options?.cwd);
			if (visible) entry.visibleTabs.add(tabId);
			else entry.visibleTabs.delete(tabId);
		},
		setActivityPanelWidth(width: unknown) {
			panel.panelWidth = width;
		},
	} as unknown as PluginUiApi;
	return {
		ui,
		panel,
		projectState: (cwd?: string) => {
			const entry = projects.get(cwd ?? ACTIVE_PROJECT);
			return entry ? { ...entry, visibleTabs: [...entry.visibleTabs] } : null;
		},
		projectKeys: () => [...projects.keys()],
	};
}

describe("openCanvasTab", () => {
	// 宽度按标签卡记：画布注册时声明默认拉满，这里不能再改面板宽度，否则会冲掉用户在画布上拖出的宽度。
	it("只翻开画布，不改面板宽度", () => {
		const host = fakeActivityPanel();
		openCanvasTab(host.ui);
		expect(host.projectState()).toStrictEqual({ visibleTabs: [], selected: "canvas", tabWidth: "max", requestedBy: null });
		expect(host.projectKeys()).toEqual([ACTIVE_PROJECT]);
		expect(host.panel.panelWidth).toBeNull();
	});

	it("带上会话 cwd 时按该会话的面板打开", () => {
		const host = fakeActivityPanel();
		openCanvasTab(host.ui, "/repo");
		expect(host.projectState("/repo")).toStrictEqual({
			visibleTabs: [],
			selected: "canvas",
			tabWidth: "max",
			requestedBy: null,
		});
		// 只动 /repo 的标签栏，不落到当前项目上。
		expect(host.projectKeys()).toEqual(["/repo"]);
	});

	// 工具在后台会话里建好设计时，打开请求要带上会话，宿主才能只上栏、不在用户眼前打开。
	it("工具替会话打开时带上会话 id", () => {
		const host = fakeActivityPanel();
		openCanvasTab(host.ui, { cwd: "/repo", sessionId: "session-b" });
		expect(host.projectState("/repo")).toStrictEqual({
			visibleTabs: [],
			selected: "canvas",
			tabWidth: "max",
			requestedBy: "session-b",
		});
		expect(host.projectKeys()).toEqual(["/repo"]);
	});
});
