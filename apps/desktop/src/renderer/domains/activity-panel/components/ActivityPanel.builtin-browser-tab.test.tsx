// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	activityPanelOpenAtom,
	activityPanelTabByProjectAtom,
	attachedPluginTabsAtom,
} from "@shared/store/atoms";
import { createActivityWorkspace } from "@shared/workspace/activity-workspace";
import { ActivityPanel } from "./ActivityPanel";

// t 直接回显键名，断言就能盯住 key 本身而不是某一条译文。
vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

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

// <webview> 在 jsdom 里不存在，浏览器面板的 IPC/webview 装配不是本用例的目标。
vi.mock("./BrowserPanel", () => ({
	BrowserPanel: () => <div>browser body</div>,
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

const workspace = createActivityWorkspace("/tmp/builtin-tab-workspace", "/tmp/builtin-tab-workspace", []);

function renderPanel() {
	const store = createStore();
	store.set(activityPanelOpenAtom, true);
	render(
		<Provider store={store}>
			<ActivityPanel workspace={workspace} pluginScenario="conversation" />
		</Provider>,
	);
	return store;
}

function openTabPicker(): void {
	const trigger = screen.getByTitle("tabPicker.menu");
	fireEvent.click(trigger);
}

describe("activity panel builtin browser tab", () => {
	it("keeps the browser on the bar without spawning a guest until it is used", () => {
		renderPanel();

		// 0.6.5 起页签常驻：面板一打开就有它，但没激活也没地址时不建 webview。
		expect(screen.queryAllByText("browser.tab")).toHaveLength(1);
		expect(screen.queryByText("browser body")).toBeNull();
	});

	// 点击页签切到浏览器的路由由 TabBar / useActivityPanelModel 的既有用例覆盖；
	// 本文件只锁「常驻但不多建 guest」这一条新行为。


});
