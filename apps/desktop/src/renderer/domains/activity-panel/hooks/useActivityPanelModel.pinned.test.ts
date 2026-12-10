// @vitest-environment jsdom

import { activityPanelOpenAtom, attachedPluginTabsAtom } from "@shared/store/atoms";
import { createStore, Provider } from "jotai";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { ActivityTabDefinition, ActivityTabId, ActivityTabMeta } from "../registry/types";
import { useActivityPanelModel } from "./useActivityPanelModel";

const TAB_ID = "plugin:demo:panel";
const WORKSPACE_ID = "conversation:/repo";

function pluginDefinition(): ActivityTabDefinition {
	return {
		id: TAB_ID,
		order: 30,
		removable: true,
		source: "plugin",
		pluginId: "demo",
		pluginName: "Demo",
		initiallyVisible: false,
		useMeta: () => ({ label: "Changes" }),
		component: () => null,
	};
}

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
	window.localStorage.clear();
	(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
	container = document.createElement("div");
	document.body.append(container);
});

afterEach(() => {
	act(() => root?.unmount());
	container.remove();
	root = null;
});

function renderModel(pinned: boolean): {
	store: ReturnType<typeof createStore>;
	latest: { current: ReturnType<typeof useActivityPanelModel> | null };
} {
	const store = createStore();
	store.set(activityPanelOpenAtom, true);
	const latest: { current: ReturnType<typeof useActivityPanelModel> | null } = { current: null };
	const definitions = [pluginDefinition()];
	const metaById = new Map<ActivityTabId, ActivityTabMeta | null>([[TAB_ID, { label: "Changes", pinned }]]);

	function Probe() {
		latest.current = useActivityPanelModel({
			cwd: "/repo",
			workspaceId: WORKSPACE_ID,
			definitions,
			metaById,
		});
		return null;
	}

	act(() => {
		root = createRoot(container);
		root.render(createElement(Provider, { store }, createElement(Probe)));
	});
	return { store, latest };
}

/**
 * 固定上栏（Git 页签的 `pinned`）要一路走到标签栏：`initiallyVisible: false` 加没有
 * attach 记录也必须上栏，而且不提供减号；用户点「+」池以外没有任何其他入口。
 */
it("puts a pinned plugin tab on the bar without the remove affordance", () => {
	const { latest } = renderModel(true);
	const item = latest.current?.model.tabItems.find((tab) => tab.key === TAB_ID);

	expect(item).toBeDefined();
	expect(item?.removable).toBe(false);
	expect(latest.current?.model.availableTabs).toEqual([]);
});

// 可关闭性以解析结果为准：definition 上的 removable 对插件恒为 true，若 closeTabs 仍读它，
// 固定上栏的页签会被写进一条永远不生效的隐藏记录。
it("refuses to close a pinned tab", () => {
	const { store, latest } = renderModel(true);

	act(() => latest.current?.actions.onRemoveTab(TAB_ID));
	expect(store.get(attachedPluginTabsAtom).get(WORKSPACE_ID)).toBeUndefined();

	act(() => latest.current?.actions.onRemoveTab(TAB_ID));
	expect(latest.current?.model.tabItems.some((tab) => tab.key === TAB_ID)).toBe(true);
});

it("still lets the user remove the same tab when it is not pinned", () => {
	const { store, latest } = renderModel(false);
	// `initiallyVisible: false` 的页面得先被添加（等价于点「+」），才会出现在栏上。
	act(() => store.set(attachedPluginTabsAtom, new Map([[WORKSPACE_ID, ["demo:panel"]]])));
	expect(latest.current?.model.tabItems.find((tab) => tab.key === TAB_ID)?.removable).toBe(true);

	act(() => latest.current?.actions.onRemoveTab(TAB_ID));
	expect(store.get(attachedPluginTabsAtom).get(WORKSPACE_ID)).toEqual(["-demo:panel"]);
	expect(latest.current?.model.tabItems.some((tab) => tab.key === TAB_ID)).toBe(false);
});
