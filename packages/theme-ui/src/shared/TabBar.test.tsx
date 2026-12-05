// @vitest-environment jsdom

import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TabBar, type TabBarItem } from "./TabBar";

/**
 * 面板每次渲染都会重建 `metaById`，从而给 TabBar 换一份新的 `items` 数组。
 * 若溢出测量跟着 props 引用重跑，它会在没有尺寸变化时也拆装 ResizeObserver
 * 并强制同步布局——页签栏看起来一直在抖。这里锁住「重新挂载与 observe 次数不随
 * 父级重渲染增长」，同时锁住「key 序列真的变了要重新测量」。
 */
class CountingResizeObserver {
	static instances = 0;
	static observed = 0;
	constructor(_callback: ResizeObserverCallback) {
		CountingResizeObserver.instances += 1;
	}
	observe(): void {
		CountingResizeObserver.observed += 1;
	}
	unobserve(): void {}
	disconnect(): void {}
}

type Key = "file" | "browser";

const ITEMS: TabBarItem<Key>[] = [
	{ key: "file", label: "文件" },
	{ key: "browser", label: "浏览器" },
];

let container: HTMLDivElement;
let root: Root | undefined;

beforeEach(() => {
	CountingResizeObserver.instances = 0;
	CountingResizeObserver.observed = 0;
	vi.stubGlobal("ResizeObserver", CountingResizeObserver);
	// jsdom 不做布局：给测量层和行一个固定宽度，让 recompute 能算出确定结果。
	Object.defineProperty(HTMLElement.prototype, "clientWidth", {
		configurable: true,
		get() {
			return 800;
		},
	});
	Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
		configurable: true,
		get() {
			return 80;
		},
	});
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
});

afterEach(() => {
	act(() => root?.unmount());
	root = undefined;
	container.remove();
	vi.unstubAllGlobals();
	Reflect.deleteProperty(HTMLElement.prototype, "clientWidth");
	Reflect.deleteProperty(HTMLElement.prototype, "offsetWidth");
});

describe("TabBar 响应式收纳", () => {
	it("父级重渲染换新 items 数组时不重建 ResizeObserver", () => {
		const onOverflowChange = vi.fn();

		function Host(): JSX.Element {
			const [, setTick] = useState(0);
			return createElement(
				"div",
				null,
				createElement(TabBar<Key>, {
					// 每次渲染都是新数组、新对象，模拟面板重建 metaById 后的结果。
					items: ITEMS.map((item) => ({ ...item })),
					value: "file",
					onChange: () => {},
					onOverflowChange,
				}),
				createElement("button", {
					type: "button",
					"data-rerender": "",
					onClick: () => setTick((tick) => tick + 1),
				}),
			);
		}

		act(() => root?.render(createElement(Host)));
		// 挂载阶段允许 React 清理重建一次；关键是后续父级重渲染不得再增。
		const instancesAfterMount = CountingResizeObserver.instances;
		const observedAfterMount = CountingResizeObserver.observed;

		// 连点 5 次：每次父级都换一份新的 items。
		const button = container.querySelector('[data-rerender]') as HTMLButtonElement;
		for (let i = 0; i < 5; i += 1) act(() => button.click());

		expect(CountingResizeObserver.instances).toBe(instancesAfterMount);
		expect(CountingResizeObserver.observed).toBe(observedAfterMount);
	});

	it("页签 key 序列变化时仍会重新测量", () => {
		const onOverflowChange = vi.fn();
		const renderWith = (items: TabBarItem<Key>[]): void => {
			act(() =>
				root?.render(
					createElement(TabBar<Key>, {
						items,
						value: "file",
						onChange: () => {},
						onOverflowChange,
					}),
				),
			);
		};

		renderWith([{ key: "file", label: "文件" }]);
		const instancesAfterFirst = CountingResizeObserver.instances;

		// 序列变了必须重新量一次；容器没换就不该重建 ResizeObserver。
		const widthReads = vi.fn();
		Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
			configurable: true,
			get() {
				widthReads();
				return 80;
			},
		});

		renderWith(ITEMS);

		expect(widthReads).toHaveBeenCalled();
		expect(CountingResizeObserver.instances).toBe(instancesAfterFirst);
	});
});
