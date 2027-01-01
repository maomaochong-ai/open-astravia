// @vitest-environment jsdom

import { act, createElement, lazy, type ReactNode, useEffect } from "react";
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

describe("ActivityTabSurface", () => {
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

	it("loads panel content on demand and preserves it while floating and docking", async () => {
		let mounts = 0;
		let unmounts = 0;
		function Content(): ReturnType<typeof createElement> {
			useEffect(() => {
				mounts += 1;
				return () => {
					unmounts += 1;
				};
			}, []);
			return createElement("div", { "data-content-instance": "" });
		}
		let resolveContent!: (module: { default: typeof Content }) => void;
		const LazyContent = lazy(
			() =>
				new Promise<{ default: typeof Content }>((resolve) => {
					resolveContent = resolve;
				}),
		);
		const definition: ActivityTabDefinition = {
			id: "file",
			source: "builtin",
			useMeta: () => ({ label: "A" }),
			component: LazyContent,
		};
		const tab: ResolvedActivityTab = {
			id: "file",
			label: "A",
			icon: createElement("span", { "data-custom-tab-icon": "" }),
			removable: false,
			pinned: false,
			source: "builtin",
			definition,
		};
		const surfaceActions = actions();
		const shared = {
			actions: surfaceActions,
			dockedOutlet,
			Frame: frame,
			removeLabel: "Hide tab",
			tab,
		};

		act(() => {
			root.render(
				createElement(ActivityTabSurface, {
					...shared,
					floating: null,
					isActiveDocked: true,
				}),
			);
		});
		expect(dockedOutlet.querySelector("[data-content-instance]")).toBeNull();
		expect(mounts).toBe(0);
		await act(async () => resolveContent({ default: Content }));
		const content = dockedOutlet.querySelector("[data-content-instance]");
		expect(content).not.toBeNull();
		expect(mounts).toBe(1);

		act(() => {
			root.render(
				createElement(ActivityTabSurface, {
					...shared,
					floating: { key: "file", x: 100, y: 80, width: 360, height: 420, zIndex: 1 },
					isActiveDocked: false,
				}),
			);
		});
		const floatingPanel = container.querySelector("[data-floating-activity-tab]");
		expect(floatingPanel?.querySelector("[data-content-instance]")).toBe(content);
		expect(floatingPanel?.querySelector("[data-custom-tab-icon]")).not.toBeNull();
		act(() => content?.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })));
		expect(surfaceActions.onFloatingTabFocus).toHaveBeenCalledWith("file");
		expect(mounts).toBe(1);
		expect(unmounts).toBe(0);

		act(() => {
			root.render(
				createElement(ActivityTabSurface, {
					...shared,
					floating: null,
					isActiveDocked: true,
				}),
			);
		});
		expect(dockedOutlet.querySelector("[data-content-instance]")).toBe(content);
		expect(mounts).toBe(1);
		expect(unmounts).toBe(0);
	});

	it("updates activation state without remounting kept content", () => {
		let mounts = 0;
		let unmounts = 0;
		function Content(): ReturnType<typeof createElement> {
			const active = useActivityTabActivation();
			useEffect(() => {
				mounts += 1;
				return () => {
					unmounts += 1;
				};
			}, []);
			return createElement("div", { "data-active": String(active) });
		}
		const definition: ActivityTabDefinition = {
			id: "plugin:remotion-renderer:studio",
			source: "plugin",
			useMeta: () => ({ label: "Studio" }),
			component: Content,
			keepAliveWhenAvailable: true,
		};
		const tab: ResolvedActivityTab = {
			id: definition.id,
			label: "Studio",
			removable: true,
			pinned: false,
			source: "plugin",
			definition,
		};
		const shared = {
			actions: actions(),
			dockedOutlet,
			Frame: frame,
			floating: null,
			removeLabel: "Hide tab",
			tab,
		};

		act(() => {
			root.render(createElement(ActivityTabSurface, { ...shared, isActiveDocked: true }));
		});
		const content = dockedOutlet.querySelector("[data-active]");
		expect(content?.getAttribute("data-active")).toBe("true");

		act(() => {
			root.render(createElement(ActivityTabSurface, { ...shared, isActiveDocked: false }));
		});
		expect(dockedOutlet.querySelector("[data-active]")).toBe(content);
		expect(content?.getAttribute("data-active")).toBe("false");
		const dockedWrapper = dockedOutlet.firstElementChild;
		expect(dockedWrapper?.hasAttribute("data-activity-tab-inactive")).toBe(true);
		expect(mounts).toBe(1);
		expect(unmounts).toBe(0);
	});

	it("portals standalone tabs into the standalone outlet and hides inactive ones", () => {
		const standaloneOutlet = document.createElement("div");
		document.body.append(standaloneOutlet);
		function Content(): ReturnType<typeof createElement> {
			return createElement("div", { "data-standalone-content": "" });
		}
		const definition: ActivityTabDefinition = {
			id: "file",
			source: "builtin",
			useMeta: () => ({ label: "Files" }),
			component: Content,
		};
		const tab: ResolvedActivityTab = {
			id: "file",
			label: "Files",
			removable: false,
			pinned: false,
			source: "builtin",
			definition,
		};
		const shared = {
			actions: actions(),
			dockedOutlet,
			Frame: frame,
			floating: null,
			isActiveDocked: false,
			removeLabel: "Hide tab",
			tab,
		};
		act(() => {
			root.render(
				createElement(ActivityTabSurface, {
					...shared,
					standalone: { outlet: standaloneOutlet, isActive: true },
				}),
			);
		});
		const content = standaloneOutlet.querySelector("[data-standalone-content]");
		expect(content).not.toBeNull();
		expect(dockedOutlet.querySelector("[data-standalone-content]")).toBeNull();
		expect(content?.parentElement?.parentElement?.className).not.toContain("hidden");

		act(() => {
			root.render(
				createElement(ActivityTabSurface, {
					...shared,
					standalone: { outlet: standaloneOutlet, isActive: false },
				}),
			);
		});
		expect(standaloneOutlet.querySelector("[data-standalone-content]")).toBe(content);
		const inactiveWrapper = content?.parentElement?.parentElement;
		expect(inactiveWrapper?.className).toContain("invisible");
		expect(inactiveWrapper?.className).toContain("pointer-events-none");
		expect(inactiveWrapper?.className).not.toContain("hidden");
		expect(inactiveWrapper?.hasAttribute("inert")).toBe(true);
		expect(inactiveWrapper?.getAttribute("aria-hidden")).toBe("true");
		expect(inactiveWrapper?.hasAttribute("data-activity-tab-inactive")).toBe(true);
		standaloneOutlet.remove();
	});
});
