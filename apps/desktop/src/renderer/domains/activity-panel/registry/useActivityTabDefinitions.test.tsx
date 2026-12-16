// @vitest-environment jsdom

import {
	filePreviewTabsByWorkspaceAtom,
	pluginActivityTabsAtom,
	type RegisteredActivityTab,
} from "@shared/store/atoms";
import { act, cleanup, renderHook } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { useActivityTabDefinitions } from "./useActivityTabDefinitions";

/**
 * 标签栏的折叠层用 definition **对象身份**做 React key（见 ActivityTabMetaHost）。
 * 每次渲染都新建 definition，就等于每次换 key：整排标签卸载重挂，用户看到的是标签栏
 * 一直在跳。这里锁住「依赖数组失效、但插件标签本身没变时，仍复用同一个对象」。
 */

const PLUGIN_TAB: RegisteredActivityTab = {
	pluginId: "demo-plugin",
	pluginName: "Demo",
	tabId: "board",
	label: "Board",
	component: () => null,
	scope_use: ["project"],
};

function wrapper(store: ReturnType<typeof createStore>) {
	return ({ children }: { children: ReactNode }): JSX.Element => <Provider store={store}>{children}</Provider>;
}

afterEach(() => cleanup());

describe("useActivityTabDefinitions 引用稳定性", () => {
	it("依赖变化但插件标签没变时，仍复用同一个 definition 对象", () => {
		const store = createStore();
		store.set(pluginActivityTabsAtom, [PLUGIN_TAB]);

		// scenario 变化会让 useMemo 的依赖失效并重跑；插件标签本身没变，
		// 所以产出的 definition 必须还是同一个对象。
		const { result, rerender } = renderHook(
			({ scenario }: { scenario: "project" | "conversation" }) =>
				useActivityTabDefinitions({ pluginScenario: scenario }),
			{ wrapper: wrapper(store), initialProps: { scenario: "project" as const } },
		);

		const first = result.current.find((definition) => definition.id === "plugin:demo-plugin:board");
		expect(first).toBeDefined();

		rerender({ scenario: "conversation" });
		rerender({ scenario: "project" });

		const after = result.current.find((definition) => definition.id === "plugin:demo-plugin:board");
		expect(after).toBe(first);
	});

	it("打开另一个文件预览标签时，已有预览标签的 definition 对象保持不变", () => {
		const store = createStore();
		store.set(filePreviewTabsByWorkspaceAtom, new Map([["ws", [{ path: "/repo/a.ts", name: "a.ts" }]]]));
		const { result } = renderHook(() => useActivityTabDefinitions({ workspaceId: "ws" }), {
			wrapper: wrapper(store),
		});
		const first = result.current.find((definition) => definition.id === "file-preview:/repo/a.ts");
		expect(first).toBeDefined();

		act(() => {
			store.set(
				filePreviewTabsByWorkspaceAtom,
				new Map([["ws", [{ path: "/repo/a.ts", name: "a.ts" }, { path: "/repo/b.ts", name: "b.ts" }]]]),
			);
		});

		const after = result.current.find((definition) => definition.id === "file-preview:/repo/a.ts");
		expect(after).toBe(first);
		expect(result.current.find((definition) => definition.id === "file-preview:/repo/b.ts")).toBeDefined();
	});
});
