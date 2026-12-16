// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { useLayoutEffect } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { pageHeaderImmersiveAtom, pageHeaderTitleHiddenAtom } from "@shared/store/atoms";
import { usePageHeaderImmersive, usePageHeaderTitleHidden } from "./usePageHeaderChrome";

afterEach(cleanup);

describe("usePageHeaderChrome", () => {
	it("在首帧布局阶段隐藏顶栏标题，卸载时复位", () => {
		const store = createStore();
		let hiddenInLayout: boolean | undefined;

		// 兄弟节点按挂载顺序跑 layout effect：Hider 在前，Probe 在布局阶段就能读到结果。
		// 若 Hook 误用普通 effect，这里会读到 false，页面内标题会与顶栏标题同帧闪现。
		function Hider(): null {
			usePageHeaderTitleHidden();
			return null;
		}
		function Probe(): null {
			useLayoutEffect(() => {
				hiddenInLayout = store.get(pageHeaderTitleHiddenAtom);
			}, [store]);
			return null;
		}

		const { unmount } = render(
			<Provider store={store}>
				<Hider />
				<Probe />
			</Provider>,
		);

		expect(hiddenInLayout).toBe(true);
		expect(store.get(pageHeaderTitleHiddenAtom)).toBe(true);
		expect(store.get(pageHeaderImmersiveAtom)).toBe(false);

		unmount();
		expect(store.get(pageHeaderTitleHiddenAtom)).toBe(false);
	});

	it("在首帧布局阶段切换为沉浸式页头，卸载时复位", () => {
		const store = createStore();
		let immersiveInLayout: boolean | undefined;

		function Immersive(): null {
			usePageHeaderImmersive();
			return null;
		}
		function Probe(): null {
			useLayoutEffect(() => {
				immersiveInLayout = store.get(pageHeaderImmersiveAtom);
			}, [store]);
			return null;
		}

		const { unmount } = render(
			<Provider store={store}>
				<Immersive />
				<Probe />
			</Provider>,
		);

		expect(immersiveInLayout).toBe(true);
		expect(store.get(pageHeaderImmersiveAtom)).toBe(true);
		expect(store.get(pageHeaderTitleHiddenAtom)).toBe(false);

		unmount();
		expect(store.get(pageHeaderImmersiveAtom)).toBe(false);
	});
});
