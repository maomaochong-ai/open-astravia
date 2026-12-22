/**
 * 「导出」下拉的交互：点开先看到「制作渲染图 / 导出 Frame」，展开 Frame 二级菜单后是四个选项，
 * 没选中时「选中」两项禁用而不是消失；选一项就回调并收起；导出中按钮变成进度且不再能点开。
 */
import { expect, it, vi } from "vitest";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({
		t: (key: string, params?: Record<string, unknown>) =>
			params ? `${key}:${Object.values(params).join("/")}` : key,
	}),
}));

class NoopResizeObserver {
	observe(): void {}
	unobserve(): void {}
	disconnect(): void {}
}
vi.stubGlobal("ResizeObserver", NoopResizeObserver);

import { act } from "react";
import { createRoot } from "react-dom/client";
import { ExportMenu, type MaterialAction, type MaterialProgress } from "../src/canvas/ExportMenu";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function press(target: Element | null, key: string): void {
	act(() => {
		target?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
	});
}

function render(props: { selectedCount: number; totalCount: number; progress?: MaterialProgress | null }) {
	const host = document.createElement("div");
	document.body.appendChild(host);
	const root = createRoot(host);
	const picked: MaterialAction[] = [];
	const paint = (next: typeof props): void => {
		act(() => {
			root.render(
				<ExportMenu
					selectedCount={next.selectedCount}
					totalCount={next.totalCount}
					progress={next.progress ?? null}
					onPick={(action) => picked.push(action)}
					onMakeMockup={() => picked.push("mockup" as MaterialAction)}
				/>,
			);
		});
	};
	paint(props);
	const trigger = (): HTMLButtonElement => {
		const button = host.querySelector<HTMLButtonElement>("button[aria-haspopup='menu']");
		if (!button) throw new Error("trigger missing");
		return button;
	};
	const openMenu = (): void => {
		press(trigger(), "ArrowDown");
	};
	const content = (): HTMLElement | null => document.body.querySelector('[data-slot="dropdown-menu-content"]');
	const topItems = (): HTMLElement[] => [
		...(content()?.querySelectorAll<HTMLElement>(":scope > [role='menuitem']") ?? []),
	];
	const openFrames = (): void => {
		const row = content()?.querySelector<HTMLElement>("[role='menuitem'][aria-haspopup='menu']");
		act(() => row?.focus());
		press(row, "ArrowRight");
	};
	const items = (): HTMLElement[] => [
		...(document.body.querySelectorAll<HTMLElement>(
			'[data-slot="dropdown-menu-sub-content"] [role="menuitem"]',
		) ?? []),
	];
	const isDisabled = (element: HTMLElement | undefined): boolean =>
		element?.hasAttribute("data-disabled") === true || element?.getAttribute("aria-disabled") === "true";
	return {
		host,
		picked,
		trigger,
		content,
		items,
		topItems,
		openMenu,
		openFrames,
		isDisabled,
		rerender: paint,
		cleanup: () => {
			act(() => root.unmount());
			host.remove();
			document.body.innerHTML = "";
		},
	};
}

it("opens the four actions, disabling the selection-scoped ones when nothing is selected", () => {
	const view = render({ selectedCount: 0, totalCount: 3 });
	expect(view.content()).toBeNull();
	expect(view.trigger().getAttribute("aria-expanded")).toBe("false");

	view.openMenu();
	expect(view.trigger().getAttribute("aria-expanded")).toBe("true");
	// 一级菜单：制作渲染图 + 导出 Frame；四个导出动作要展开二级才出现。
	expect(view.topItems().map((item) => item.textContent)).toEqual(["canvas.export.mockup", "canvas.export.frames"]);
	expect(view.items()).toHaveLength(0);
	view.openFrames();
	const labels = view.items().map((item) => [item.textContent, view.isDisabled(item)]);
	expect(labels).toEqual([
		["canvas.download.selectedImages", true],
		["canvas.download.allImages", false],
		["canvas.download.selectedPdf", true],
		["canvas.download.allPdf", false],
	]);

	act(() => view.items()[3]?.click());
	expect(view.picked).toEqual(["all-pdf"]);
	// 选完即收起。
	expect(view.content()).toBeNull();
	view.cleanup();
});

it("enables selection-scoped actions once frames are selected and closes on Escape", () => {
	const view = render({ selectedCount: 2, totalCount: 3 });
	view.openMenu();
	view.openFrames();
	expect(view.items().map((item) => view.isDisabled(item))).toEqual([false, false, false, false]);
	act(() => view.items()[0]?.click());
	expect(view.picked).toEqual(["selected-images"]);

	press(view.trigger(), "ArrowDown");
	view.openFrames();
	expect(view.items()).toHaveLength(4);
	act(() => {
		document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
	});
	expect(view.content()).toBeNull();
	view.cleanup();
});

it("disables every action when the design has no frames", () => {
	const view = render({ selectedCount: 0, totalCount: 0 });
	view.openMenu();
	view.openFrames();
	expect(view.items().map((item) => view.isDisabled(item))).toEqual([true, true, true, true]);
	view.cleanup();
});

it("shows progress on the trigger and blocks new picks while exporting", () => {
	const view = render({ selectedCount: 1, totalCount: 3 });
	view.openMenu();
	view.openFrames();
	expect(view.items()).toHaveLength(4);

	view.rerender({ selectedCount: 1, totalCount: 3, progress: { done: 2, total: 5 } });
	expect(view.trigger().textContent).toContain("canvas.download.running:2/5");
	expect(view.trigger().disabled).toBe(true);
	// 进度一开始菜单就收起：进度显示在按钮上，菜单留着只会挡住它。
	expect(view.content()).toBeNull();

	view.rerender({ selectedCount: 1, totalCount: 3, progress: null });
	expect(view.trigger().textContent).toContain("canvas.export.label");
	expect(view.trigger().disabled).toBe(false);
	view.cleanup();
});

it("制作渲染图直接回调并收起菜单", () => {
	const view = render({ selectedCount: 0, totalCount: 3 });
	view.openMenu();
	act(() => view.topItems()[0]?.click());
	expect(view.picked).toEqual(["mockup"]);
	expect(view.content()).toBeNull();
	view.cleanup();
});
