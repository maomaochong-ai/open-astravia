// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useWindowActive } from "./useWindowActive";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/**
 * motion 的无限动画走自己的 rAF frameloop，不出现在 `document.getAnimations()` 里，
 * 所以 `installInactiveWindowAnimationPause` 抓不到它们。这个 hook 补的就是那一层：
 * 让装饰性无限动画在窗口失焦时一起停下。
 */

let root: Root | undefined;
let container: HTMLDivElement | undefined;
let seen: boolean[] = [];

function Probe(): null {
	const active = useWindowActive();
	seen.push(active);
	return null;
}

function mount(): void {
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
	act(() => root?.render(<Probe />));
}

function setWindowState(options: { hidden?: boolean; focused?: boolean }): void {
	if (options.hidden !== undefined) {
		Object.defineProperty(document, "visibilityState", {
			configurable: true,
			get: () => (options.hidden ? "hidden" : "visible"),
		});
	}
	if (options.focused !== undefined) {
		vi.spyOn(document, "hasFocus").mockReturnValue(options.focused);
	}
}

/** 最近一次渲染看到的值。 */
function latest(): boolean {
	return seen.at(-1) ?? true;
}

beforeEach(() => {
	seen = [];
	setWindowState({ hidden: false, focused: true });
});

afterEach(() => {
	if (root) act(() => root?.unmount());
	root = undefined;
	container?.remove();
	container = undefined;
	vi.restoreAllMocks();
	Reflect.deleteProperty(document, "visibilityState");
});

describe("useWindowActive", () => {
	it("前台可见时为 true", () => {
		mount();
		expect(latest()).toBe(true);
	});

	it("窗口失焦后变 false，重新聚焦变回 true", () => {
		mount();
		expect(latest()).toBe(true);

		act(() => {
			setWindowState({ focused: false });
			window.dispatchEvent(new Event("blur"));
		});
		expect(latest()).toBe(false);

		act(() => {
			setWindowState({ focused: true });
			window.dispatchEvent(new Event("focus"));
		});
		expect(latest()).toBe(true);
	});

	it("整页隐藏时也算不在前台（最小化或被完全遮挡）", () => {
		mount();

		act(() => {
			// 仍有焦点，但整页不可见
			setWindowState({ hidden: true, focused: true });
			document.dispatchEvent(new Event("visibilitychange"));
		});
		expect(latest()).toBe(false);
	});
});
