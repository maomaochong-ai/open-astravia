// @vitest-environment jsdom

import { afterEach, describe, expect, test, vi } from "vitest";
import { isMac, matchesShortcut } from "../lib/platform";
import { __setShortcutScopeStackForTests, ShortcutScopeStack } from "./scope-stack";

function fakeKeyEvent(key: string, overrides: Partial<KeyboardEvent> = {}): KeyboardEvent {
	const event = {
		key,
		metaKey: false,
		ctrlKey: false,
		shiftKey: false,
		altKey: false,
		isComposing: false,
		keyCode: 0,
		defaultPrevented: false,
		target: null,
		preventDefault() {
			this.defaultPrevented = true;
		},
		stopPropagation() {},
		...overrides,
	};
	return event as unknown as KeyboardEvent;
}

describe("ShortcutScopeStack", () => {
	afterEach(() => {
		__setShortcutScopeStackForTests(null);
	});

	test("higher kind wins over lower kind", () => {
		const stack = new ShortcutScopeStack();
		const appRun = vi.fn();
		const surfaceRun = vi.fn();
		stack.register({
			id: "app",
			kind: "app",
			getBindings: () => [{ key: "escape", run: appRun }],
		});
		stack.register({
			id: "surface",
			kind: "surface",
			getBindings: () => [{ key: "escape", run: surfaceRun }],
		});
		stack.handleKeyDownForTests(fakeKeyEvent("Escape"));
		expect(surfaceRun).toHaveBeenCalledOnce();
		expect(appRun).not.toHaveBeenCalled();
	});

	test("later registration wins within same kind", () => {
		const stack = new ShortcutScopeStack();
		const first = vi.fn();
		const second = vi.fn();
		stack.register({
			id: "a",
			kind: "overlay",
			getBindings: () => [{ key: "escape", run: first }],
		});
		stack.register({
			id: "b",
			kind: "overlay",
			getBindings: () => [{ key: "escape", run: second }],
		});
		stack.handleKeyDownForTests(fakeKeyEvent("Escape"));
		expect(second).toHaveBeenCalledOnce();
		expect(first).not.toHaveBeenCalled();
	});

	test("exclusive scope blocks fallthrough when unmatched", () => {
		const stack = new ShortcutScopeStack();
		const appRun = vi.fn();
		stack.register({
			id: "app",
			kind: "app",
			getBindings: () => [{ key: "escape", run: appRun }],
		});
		stack.register({
			id: "modal",
			kind: "modal",
			exclusive: true,
			getBindings: () => [{ key: "enter", run: vi.fn() }],
		});
		stack.handleKeyDownForTests(fakeKeyEvent("Escape"));
		expect(appRun).not.toHaveBeenCalled();
	});

	test("dispose removes scope", () => {
		const stack = new ShortcutScopeStack();
		const run = vi.fn();
		const handle = stack.register({
			id: "s",
			kind: "surface",
			getBindings: () => [{ key: "escape", run }],
		});
		handle.dispose();
		stack.handleKeyDownForTests(fakeKeyEvent("Escape"));
		expect(run).not.toHaveBeenCalled();
	});

	test("matchesShortcut understands arrow keys", () => {
		const event = fakeKeyEvent("ArrowLeft");
		expect(matchesShortcut(event, "arrowleft")).toBe(true);
		expect(matchesShortcut(event, "arrowright")).toBe(false);
	});

	test("ignores Enter while an IME composition is active and leaves the event to the input", () => {
		const stack = new ShortcutScopeStack();
		const runs: string[] = [];
		stack.register({
			id: "overlay",
			kind: "overlay",
			exclusive: true,
			getBindings: () => [{ key: "enter", run: () => runs.push("enter") }],
		});
		document.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
		const event = fakeKeyEvent("Enter");
		stack.handleKeyDownForTests(event);
		// 选词那下回车必须原样交给输入法，不能被快捷键 preventDefault。
		expect(runs).toEqual([]);
		expect(event.defaultPrevented).toBe(false);
		stack.resetForTests();
	});

	test("ignores keydown that reports IME composition itself", () => {
		const stack = new ShortcutScopeStack();
		const runs: string[] = [];
		stack.register({
			id: "overlay",
			kind: "overlay",
			getBindings: () => [{ key: "enter", run: () => runs.push("enter") }],
		});
		stack.handleKeyDownForTests(fakeKeyEvent("Enter", { isComposing: true }));
		stack.handleKeyDownForTests(fakeKeyEvent("Enter", { keyCode: 229 }));
		expect(runs).toEqual([]);
	});

	test("ignores candidate-confirming Enter right after compositionend, then accepts Enter", () => {
		const stack = new ShortcutScopeStack();
		const runs: string[] = [];
		stack.register({
			id: "overlay",
			kind: "overlay",
			getBindings: () => [{ key: "enter", run: () => runs.push("enter") }],
		});
		const now = vi.spyOn(Date, "now");
		try {
			now.mockReturnValue(1000);
			document.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
			document.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
			stack.handleKeyDownForTests(fakeKeyEvent("Enter"));
			expect(runs).toEqual([]);

			now.mockReturnValue(1080);
			const event = fakeKeyEvent("Enter");
			stack.handleKeyDownForTests(event);
			expect(runs).toEqual(["enter"]);
			expect(event.defaultPrevented).toBe(true);
		} finally {
			now.mockRestore();
			stack.resetForTests();
		}
	});

	test("still fires modifier shortcuts right after compositionend", () => {
		const stack = new ShortcutScopeStack();
		const runs: string[] = [];
		stack.register({
			id: "app",
			kind: "app",
			getBindings: () => [{ key: "mod+t", run: () => runs.push("mod+t") }],
		});
		document.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
		stack.handleKeyDownForTests(fakeKeyEvent("t", isMac ? { metaKey: true } : { ctrlKey: true }));
		expect(runs).toEqual(["mod+t"]);
		stack.resetForTests();
	});
});
