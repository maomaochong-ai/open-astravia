// @vitest-environment jsdom

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useNarrowScreen, useWindowWidth } from "./useNarrowScreen";

let resizeCallbacks: (() => void)[] = [];

class FakeResizeObserver {
	constructor(private readonly callback: () => void) {}
	observe(): void {
		resizeCallbacks.push(this.callback);
	}
	disconnect(): void {
		resizeCallbacks = resizeCallbacks.filter((callback) => callback !== this.callback);
	}
}

beforeEach(() => {
	resizeCallbacks = [];
	vi.stubGlobal("ResizeObserver", FakeResizeObserver);
	Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1200 });
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

function setWidth(width: number): void {
	Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: width });
}

describe("useNarrowScreen", () => {
	it("updates when the root element resizes even without a window resize event", () => {
		const { result } = renderHook(() => useNarrowScreen(640));
		expect(result.current).toBe(false);

		act(() => {
			setWidth(500);
			for (const callback of [...resizeCallbacks]) callback();
		});
		expect(result.current).toBe(true);
	});

	it("updates useWindowWidth on window resize", () => {
		const { result } = renderHook(() => useWindowWidth());
		expect(result.current).toBe(1200);

		act(() => {
			setWidth(900);
			window.dispatchEvent(new Event("resize"));
		});
		expect(result.current).toBe(900);
	});

	it("shares one viewport observer across every subscribed hook and releases it on unmount", () => {
		const narrowA = renderHook(() => useNarrowScreen(640));
		const narrowB = renderHook(() => useNarrowScreen(640));
		const width = renderHook(() => useWindowWidth());
		expect(resizeCallbacks).toHaveLength(1);

		act(() => {
			setWidth(400);
			window.dispatchEvent(new Event("resize"));
		});
		expect(narrowA.result.current).toBe(true);
		expect(narrowB.result.current).toBe(true);
		expect(width.result.current).toBe(400);

		narrowA.unmount();
		expect(resizeCallbacks).toHaveLength(1);
		narrowB.unmount();
		width.unmount();
		expect(resizeCallbacks).toHaveLength(0);
	});
});
