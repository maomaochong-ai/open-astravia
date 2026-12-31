// @vitest-environment jsdom

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useWindowActive } from "./useWindowActive";

let hasFocus = true;

beforeEach(() => {
	hasFocus = true;
	vi.spyOn(document, "hasFocus").mockImplementation(() => hasFocus);
	Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe("useWindowActive", () => {
	it("shares one set of window listeners and notifies every subscriber on focus changes", () => {
		const focusAdd = vi.spyOn(window, "addEventListener");
		const focusRemove = vi.spyOn(window, "removeEventListener");
		const first = renderHook(() => useWindowActive());
		const second = renderHook(() => useWindowActive());
		expect(first.result.current).toBe(true);
		expect(second.result.current).toBe(true);
		expect(focusAdd.mock.calls.filter(([type]) => type === "focus")).toHaveLength(1);

		act(() => {
			hasFocus = false;
			window.dispatchEvent(new Event("blur"));
		});
		expect(first.result.current).toBe(false);
		expect(second.result.current).toBe(false);

		first.unmount();
		second.unmount();
		expect(focusRemove.mock.calls.filter(([type]) => type === "focus")).toHaveLength(1);
	});
});
