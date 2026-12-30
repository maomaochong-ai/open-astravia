// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	installWindowResizeGuard,
	isWindowResizing,
	onWindowResizeEnd,
	WINDOW_RESIZE_SETTLE_MS,
	WINDOW_RESIZING_ATTRIBUTE,
} from "./window-resize";

beforeEach(() => {
	vi.useFakeTimers();
	document.documentElement.removeAttribute(WINDOW_RESIZING_ATTRIBUTE);
});

afterEach(() => {
	document.documentElement.removeAttribute(WINDOW_RESIZING_ATTRIBUTE);
	vi.useRealTimers();
});

describe("window resize guard", () => {
	it("marks the root element during rapid resize events and notifies listeners once settled", () => {
		const uninstall = installWindowResizeGuard();
		let settledCount = 0;
		const unsubscribe = onWindowResizeEnd(() => {
			settledCount += 1;
		});

		expect(isWindowResizing()).toBe(false);

		window.dispatchEvent(new Event("resize"));
		expect(isWindowResizing()).toBe(true);
		expect(document.documentElement.hasAttribute(WINDOW_RESIZING_ATTRIBUTE)).toBe(true);
		expect(settledCount).toBe(0);

		// 持续拖拽时不断续期，保持降载标记不抖动摘除。
		vi.advanceTimersByTime(WINDOW_RESIZE_SETTLE_MS - 20);
		window.dispatchEvent(new Event("resize"));
		vi.advanceTimersByTime(WINDOW_RESIZE_SETTLE_MS - 20);
		expect(isWindowResizing()).toBe(true);
		expect(settledCount).toBe(0);

		// 停手后摘除标记并通知订阅方补齐最终布局。
		vi.advanceTimersByTime(20);
		expect(isWindowResizing()).toBe(false);
		expect(document.documentElement.hasAttribute(WINDOW_RESIZING_ATTRIBUTE)).toBe(false);
		expect(settledCount).toBe(1);

		unsubscribe();
		uninstall();
	});

	it("cleans up the attribute and pending timer on uninstall", () => {
		const uninstall = installWindowResizeGuard();
		let settledCount = 0;
		const unsubscribe = onWindowResizeEnd(() => {
			settledCount += 1;
		});

		window.dispatchEvent(new Event("resize"));
		expect(isWindowResizing()).toBe(true);

		uninstall();
		expect(isWindowResizing()).toBe(false);

		vi.advanceTimersByTime(WINDOW_RESIZE_SETTLE_MS * 2);
		expect(settledCount).toBe(0);

		unsubscribe();
	});
});
