// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StandaloneTabsView } from "./StandaloneTabsView";

const mounted: Root[] = [];
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
	for (const root of mounted.splice(0)) act(() => root.unmount());
	document.body.innerHTML = "";
});

function render(node: ReturnType<typeof createElement>): HTMLElement {
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	mounted.push(root);
	act(() => root.render(node));
	return container;
}

const labels = {
	tabList: "Tabs",
	session: "Chat",
	add: "Add",
	close: "Close",
	running: "Running",
	waiting: "Waiting",
};

function props(overrides: Partial<Parameters<typeof StandaloneTabsView>[0]> = {}) {
	return {
		sessionTitle: "My session",
		sessionStatus: "idle" as const,
		tabs: [
			{ key: "file", label: "Files" },
			{ key: "browser", label: "Browser" },
		],
		active: null as string | null,
		addable: [],
		onSelect: vi.fn(),
		onClose: vi.fn(),
		onAdd: vi.fn(),
		onReorder: vi.fn(),
		labels,
		...overrides,
	};
}

describe("StandaloneTabsView", () => {
	it("renders the session as the first tab and selects panel tabs and the session", () => {
		const handlers = props({ active: "file" });
		const host = render(createElement(StandaloneTabsView, handlers));
		const tabs = Array.from(host.querySelectorAll('[role="tab"]'));
		expect(tabs).toHaveLength(3);
		expect(tabs[0]?.textContent).toBe("Chat");
		expect(tabs[0]?.getAttribute("aria-selected")).toBe("false");
		expect(tabs[1]?.getAttribute("aria-selected")).toBe("true");
		act(() => (tabs[0] as HTMLElement).click());
		expect(handlers.onSelect).toHaveBeenCalledWith(null);
		act(() => (tabs[2] as HTMLElement).click());
		expect(handlers.onSelect).toHaveBeenCalledWith("browser");
	});

	it("selects the session when clicking anywhere on the session capsule", () => {
		const handlers = props({
			active: "file",
			sessionCrumb: <span data-testid="crumb">Project</span>,
		});
		const host = render(createElement(StandaloneTabsView, handlers));
		const crumb = host.querySelector('[data-testid="crumb"]') as HTMLElement;
		act(() => crumb.click());
		expect(handlers.onSelect).toHaveBeenCalledWith(null);
	});

	it("draws the active tab with the GlassButton surface contract", () => {
		const handlers = props({ active: "file" });
		const host = render(createElement(StandaloneTabsView, handlers));
		const activeCell = host.querySelector<HTMLElement>('[data-tabkey="file"]');
		expect(activeCell?.dataset.active).toBe("true");
		expect(activeCell?.dataset.slot).toBe("glass-button");
		expect(activeCell?.dataset.variant).toBe("glass");
		const idleCell = host.querySelector<HTMLElement>('[data-tabkey="browser"]');
		expect(idleCell?.hasAttribute("data-slot")).toBe(false);
		expect(idleCell?.hasAttribute("data-active")).toBe(false);
	});

	it("closes a panel tab from its close button and shows addable tabs", () => {
		const handlers = props({
			addable: [{ key: "git", label: "Git", subtitle: "Plugin" }],
		});
		const host = render(createElement(StandaloneTabsView, handlers));
		const close = host.querySelector('button[aria-label="Close: Files"]') as HTMLElement;
		expect(close).not.toBeNull();
		act(() => close.click());
		expect(handlers.onClose).toHaveBeenCalledWith("file");
		const addButton = host.querySelector('button[aria-label="Add"]');
		expect(addButton).not.toBeNull();
		expect(addButton?.parentElement?.className).not.toContain("opacity-0");
	});
});
