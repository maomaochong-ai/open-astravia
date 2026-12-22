import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({
		t: (key: string) => key,
		locale: "zh",
	}),
}));

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { CardContextMenu } from "../src/gallery/CardContextMenu";
import type { GalleryCard } from "../src/gallery/gallery-store";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class NoopResizeObserver {
	observe(): void {}
	unobserve(): void {}
	disconnect(): void {}
}
vi.stubGlobal("ResizeObserver", NoopResizeObserver);

function card(designs: number): GalleryCard {
	const list = Array.from({ length: designs }, (_, index) => ({
		vetdPath: `/w/alpha/d${index}.astd`,
		name: `design-${index}`,
		modifiedAt: 0,
	}));
	return {
		cwd: "/w/alpha",
		name: "alpha",
		designs: list,
		cover: list[0],
		modifiedAt: 0,
		coverDataUrl: null,
		accent: null,
		running: false,
	};
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
	host = document.createElement("div");
	document.body.appendChild(host);
	root = createRoot(host);
});

afterEach(() => {
	act(() => root.unmount());
	host.remove();
	document.body.innerHTML = "";
});

function mount(target: GalleryCard, onOverrides: Partial<{
	onExport: (design: { name: string }) => void;
	onReveal: () => void;
	onArchive: () => void;
	onClose: () => void;
}> = {}) {
	const onExport = vi.fn(onOverrides.onExport);
	act(() => {
		root.render(
			<CardContextMenu
				anchor={{ card: target, x: 40, y: 60 }}
				onExport={onExport}
				onReveal={onOverrides.onReveal ?? (() => {})}
				onArchive={onOverrides.onArchive ?? (() => {})}
				onClose={onOverrides.onClose ?? (() => {})}
			/>,
		);
	});
	return { onExport };
}

function item(text: string): HTMLElement | null {
	return (
		[...document.body.querySelectorAll<HTMLElement>('[data-slot="dropdown-menu-item"]')].find((element) =>
			element.textContent?.includes(text),
		) ?? null
	);
}

describe("CardContextMenu", () => {
	it("使用 Astravia DropdownMenu 渲染菜单项并执行导出、定位与归档", () => {
		const calls: string[] = [];
		mount(card(1), {
			onExport: (design) => calls.push(`export:${design.name}`),
			onReveal: () => calls.push("reveal"),
			onArchive: () => calls.push("archive"),
		});
		expect(document.body.querySelector('[data-slot="dropdown-menu-content"]')).not.toBeNull();
		expect(document.body.querySelector('[data-slot="dropdown-menu-content"]')?.className).toContain("rounded-xl");
		expect(item("gallery.menu.export")).not.toBeNull();
		expect(item("gallery.menu.reveal")).not.toBeNull();
		expect(item("gallery.menu.archive")?.className).toContain("text-destructive");

		act(() => item("gallery.menu.export")?.click());
		expect(calls).toContain("export:design-0");
		act(() => item("gallery.menu.reveal")?.click());
		act(() => item("gallery.menu.archive")?.click());
		expect(calls.filter((entry) => entry === "reveal")).not.toHaveLength(0);
		expect(calls.filter((entry) => entry === "archive")).not.toHaveLength(0);
	});

	it("多份设计时先列出每个设计名供选择", () => {
		const exported: string[] = [];
		mount(card(2), { onExport: (design) => exported.push(design.name) });
		expect(document.body.textContent).toContain("gallery.menu.exportWhich");
		expect(document.body.textContent).toContain("design-0");
		expect(document.body.textContent).toContain("design-1");
		expect(item("gallery.menu.export")).toBeNull();

		act(() => item("design-1")?.click());
		expect(exported).toEqual(["design-1"]);
	});

	it("按 Esc 关闭菜单", () => {
		const closed: true[] = [];
		mount(card(1), { onClose: () => closed.push(true) });
		act(() => {
			document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
		});
		expect(closed.length).toBeGreaterThan(0);
	});
});
