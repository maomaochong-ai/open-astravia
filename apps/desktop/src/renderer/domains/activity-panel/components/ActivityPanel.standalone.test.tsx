// @vitest-environment jsdom

import { explicitTabVisibility } from "@shared/lib/tab-visibility";
import {
	activityPanelOpenAtom,
	activityPanelPreviewAvailableAtom,
	attachedPluginTabsAtom,
	hiddenActivityTabsAtom,
	openOrRestoreActivityTabAtom,
	pluginActivityTabsAtom,
} from "@shared/store/atoms";
import { enterStandaloneModeAtom, exitStandaloneModeAtom } from "@shared/store/activity-standalone-actions";
import {
	standaloneActivityByScopeAtom,
	standaloneActivityHostAtom,
	standaloneActivityViewAtom,
	standaloneAddableTabsAtom,
	standaloneStateByScopeAtom,
} from "@shared/store/standalone-activity-atoms";
import { createActivityWorkspace } from "@shared/workspace/activity-workspace";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createStore, Provider } from "jotai";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ActivityPanel } from "./ActivityPanel";
import { StandaloneTabs } from "./StandaloneTabs";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("motion/react", () => {
	const motion = new Proxy(
		{},
		{
			get:
				() =>
				({ children }: { children: ReactNode }) => <div>{children}</div>,
		},
	);
	return {
		AnimatePresence: ({ children }: { children: ReactNode }) => children,
		LayoutGroup: ({ children }: { children: ReactNode }) => children,
		motion,
		useReducedMotion: () => true,
	};
});
vi.mock("./file-tab/FileTabContent", () => ({ FileTabContent: () => <div>file body</div> }));

class NoopResizeObserver {
	observe(): void {}
	unobserve(): void {}
	disconnect(): void {}
}

const PROJECT = "/work/project";
const workspace = createActivityWorkspace(PROJECT, PROJECT, ["runtime-1"]);

beforeEach(() => vi.stubGlobal("ResizeObserver", NoopResizeObserver));
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

function setup(scope: string | null = "session-a") {
	const store = createStore();
	store.set(activityPanelOpenAtom, true);
	render(
		<Provider store={store}>
			<header>
				<StandaloneTabs sessionTitle="title" />
			</header>
			<ActivityPanel workspace={workspace} pluginScenario="project" standaloneScope={scope} />
		</Provider>,
	);
	return store;
}

const stage = () => document.querySelector<HTMLElement>("[data-activity-standalone-stage]");
const dock = () => document.querySelector<HTMLElement>("[data-activity-panel-dock]") as HTMLElement;
const header = () => within(screen.getByRole("banner"));

describe("activity panel standalone mode", () => {
	it("moves the docked tab content into the standalone stage and back without remounting it", async () => {
		const store = setup();
		const dockedContent = await screen.findByText("file body");
		expect(dock().contains(dockedContent)).toBe(true);

		act(() => store.set(enterStandaloneModeAtom, "file"));
		expect(stage()?.className).not.toBe("hidden");
		expect(stage()?.contains(dockedContent)).toBe(true);
		expect(header().getByRole("tab", { selected: true }).parentElement?.dataset.tabkey).toBe("file");
		// 独立模式下右侧停靠面板收掉。
		expect(dock().dataset.activityPanelDock).toBe("closed");

		// 切回会话标签：舞台藏起但不卸载内容，保留布局避免切回来时整块重排。
		act(() => store.set(enterStandaloneModeAtom, "file"));
		const sessionTab = header().getAllByRole("tab")[0] as HTMLElement;
		act(() => sessionTab.click());
		expect(stage()?.classList.contains("hidden")).toBe(false);
		expect(stage()?.classList.contains("invisible")).toBe(true);
		expect(stage()?.hasAttribute("inert")).toBe(true);
		expect(stage()?.contains(dockedContent)).toBe(true);

		act(() => store.set(exitStandaloneModeAtom));
		expect(header().queryAllByRole("tab")).toEqual([]);
		expect(dock().contains(dockedContent)).toBe(true);
	});

	it("adds a hidden builtin tab in standalone mode and removes its hidden record", () => {
		const store = setup();
		act(() => store.set(hiddenActivityTabsAtom, new Map([[PROJECT, ["browser"]]])));
		act(() => store.set(enterStandaloneModeAtom, "file"));
		expect(store.get(standaloneAddableTabsAtom).map((tab) => tab.key)).toContain("browser");

		act(() => store.set(openOrRestoreActivityTabAtom, { workspaceId: PROJECT, key: "browser" }));

		expect(store.get(hiddenActivityTabsAtom).get(PROJECT) ?? []).not.toContain("browser");
		expect(explicitTabVisibility(store.get(attachedPluginTabsAtom).get(PROJECT) ?? [], "browser")).toBe(true);
		expect(store.get(standaloneActivityViewAtom).tabs.map((tab) => tab.key)).toContain("browser");
		expect(store.get(standaloneActivityViewAtom).active).toBe("browser");
		expect(header().getByRole("tab", { selected: true }).parentElement?.dataset.tabkey).toBe("browser");
	});

	it("adds a hidden builtin tab from the standalone plus menu", async () => {
		const user = userEvent.setup();
		const store = setup();
		act(() => store.set(hiddenActivityTabsAtom, new Map([[PROJECT, ["browser"]]])));
		act(() => store.set(enterStandaloneModeAtom, "file"));
		expect(header().getByRole("button", { name: "standalone.add" })).toBeTruthy();

		await user.click(header().getByRole("button", { name: "standalone.add" }));
		await user.click(await screen.findByRole("menuitem", { name: /browser/i }));

		expect(store.get(standaloneActivityViewAtom).tabs.map((tab) => tab.key)).toContain("browser");
		expect(header().getByRole("tab", { selected: true }).parentElement?.dataset.tabkey).toBe("browser");
	});

	it("adds an initially hidden plugin tab in standalone mode", async () => {
		const store = setup();
		store.set(pluginActivityTabsAtom, [
			{
				pluginId: "demo",
				pluginName: "Demo",
				tabId: "panel",
				label: "Demo panel",
				component: () => <div>demo body</div>,
				scope_use: ["project"],
				initiallyVisible: false,
			},
		]);
		act(() => store.set(enterStandaloneModeAtom, "file"));
		expect(store.get(standaloneActivityViewAtom).tabs.map((tab) => tab.key)).not.toContain("plugin:demo:panel");

		act(() => store.set(openOrRestoreActivityTabAtom, { workspaceId: PROJECT, key: "plugin:demo:panel" }));

		expect(explicitTabVisibility(store.get(attachedPluginTabsAtom).get(PROJECT) ?? [], "demo:panel")).toBe(true);
		expect(store.get(standaloneActivityViewAtom).tabs.map((tab) => tab.key)).toContain("plugin:demo:panel");
		expect(store.get(standaloneActivityViewAtom).active).toBe("plugin:demo:panel");
		expect(header().getByRole("tab", { selected: true }).parentElement?.dataset.tabkey).toBe("plugin:demo:panel");
		const body = await screen.findByText("demo body");
		expect(stage()?.contains(body)).toBe(true);
	});

	it("opens the split-style tab context menu in standalone mode and closes other tabs", () => {
		const store = setup();
		act(() => store.set(enterStandaloneModeAtom, "file"));
		act(() => store.set(openOrRestoreActivityTabAtom, { workspaceId: PROJECT, key: "browser" }));
		expect(store.get(standaloneActivityViewAtom).tabs.map((tab) => tab.key)).toEqual(["file", "browser"]);

		const fileTab = document.querySelector<HTMLElement>('[data-tabkey="file"]');
		expect(fileTab).toBeTruthy();
		fireEvent.contextMenu(fileTab as HTMLElement, { clientX: 24, clientY: 24 });
		fireEvent.click(screen.getByRole("menuitem", { name: "tabPicker.closeOthers" }));

		expect(store.get(standaloneActivityViewAtom).tabs.map((tab) => tab.key)).toEqual(["file"]);
	});

	it("reports the file preview available in standalone regardless of the dock width", () => {
		const store = setup();
		expect(store.get(activityPanelPreviewAvailableAtom)).toBe(false);
		act(() => store.set(enterStandaloneModeAtom, "file"));
		expect(store.get(activityPanelPreviewAvailableAtom)).toBe(true);
	});

	it("keeps the visible session host when an older kept-alive panel updates or unmounts", () => {
		const store = createStore();
		store.set(activityPanelOpenAtom, true);
		const workspaceA = createActivityWorkspace("/work/a", "/work/a", ["runtime-a"]);
		const workspaceB = createActivityWorkspace("/work/b", "/work/b", ["runtime-b"]);
		store.set(
			standaloneActivityByScopeAtom,
			new Map([
				["session-a", { enabled: true, keys: ["file" as const], active: "file" as const }],
				["session-b", { enabled: true, keys: ["file" as const], active: "file" as const }],
			]),
		);
		const oldPage = render(
			<Provider store={store}>
				<ActivityPanel workspace={workspaceA} pluginScenario="project" standaloneScope="session-a" />
			</Provider>,
		);
		render(
			<Provider store={store}>
				<header>
					<StandaloneTabs sessionTitle="title" />
				</header>
				<ActivityPanel workspace={workspaceB} pluginScenario="project" standaloneScope="session-b" />
			</Provider>,
		);
		expect(store.get(standaloneActivityHostAtom)?.scope).toBe("session-b");

		// 旧页面因插件/隐藏标签变化重新渲染：不能抢走当前页面的 host。
		act(() => store.set(hiddenActivityTabsAtom, new Map([["/work/a", ["browser"]]])));
		expect(store.get(standaloneActivityHostAtom)?.scope).toBe("session-b");

		// 点击会话标签改的是当前会话的布局，当前页面的舞台随之隐藏。
		const sessionTab = header().getAllByRole("tab")[0] as HTMLElement;
		act(() => sessionTab.click());
		expect(store.get(standaloneStateByScopeAtom)("session-b").active).toBeNull();
		expect(store.get(standaloneStateByScopeAtom)("session-a").active).toBe("file");

		// 旧页面卸载不清空新页面的 host。
		oldPage.unmount();
		expect(store.get(standaloneActivityHostAtom)?.scope).toBe("session-b");
		expect(store.get(standaloneActivityViewAtom).enabled).toBe(true);
	});

	it("shows a plugin tab opened from the standalone tab bar", async () => {
		const store = setup();
		store.set(pluginActivityTabsAtom, [
			{
				pluginId: "demo",
				pluginName: "Demo",
				tabId: "panel",
				label: "Demo panel",
				component: () => <div>demo body</div>,
				scope_use: ["project"],
			},
		]);
		act(() => store.set(enterStandaloneModeAtom, "file"));
		// 插件 tab 上栏后可从顶栏添加菜单加入并成为前台。
		act(() => store.set(enterStandaloneModeAtom, "plugin:demo:panel"));
		const body = await screen.findByText("demo body");
		expect(stage()?.contains(body)).toBe(true);
	});
});
