// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ButtonGroupItem } from "@astravia-org/ui/button-group";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SidebarTopBar } from "./SidebarTopBar";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mounted: Array<{ root: Root; container: HTMLDivElement }> = [];

afterEach(() => {
	for (const { root, container } of mounted.splice(0)) {
		act(() => root.unmount());
		container.remove();
	}
	delete document.documentElement.dataset.platform;
});

function mount(element: ReactNode): HTMLDivElement {
	const container = document.createElement("div");
	document.body.append(container);
	const root = createRoot(container);
	mounted.push({ root, container });
	act(() => root.render(element));
	return container;
}

function renderBar(onSearch = vi.fn(), onCollapse = vi.fn()): HTMLElement {
	const container = mount(
		<SidebarTopBar
			actions={<button type="button">Update</button>}
			groupedActions={
				<ButtonGroupItem
					aria-label="Search"
					title="Search"
					icon={<span aria-hidden="true" />}
					onClick={onSearch}
				/>
			}
			floating={false}
			labels={{ hide: "Hide sidebar" }}
			onCollapse={onCollapse}
		/>,
	);
	return container;
}

function groupButtons(container: HTMLElement): HTMLButtonElement[] {
	return Array.from(container.querySelectorAll<HTMLButtonElement>('[data-slot="button-group"] [data-slot="button-group-item"]'));
}

describe("SidebarTopBar", () => {
	it("keeps search and collapse in one glass button group on every platform", () => {
		for (const platform of ["mac", "windows", "linux"]) {
			document.documentElement.dataset.platform = platform;
			const container = renderBar();
			const group = container.querySelector<HTMLElement>('[data-slot="button-group"]');

			expect(group?.getAttribute("role")).toBe("group");
			expect(group?.dataset.variant).toBe("glass");
			expect(group?.className).not.toContain("backdrop-blur");
			expect(groupButtons(container).map((button) => button.getAttribute("aria-label"))).toEqual([
				"Search",
				"Hide sidebar",
			]);

			const update = Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "Update");
			expect(update).toBeDefined();
			expect(group?.contains(update ?? null)).toBe(false);
		}
	});

	it("opens search and collapses the sidebar from the glass button group", () => {
		document.documentElement.dataset.platform = "windows";
		const onSearch = vi.fn();
		const onCollapse = vi.fn();
		const container = renderBar(onSearch, onCollapse);
		const [search, collapse] = groupButtons(container);

		act(() => search?.click());
		expect(onSearch).toHaveBeenCalledOnce();
		expect(onCollapse).not.toHaveBeenCalled();

		act(() => collapse?.click());
		expect(onCollapse).toHaveBeenCalledOnce();
	});
});
