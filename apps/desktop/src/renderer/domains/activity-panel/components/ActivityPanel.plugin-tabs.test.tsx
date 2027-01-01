// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	activityPanelOpenAtom,
	activityPanelTabByProjectAtom,
	floatingActivityTabsByProjectAtom,
	hiddenActivityTabsAtom,
	pluginActivityTabsAtom,
	type RegisteredActivityTab,
} from "@shared/store/atoms";
import { createActivityWorkspace } from "@shared/workspace/activity-workspace";
import { DOCKED_CONTENT_FALLBACK_MS } from "../hooks/useDockedContentReady";
import { ActivityPanel } from "./ActivityPanel";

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

// The file tab owns a live fs watcher; this suite only cares about tab resolution.
vi.mock("./file-tab/FileTabContent", () => ({
	FileTabContent: () => <div>file body</div>,
}));

class NoopResizeObserver {
	observe(): void {}
	unobserve(): void {}
	disconnect(): void {}
}

beforeEach(() => {
	vi.stubGlobal("ResizeObserver", NoopResizeObserver);
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

function pluginTab(): RegisteredActivityTab {
	return {
		pluginId: "demo",
		pluginName: "Demo",
		tabId: "panel",
		label: "Demo panel",
		component: () => <div>demo body</div>,
		scope_use: ["conversation"],
	};
}

const workspace = createActivityWorkspace("agent-team:workspace", "/tmp/team-cwd", ["member-runtime"]);

/** 标签栏行里的页签（排除隐藏测量层）。 */
function barTab(tabKey: string): Element | null {
	return document.querySelector(`[role="tablist"] [data-tabkey="${tabKey}"]`);
}

function renderPanel(scenario: "conversation" | undefined, open = true) {
	const store = createStore();
	store.set(activityPanelOpenAtom, open);
	store.set(pluginActivityTabsAtom, [pluginTab()]);
	render(
		<Provider store={store}>
			<ActivityPanel
				workspace={workspace}
				{...(scenario ? { pluginScenario: scenario } : {})}
			/>
		</Provider>,
	);
	return store;
}

describe("activity panel tab menu", () => {
	it("restores the browser from the tab menu", async () => {
		const store = createStore();
		store.set(activityPanelOpenAtom, true);
		store.set(hiddenActivityTabsAtom, new Map([[workspace.id, ["browser"]]]));
		render(
			<Provider store={store}>
				<ActivityPanel workspace={workspace} pluginScenario="conversation" />
			</Provider>,
		);
		expect(document.querySelector('[data-tabkey="file"]')).toBeTruthy();
		const menu = screen.getByRole("button", { name: /tabPicker.menu|标签页菜单|Tab menu/i });
		fireEvent.keyDown(menu, { key: "Enter" });
		fireEvent.click(await screen.findByRole("menuitem", { name: /browser|浏览器/i }));
		expect(document.querySelector('[data-tabkey="browser"]')).toBeTruthy();
		expect(store.get(hiddenActivityTabsAtom).get(workspace.id) ?? []).toEqual([]);
	});
});

describe("pinned plugin tabs", () => {
	// Git 页签就是这样：注册时 initiallyVisible: false，能否上栏完全由 useMeta 的 `pinned`
	// 按当前目录一帧一判。若 pin 只当成声明字段读，它永远不会自己上栏，用户得先点「+」。
	function renderPinned() {
		const store = createStore();
		store.set(activityPanelOpenAtom, true);
		store.set(pluginActivityTabsAtom, [{ ...pluginTab(), initiallyVisible: false, useMeta: () => ({ pinned: true }) }]);
		render(
			<Provider store={store}>
				<ActivityPanel workspace={workspace} pluginScenario="conversation" />
			</Provider>,
		);
	}

	it("puts a pinned plugin tab on the bar without an attach record", () => {
		renderPinned();
		expect(screen.queryByText("Demo panel")).not.toBeNull();
	});

	it("keeps an unpinned plugin tab off the bar until it is attached", () => {
		renderPanel("conversation");
		// 同一个 tab，取消 pin 后回到「+」可添加池：列上只有内置页签。
		expect(document.querySelector('[role="tablist"] [data-tabkey="file"]')).not.toBeNull();
		expect(document.querySelector('[role="tablist"] [data-tabkey="plugin:demo:panel"]')).toBeNull();
	});
});

describe("activity panel plugin tabs outside the ordinary conversation host", () => {
	// A Team session never drives the global scenario atom, so the host must hand the
	// panel its own scenario; without it plugin contributions fail closed and the bar
	// collapses to the builtin tabs only.
	it("puts a registered plugin tab on the bar when the host supplies its scenario", () => {
		renderPanel("conversation");
		expect(screen.queryByText("Demo panel")).not.toBeNull();
	});

	it("keeps plugin tabs off the bar when the host supplies no scenario", () => {
		renderPanel(undefined);
		expect(screen.queryByText("Demo panel")).toBeNull();
	});

	it("does not mount the docked tab bar or docked content while closed", () => {
		vi.useFakeTimers();
		const store = renderPanel("conversation", false);

		expect(screen.queryByText("Demo panel")).toBeNull();
		expect(screen.queryByText("file body")).toBeNull();

		// 打开的那一帧只挂壳与标签栏；内容等滑出过渡结束（或兜底计时）再挂，
		// 免得首次挂载的长任务把 width 过渡卡在半路。
		act(() => store.set(activityPanelOpenAtom, true));
		expect(screen.queryByText("Demo panel")).not.toBeNull();
		expect(screen.queryByText("file body")).toBeNull();

		act(() => vi.advanceTimersByTime(DOCKED_CONTENT_FALLBACK_MS));
		expect(screen.queryByText("file body")).not.toBeNull();
		vi.useRealTimers();
	});

	it("mounts docked content once the surface finishes sliding in", () => {
		vi.useFakeTimers();
		const store = renderPanel("conversation", false);
		act(() => store.set(activityPanelOpenAtom, true));
		expect(screen.queryByText("file body")).toBeNull();

		const aside = document.querySelector("aside");
		expect(aside).not.toBeNull();
		// 等的是表面层的 transform 过渡：外壳宽度瞬间吸附，动画在合成层上。
		const surface = aside?.querySelector<HTMLDivElement>(":scope > div");
		expect(surface?.style.transform).toBe("none");
		expect(surface?.hasAttribute("inert")).toBe(false);
		const event = new Event("transitionend", { bubbles: true });
		Object.defineProperty(event, "propertyName", { value: "transform" });
		act(() => {
			surface?.dispatchEvent(event);
		});
		expect(screen.queryByText("file body")).not.toBeNull();
		vi.useRealTimers();
	});

	it("mounts docked content immediately when the panel is already open on first render", () => {
		renderPanel("conversation", true);
		expect(screen.queryByText("file body")).not.toBeNull();
	});

	it("falls back to a builtin tab when plugin tabs are disabled but a plugin tab was remembered", () => {
		const store = createStore();
		store.set(activityPanelOpenAtom, true);
		store.set(pluginActivityTabsAtom, [pluginTab()]);
		store.set(activityPanelTabByProjectAtom, new Map([[workspace.id, "plugin:demo:panel"]]));
		render(
			<Provider store={store}>
				<ActivityPanel workspace={workspace} enablePluginTabs={false} />
			</Provider>,
		);

		const selected = screen.getByRole("tab", { selected: true });
		expect(selected.parentElement?.dataset.tabkey).toBe("file");
		expect(selected.getAttribute("aria-selected")).toBe("true");
		expect(screen.queryByText("file body")).not.toBeNull();
		expect(barTab("plugin:demo:panel")).toBeNull();
	});

	it("keeps floating tab content mounted while the docked panel is closed", () => {
		const store = createStore();
		store.set(activityPanelOpenAtom, false);
		store.set(floatingActivityTabsByProjectAtom, new Map([
			[
				workspace.id,
				[{ key: "file", x: 20, y: 20, width: 480, height: 360, zIndex: 1 }],
			],
		]));

		render(
			<Provider store={store}>
				<ActivityPanel workspace={workspace} pluginScenario="conversation" />
			</Provider>,
		);

		expect(screen.queryByText("file body")).not.toBeNull();
	});
});
