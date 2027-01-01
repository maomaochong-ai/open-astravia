// @vitest-environment jsdom

import { activityPanelOpenAtom } from "@shared/store/atoms";
import { createStore, Provider } from "jotai";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ActivityTabDefinition, ActivityTabMeta } from "../registry/types";
import { useActivityPanelModel } from "./useActivityPanelModel";

const definitions: ActivityTabDefinition[] = [
	{
		id: "file",
		source: "builtin",
		removable: false,
		useMeta: () => ({ label: "Files" }),
		component: () => null,
	},
	{
		id: "todo",
		source: "builtin",
		useMeta: () => ({ label: "Todo" }),
		component: () => null,
	},
];

const metaById = new Map<string, ActivityTabMeta | null>([
	["file", { label: "Files" }],
	["todo", { label: "Todo" }],
]);

describe("useActivityPanelModel actions identity", () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		window.localStorage.clear();
		Object.defineProperty(window, "innerWidth", { configurable: true, value: 1600, writable: true });
		(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		container = document.createElement("div");
		document.body.append(container);
	});

	afterEach(() => {
		act(() => root?.unmount());
		container.remove();
	});

	it("keeps actions stable across docked tab switches and closes the latest active tab", () => {
		const store = createStore();
		store.set(activityPanelOpenAtom, true);
		const latest: { current: ReturnType<typeof useActivityPanelModel> | null } = { current: null };
		function Probe(): null {
			latest.current = useActivityPanelModel({
				cwd: null,
				workspaceId: "workspace-1",
				definitions,
				metaById,
			});
			return null;
		}

		act(() => {
			root = createRoot(container);
			root.render(createElement(Provider, { store }, createElement(Probe)));
		});
		const initialActions = latest.current?.actions;
		expect(latest.current?.model.activeTab).toBe("file");
		expect(latest.current?.model.tabItems.map((item) => item.key)).toEqual(["file", "todo"]);

		act(() => initialActions?.onTabChange("todo"));
		expect(latest.current?.model.activeTab).toBe("todo");
		expect(latest.current?.actions).toBe(initialActions);

		// closeTabs 必须看到切换后的 activeTab，否则会把用户当前标签留着、乱切回 file。
		act(() => latest.current?.actions.onRemoveTab("todo"));
		expect(latest.current?.model.activeTab).toBe("file");
		expect(latest.current?.model.tabItems.map((item) => item.key)).toEqual(["file"]);
	});
});
