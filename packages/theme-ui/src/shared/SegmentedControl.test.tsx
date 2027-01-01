// @vitest-environment jsdom

import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SegmentedControl, type SegmentedControlItem } from "./SegmentedControl";

type Key = "board" | "hive" | "tasks";

const ITEMS: SegmentedControlItem<Key>[] = [
	{ key: "board", label: "留言板" },
	{ key: "hive", label: "蜂巢", count: 3 },
	{ key: "tasks", label: "任务", badge: 2 },
];

const BUTTON_WIDTH = 72;
const BUTTON_GAP = 4;
const PADDING_LEFT = 2;

let resizeCallbacks: ResizeObserverCallback[] = [];

class ResizeObserverStub {
	constructor(callback: ResizeObserverCallback) {
		resizeCallbacks.push(callback);
	}
	observe(): void {}
	disconnect(): void {}
	unobserve(): void {}
}

function buttonOffsetLeft(element: HTMLElement): number {
	const buttons = Array.from(element.parentElement?.children ?? []).filter(
		(child): child is HTMLElement => child.tagName === "BUTTON",
	);
	return PADDING_LEFT + buttons.indexOf(element) * (BUTTON_WIDTH + BUTTON_GAP);
}

function buttonWidth(element: HTMLElement): number {
	return element.tagName === "BUTTON" ? BUTTON_WIDTH : 0;
}

describe("SegmentedControl", () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		resizeCallbacks = [];
		vi.stubGlobal("ResizeObserver", ResizeObserverStub);
		vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(function (this: HTMLElement) {
			return buttonOffsetLeft(this);
		});
		vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
			return buttonWidth(this);
		});
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(() => {
		act(() => root.unmount());
		container.remove();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	function indicator(): HTMLElement | null {
		return container.querySelector<HTMLElement>("[data-segment-indicator]");
	}

	function buttons(): HTMLButtonElement[] {
		return Array.from(container.querySelectorAll<HTMLButtonElement>("button"));
	}

	it("places the indicator once at the active button without animating the first mount", () => {
		act(() => {
			root.render(
				createElement(SegmentedControl<Key>, {
					items: ITEMS,
					value: "board",
					onChange: vi.fn(),
				}),
			);
		});

		const box = indicator();
		expect(box).not.toBeNull();
		expect(box?.style.width).toBe(`${BUTTON_WIDTH}px`);
		expect(box?.style.transform).toBe(`translateX(${PADDING_LEFT}px)`);
		// 第一次量到位置时不能带 transition，否则胶囊会从左边飞进来。
		expect(box?.className).not.toContain("transition-[transform,width]");
		expect(box?.getAttribute("aria-hidden")).toBe("true");
	});

	it("moves the indicator to the newly selected segment with a CSS transition", () => {
		const onChange = vi.fn();

		function Harness(): JSX.Element {
			const [value, setValue] = useState<Key>("board");
			return createElement(SegmentedControl<Key>, {
				items: ITEMS,
				value,
				onChange: (next) => {
					onChange(next);
					setValue(next);
				},
			});
		}

		act(() => root.render(createElement(Harness)));

		const [, hiveButton] = buttons();
		if (!hiveButton) throw new Error("segment button not found");
		act(() => hiveButton.click());

		expect(onChange).toHaveBeenCalledWith("hive");
		expect(hiveButton.textContent).toContain("蜂巢");
		expect(hiveButton.className).toContain("text-foreground");
		expect(buttons()[0]?.className).toContain("text-muted-foreground");

		const box = indicator();
		expect(box?.style.transform).toBe(`translateX(${PADDING_LEFT + (BUTTON_WIDTH + BUTTON_GAP)}px)`);
		expect(box?.style.width).toBe(`${BUTTON_WIDTH}px`);
		expect(box?.className).toContain("transition-[transform,width]");
		expect(box?.className).toContain("motion-reduce:transition-none");
	});

	it("drops the transition while the container is being resized", () => {
		function Harness({ suppress }: { suppress: boolean }): JSX.Element {
			const [value, setValue] = useState<Key>("board");
			return createElement(SegmentedControl<Key>, {
				items: ITEMS,
				value,
				onChange: setValue,
				suppressLayoutAnimation: suppress,
			});
		}

		act(() => root.render(createElement(Harness, { suppress: false })));
		const [, hiveButton] = buttons();
		if (!hiveButton) throw new Error("segment button not found");
		act(() => hiveButton.click());
		expect(indicator()?.className).toContain("transition-[transform,width]");

		act(() => root.render(createElement(Harness, { suppress: true })));
		expect(indicator()?.className).not.toContain("transition-[transform,width]");
	});

	it("snaps to the new geometry without transitioning when the container resizes", () => {
		act(() => {
			root.render(
				createElement(SegmentedControl<Key>, {
					items: ITEMS,
					value: "board",
					onChange: vi.fn(),
				}),
			);
		});
		const [, hiveButton] = buttons();
		if (!hiveButton) throw new Error("segment button not found");
		act(() => hiveButton.click());

		// 容器变宽后按钮宽度变化：直接跟到位，不加滑动。
		vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(90);
		act(() => {
			for (const callback of resizeCallbacks) {
				callback([], {} as ResizeObserver);
			}
		});

		expect(indicator()?.style.width).toBe("90px");
		expect(indicator()?.className).not.toContain("transition-[transform,width]");
	});

	it("fills the container with equal-width segments when fill is enabled", () => {
		act(() => {
			root.render(
				createElement(SegmentedControl<Key>, {
					items: ITEMS,
					value: "board",
					onChange: vi.fn(),
					fill: true,
					className: "rounded-full",
				}),
			);
		});
		const list = buttons();
		expect(container.querySelector("div")?.className).toContain("flex w-full");
		expect(list).toHaveLength(ITEMS.length);
		for (const button of list) expect(button.className).toContain("flex-1");
	});

	it("keeps native button semantics for click and keyboard activation", () => {
		const onChange = vi.fn();
		act(() => {
			root.render(
				createElement(SegmentedControl<Key>, {
					items: ITEMS,
					value: "board",
					onChange,
				}),
			);
		});

		const list = buttons();
		expect(list).toHaveLength(ITEMS.length);
		for (const button of list) {
			expect(button.getAttribute("type")).toBe("button");
		}
		// 文本与计数保持可读，供键盘焦点与读屏读取。
		expect(list[1]?.textContent).toBe("蜂巢3");
		expect(list[2]?.textContent).toBe("任务2");

		act(() => list[2]?.click());
		expect(onChange).toHaveBeenCalledWith("tasks");
	});
});
