// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActivityPanelFrameProps } from "./ActivityPanelFrame";
import type { ActivityPanelActions, ActivityPanelModel } from "./types";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("motion/react", () => ({
	AnimatePresence: ({ children }: { children: ReactNode }) => children,
	motion: { div: ({ children }: { children: ReactNode }) => <div>{children}</div> },
}));
vi.mock("../../hooks/useDockedContentReady", () => ({
	useDockedContentReady: () => true,
}));

const { ActivityPanelView } = await import("./ActivityPanelView");

function frame({ children, className }: ActivityPanelFrameProps): JSX.Element {
	return (
		<div data-testid="panel-frame" className={className}>
			{children}
		</div>
	);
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

function model(): ActivityPanelModel {
	return {
		activeTab: "file",
		availableTabs: [],
		bottomSheet: false,
		cwd: "/work",
		workspaceId: "/work",
		dockPreviewBounds: null,
		floatingTabs: [],
		isOpen: false,
		isResizing: false,
		knowledgeHistory: false,
		maxWidth: 800,
		mainTabListRef: { current: null },
		minWidth: 320,
		mountedTabs: [],
		narrowSheet: false,
		overflowTabs: [],
		panelRef: { current: null },
		restorableTabs: [],
		showTabPicker: false,
		standalone: { available: true, enabled: true, keys: new Set(["file"]), active: "file" },
		tabItems: [],
		width: 360,
	};
}

describe("ActivityPanelView standalone stage", () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		vi.stubGlobal(
			"ResizeObserver",
			class {
				observe(): void {}
				unobserve(): void {}
				disconnect(): void {}
			},
		);
		container = document.createElement("div");
		document.body.append(container);
		root = createRoot(container);
	});

	afterEach(() => {
		act(() => root.unmount());
		container.remove();
		vi.unstubAllGlobals();
	});

	it("shows the standalone entry button for the active split tab", () => {
		const viewActions = actions();
		const splitModel = {
			...model(),
			isOpen: true,
			standalone: { available: true, enabled: false, keys: new Set<"file">(), active: null },
			tabItems: [{ key: "file" as const, label: "文件" }],
		};
		act(() => {
			root.render(<ActivityPanelView actions={viewActions} Frame={frame} model={splitModel} />);
		});
		const button = container.querySelector<HTMLButtonElement>('button[aria-label="standalone.enter"]');
		expect(button).not.toBeNull();
		act(() => button?.click());
		expect(viewActions.onEnterStandalone).toHaveBeenCalledWith("file");
	});

	it("clears the immersive header and fills the page without a rounded bordered frame", () => {
		act(() => {
			root.render(<ActivityPanelView actions={actions()} Frame={frame} model={model()} />);
		});
		const stage = container.querySelector<HTMLElement>("[data-activity-standalone-stage]");
		expect(stage).not.toBeNull();
		// 顶栏浮在内容上方时，独立舞台必须让出顶栏高度，否则页签内容被页头压住。
		expect(stage?.className).toContain("[[data-header-overlay=true]_&]:top-13");
		expect(stage?.className).toContain("absolute inset-0 z-10");
		const panelFrame = stage?.querySelector<HTMLElement>('[data-testid="panel-frame"]');
		expect(panelFrame?.className).toContain("rounded-none");
		expect(panelFrame?.className).toContain("border-0");
	});
});
