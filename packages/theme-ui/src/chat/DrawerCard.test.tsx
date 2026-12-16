// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DrawerCard } from "./DrawerCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

function mount(activeTabId?: string | null): void {
	root.render(
		<DrawerCard
			activeTabId={activeTabId}
			tabs={[
				{
					id: "queue",
					label: "queued",
					color: "bg-blue-400",
					content: (
						<div data-testid="drawer-body">
							<div data-testid="drawer-scroll" className="overflow-y-auto">
								row
							</div>
						</div>
					),
				},
			]}
		/>,
	);
}

function collapseWrapper(): HTMLElement {
	let node = container.querySelector<HTMLElement>('[data-testid="drawer-body"]')?.parentElement;
	while (node && !node.className.includes("grid-rows-")) node = node.parentElement;
	if (!node) throw new Error("missing drawer collapse wrapper");
	return node;
}

describe("DrawerCard", () => {
	beforeEach(() => {
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(() => {
		act(() => root.unmount());
		container.remove();
	});

	it("keeps the body mounted but inert while collapsed", () => {
		// 收起用 0fr + inert，而不是卸载：重开不重挂子树，滚动位置和列表状态才能留下。
		act(() => mount("queue"));
		const wrapper = collapseWrapper();
		expect(wrapper.className).toContain("grid-rows-[1fr]");
		expect(wrapper.getAttribute("aria-hidden")).toBeNull();

		act(() => mount(null));
		expect(container.querySelector('[data-testid="drawer-body"]')).not.toBeNull();
		expect(collapseWrapper().className).toContain("grid-rows-[0fr]");
		expect(collapseWrapper().getAttribute("aria-hidden")).toBe("true");
		expect(collapseWrapper().hasAttribute("inert")).toBe(true);
	});

	it("restores the queue scroll position after reopening", () => {
		act(() => mount("queue"));
		const scroll = container.querySelector<HTMLElement>('[data-testid="drawer-scroll"]');
		if (!scroll) throw new Error("missing scroll container");
		scroll.scrollTop = 42;

		act(() => mount(null));
		act(() => mount("queue"));

		expect(container.querySelector<HTMLElement>('[data-testid="drawer-scroll"]')?.scrollTop).toBe(42);
	});

	it("animates the panel with CSS transitions instead of motion inline styles", () => {
		act(() => mount("queue"));
		const panel = container.querySelector<HTMLElement>('[data-testid="drawer-body"]')?.closest(
			"div.rounded-t-2xl",
		) as HTMLElement | null;
		if (!panel) throw new Error("missing panel");
		expect(panel.className).toContain("transition-[opacity,translate]");
		expect(panel.className).toContain("starting:opacity-0");
		expect(panel.getAttribute("style")).toBeNull();
	});
});
