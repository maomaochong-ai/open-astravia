// @vitest-environment jsdom

import { act, createElement, lazy, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useActivityTabActivation } from "../../registry/activation-context";
import type { ActivityTabDefinition, ResolvedActivityTab } from "../../registry/types";
import type { ActivityPanelFrameProps } from "./ActivityPanelFrame";
import { ActivityTabSurface } from "./ActivityTabSurface";
import type { ActivityPanelActions } from "./types";

vi.mock("motion/react", () => ({ motion: { span: () => null } }));

function frame({ children }: ActivityPanelFrameProps): ReturnType<typeof createElement> {
	return createElement("div", { "data-frame": "" }, children as ReactNode);
}

function actions(): ActivityPanelActions {
	return {
		onAttachTab: vi.fn(),
		onClose: vi.fn(),
		onCloseTabs: vi.fn(),
		onEnterStandalone: vi.fn(),
		onFloatingResize: vi.fn(),
		onFloatingResizeEnd: vi.fn(),
		onFloatingTabDragEnd: vi.fn(),
		onFloatingTabDragMove: vi.fn(),
		onFloatingTabDragStart: vi.fn(),
		onFloatingTabFocus: vi.fn(),
		onOverflowChange: vi.fn(),
		onRemoveTab: vi.fn(),
		onReorderTabs: vi.fn(),
		onResizeStart: vi.fn(),
		onResize: vi.fn(),
		onResizeEnd: vi.fn(),
		onResizeReset: vi.fn(),
		onRestoreTab: vi.fn(),
		onTabChange: vi.fn(),
		onTabDragEnd: vi.fn(),
		onTabDragMove: vi.fn(),
		onTabDragStart: vi.fn(),
	};
}

function tab(component: ActivityTabDefinition["component"]): ResolvedActivityTab {
	const definition: ActivityTabDefinition = {
		id: "file",
		source: "builtin",
		useMeta: () => ({ label: "Files" }),
		component,
	};
	return {
		id: "file",
		label: "Files",
		removable: false,
		pinned: false,
		source: "builtin",
		definition,
	};
}

describe("ActivityTabSurface tab switching", () => {
	let container: HTMLDivElement;
	let dockedOutlet: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		vi.stubGlobal(
			"ResizeObserver",
			class ResizeObserver {
				observe(): void {}
				disconnect(): void {}
				unobserve(): void {}
			},
		);
		container = document.createElement("div");
		dockedOutlet = document.createElement("div");
		document.body.append(container, dockedOutlet);
		root = createRoot(container);
	});

	afterEach(() => {
		act(() => root.unmount());
		container.remove();
		dockedOutlet.remove();
		vi.unstubAllGlobals();
	});

	it("hides inactive tabs without display:none and marks them inert", () => {
		function Content(): ReturnType<typeof createElement> {
			const active = useActivityTabActivation();
			return createElement("div", { "data-switch-content": String(active) });
		}
		const shared = {
			actions: actions(),
			dockedOutlet,
			Frame: frame,
			floating: null,
			removeLabel: "Hide tab",
			tab: tab(Content),
		};

		act(() => {
			root.render(createElement(ActivityTabSurface, { ...shared, isActiveDocked: true }));
		});
		const content = dockedOutlet.querySelector("[data-switch-content]");
		const wrapper = content?.parentElement?.parentElement;
		expect(content?.getAttribute("data-switch-content")).toBe("true");
		expect(wrapper).not.toBeNull();
		expect(wrapper?.classList.contains("absolute")).toBe(true);
		expect(wrapper?.classList.contains("inset-0")).toBe(true);
		expect(wrapper?.classList.contains("hidden")).toBe(false);
		expect(wrapper?.classList.contains("invisible")).toBe(false);
		expect(wrapper?.hasAttribute("inert")).toBe(false);
		expect(wrapper?.getAttribute("aria-hidden")).toBeNull();

		act(() => {
			root.render(createElement(ActivityTabSurface, { ...shared, isActiveDocked: false }));
		});
		expect(dockedOutlet.querySelector("[data-switch-content]")).toBe(content);
		expect(content?.getAttribute("data-switch-content")).toBe("false");
		expect(wrapper?.classList.contains("hidden")).toBe(false);
		expect(wrapper?.classList.contains("invisible")).toBe(true);
		expect(wrapper?.classList.contains("pointer-events-none")).toBe(true);
		expect(wrapper?.hasAttribute("inert")).toBe(true);
		expect(wrapper?.getAttribute("aria-hidden")).toBe("true");

		act(() => {
			root.render(createElement(ActivityTabSurface, { ...shared, isActiveDocked: true }));
		});
		expect(dockedOutlet.querySelector("[data-switch-content]")).toBe(content);
		expect(wrapper?.classList.contains("invisible")).toBe(false);
		expect(wrapper?.hasAttribute("inert")).toBe(false);
		expect(wrapper?.getAttribute("aria-hidden")).toBeNull();
	});

	it("does not re-render tab content when activation or unused props change", () => {
		let renders = 0;
		function Content(): ReturnType<typeof createElement> {
			renders += 1;
			return createElement("div", { "data-render-counted": "" });
		}
		const surfaceActions = actions();
		const shared = {
			dockedOutlet,
			Frame: frame,
			floating: null,
			removeLabel: "Hide tab",
			tab: tab(Content),
		};

		act(() => {
			root.render(createElement(ActivityTabSurface, { ...shared, actions: surfaceActions, isActiveDocked: true }));
		});
		expect(dockedOutlet.querySelector("[data-render-counted]")).not.toBeNull();
		expect(renders).toBe(1);

		act(() => {
			root.render(createElement(ActivityTabSurface, { ...shared, actions: surfaceActions, isActiveDocked: false }));
		});
		expect(renders).toBe(1);

		// 停靠/独立模式不使用 actions；换一个等价的新对象不应带着内容重渲。
		act(() => {
			root.render(createElement(ActivityTabSurface, { ...shared, actions: actions(), isActiveDocked: false }));
		});
		expect(renders).toBe(1);

		act(() => {
			root.render(
				createElement(ActivityTabSurface, {
					...shared,
					actions: surfaceActions,
					isActiveDocked: false,
					standalone: { outlet: null, isActive: false },
				}),
			);
		});
		expect(renders).toBe(1);
	});

	it("shows a structural placeholder instead of an empty frame while lazy content loads", async () => {
		let resolveContent!: (module: { default: () => ReturnType<typeof createElement> }) => void;
		const LazyContent = lazy(
			() =>
				new Promise<{ default: () => ReturnType<typeof createElement> }>((resolve) => {
					resolveContent = resolve;
				}),
		);
		function Content(): ReturnType<typeof createElement> {
			return createElement("div", { "data-loaded-content": "" });
		}
		act(() => {
			root.render(
				createElement(ActivityTabSurface, {
					actions: actions(),
					dockedOutlet,
					Frame: frame,
					floating: null,
					isActiveDocked: true,
					removeLabel: "Hide tab",
					tab: tab(LazyContent),
				}),
			);
		});
		const placeholder = dockedOutlet.querySelector("[data-activity-tab-loading]");
		expect(placeholder).not.toBeNull();
		expect(placeholder?.children.length).toBeGreaterThan(0);
		expect(dockedOutlet.querySelector("[data-loaded-content]")).toBeNull();

		await act(async () => resolveContent({ default: Content }));
		expect(dockedOutlet.querySelector("[data-activity-tab-loading]")).toBeNull();
		expect(dockedOutlet.querySelector("[data-loaded-content]")).not.toBeNull();
	});
});
