// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActivityTabDefinition, ResolvedActivityTab } from "../../registry/types";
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

function resolvedTab(
	id: string,
	component: ActivityTabDefinition["component"],
): ResolvedActivityTab {
	const definition: ActivityTabDefinition = {
		id,
		source: "builtin",
		useMeta: () => ({ label: id }),
		component,
	};
	return { id, label: id, removable: true, pinned: false, source: "builtin", definition };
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

	it("keeps the standalone stage laid out but inert while the session tab is in front", () => {
		const standalone = { available: true, enabled: true, keys: new Set<"file">(["file"]), active: "file" as const };
		act(() => {
			root.render(
				<ActivityPanelView
					actions={actions()}
					Frame={frame}
					model={{ ...model(), standalone: { ...standalone, active: null } }}
				/>,
			);
		});
		const stage = container.querySelector<HTMLElement>("[data-activity-standalone-stage]");
		expect(stage).not.toBeNull();
		expect(stage?.classList.contains("hidden")).toBe(false);
		expect(stage?.classList.contains("invisible")).toBe(true);
		expect(stage?.classList.contains("pointer-events-none")).toBe(true);
		expect(stage?.hasAttribute("inert")).toBe(true);
		expect(stage?.getAttribute("aria-hidden")).toBe("true");
		expect(stage?.className).toContain("absolute inset-0 z-10");

		act(() => {
			root.render(
				<ActivityPanelView
					actions={actions()}
					Frame={frame}
					model={{ ...model(), standalone: { ...standalone, active: "file" } }}
				/>,
			);
		});
		expect(stage?.classList.contains("invisible")).toBe(false);
		expect(stage?.hasAttribute("inert")).toBe(false);
		expect(stage?.getAttribute("aria-hidden")).toBeNull();
	});

	it("switches standalone tabs without re-rendering mounted tab contents", () => {
		const renders = { file: 0, todo: 0 };
		function FileContent(): JSX.Element {
			renders.file += 1;
			return <div data-tab-content="file" />;
		}
		function TodoContent(): JSX.Element {
			renders.todo += 1;
			return <div data-tab-content="todo" />;
		}
		const mountedTabs = [resolvedTab("file", FileContent), resolvedTab("todo", TodoContent)];
		const sharedModel: ActivityPanelModel = {
			...model(),
			mountedTabs,
			tabItems: [
				{ key: "file", label: "Files" },
				{ key: "todo", label: "Todo" },
			],
			standalone: {
				available: true,
				enabled: true,
				keys: new Set<"file" | "todo">(["file", "todo"]),
				active: "file",
			},
		};
		const renderWithActive = (active: "file" | "todo" | null): void => {
			act(() => {
				root.render(
					<ActivityPanelView
						actions={actions()}
						Frame={frame}
						model={{ ...sharedModel, standalone: { ...sharedModel.standalone, active } }}
					/>,
				);
			});
		};

		renderWithActive("file");
		const fileContent = container.querySelector('[data-tab-content="file"]');
		const todoContent = container.querySelector('[data-tab-content="todo"]');
		expect(fileContent).not.toBeNull();
		expect(todoContent).not.toBeNull();
		expect(renders).toEqual({ file: 1, todo: 1 });

		renderWithActive("todo");
		expect(container.querySelector('[data-tab-content="file"]')).toBe(fileContent);
		expect(container.querySelector('[data-tab-content="todo"]')).toBe(todoContent);
		expect(renders).toEqual({ file: 1, todo: 1 });
		const fileWrapper = fileContent?.parentElement?.parentElement;
		const todoWrapper = todoContent?.parentElement?.parentElement;
		expect(fileWrapper?.classList.contains("invisible")).toBe(true);
		expect(todoWrapper?.classList.contains("invisible")).toBe(false);

		// 切回会话 tab：舞台整个隐藏但仍保持布局，不触发整块重排。
		renderWithActive(null);
		expect(renders).toEqual({ file: 1, todo: 1 });
		expect(container.querySelector("[data-activity-standalone-stage]")?.classList.contains("invisible")).toBe(true);
	});
});
