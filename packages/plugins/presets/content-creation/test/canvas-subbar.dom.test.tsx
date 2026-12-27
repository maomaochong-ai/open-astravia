// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CanvasSubBar, type CanvasSubBarProps } from "../src/canvas/CanvasSubBar";
import { createContentProject } from "../src/project/types";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({
		t: (key: string, values?: { count?: number; index?: number; name?: string }) => {
			if (values?.count !== undefined) return `${key}:${values.count}`;
			if (values?.index !== undefined) return `${key}:${values.index}`;
			if (values?.name !== undefined) return `${key}:${values.name}`;
			return key;
		},
	}),
}));

function createProjectWithJobs() {
	const project = createContentProject("C:\\workspace");
	project.workflow.title = "Launch campaign";
	project.graph.nodes = [
		{ id: "n1", kind: "prompt", position: { x: 0, y: 0 }, status: "running", data: {} },
		{ id: "n2", kind: "prompt", position: { x: 200, y: 0 }, status: "failed", data: {} },
	];
	project.jobs = [
		{
			id: "j1",
			nodeId: "n1",
			provider: "openai",
			model: "image-1",
			status: "running",
			progress: 0.4,
			createdAt: "2026-01-01T00:00:00.000Z",
			updatedAt: "2026-01-01T00:00:00.000Z",
		},
		{
			id: "j2",
			nodeId: "n2",
			provider: "openai",
			model: "image-1",
			status: "failed",
			progress: 0,
			error: "failed",
			createdAt: "2026-01-01T00:00:00.000Z",
			updatedAt: "2026-01-01T00:00:00.000Z",
		},
	];
	return project;
}

function renderSubBar(overrides: Partial<CanvasSubBarProps> = {}) {
	const props: CanvasSubBarProps = {
		project: createProjectWithJobs(),
		canvasState: {
			activeCanvasId: "default",
			canvases: [
				{ id: "default", name: "", nodeCount: 2 },
				{ id: "canvas-2", name: "分镜 B", nodeCount: 5 },
			],
		},
		history: { canUndo: false, canRedo: false },
		onSwitchCanvas: vi.fn(),
		onCreateCanvas: vi.fn(),
		onRenameCanvas: vi.fn(),
		onDeleteCanvas: vi.fn(),
		onUndo: vi.fn(),
		onRedo: vi.fn(),
		onFitContent: vi.fn(),
		onFocusNodes: vi.fn(),
		onResetZoom: vi.fn(),
		onOpenSettings: vi.fn(),
		onOpenStudio: vi.fn(),
		onOpenRemake: vi.fn(),
		onOpenEditor: vi.fn(),
		...overrides,
	};
	render(<CanvasSubBar {...props} />);
	return props;
}

describe("CanvasSubBar", () => {
	afterEach(cleanup);

	it("switches, creates, renames and deletes canvases from the switcher", async () => {
		const props = renderSubBar();

		expect(screen.getByTestId("canvas-sub-bar")).toBeTruthy();
		expect(screen.getByText("canvas.tabs.defaultName")).toBeTruthy();

		fireEvent.click(screen.getByTestId("add-canvas-btn"));
		expect(props.onCreateCanvas).toHaveBeenCalledWith("canvas.tabs.newName:3");

		fireEvent.click(screen.getByTestId("canvas-switcher-btn"));
		expect(screen.getByTestId("canvas-switcher-popover")).toBeTruthy();
		expect(screen.getByTestId("canvas-menu-item-canvas-2").textContent).toContain("5");
		fireEvent.click(screen.getByTestId("canvas-menu-item-canvas-2"));
		expect(props.onSwitchCanvas).toHaveBeenCalledWith("canvas-2");
		expect(screen.queryByTestId("canvas-switcher-popover")).toBeNull();
		expect(document.activeElement).toBe(screen.getByTestId("canvas-switcher-btn"));

		fireEvent.click(screen.getByTestId("canvas-switcher-btn"));
		fireEvent.click(screen.getByTestId("rename-canvas-btn-canvas-2"));
		const input = screen.getByRole("textbox", { name: "canvas.tabs.rename" });
		fireEvent.change(input, { target: { value: "分镜 C" } });
		fireEvent.keyDown(input, { key: "Enter" });
		expect(props.onRenameCanvas).toHaveBeenCalledWith("canvas-2", "分镜 C");

		fireEvent.click(screen.getByTestId("delete-canvas-btn-canvas-2"));
		expect(screen.getByTestId("delete-canvas-confirm-dialog")).toBeTruthy();
		expect(screen.getByTestId("delete-canvas-confirm-summary")).toBeTruthy();
		expect(props.onDeleteCanvas).not.toHaveBeenCalled();
		fireEvent.click(screen.getByTestId("confirm-dialog-confirm"));
		await waitFor(() => expect(props.onDeleteCanvas).toHaveBeenCalledWith("canvas-2"));
		await waitFor(() => expect(screen.queryByTestId("delete-canvas-confirm-dialog")).toBeNull());
		expect(document.activeElement).toBe(screen.getByTestId("canvas-switcher-btn"));
	});

	it("keeps rename Escape scoped to the input and closes popovers on Escape", () => {
		renderSubBar();

		fireEvent.click(screen.getByTestId("canvas-switcher-btn"));
		fireEvent.click(screen.getByTestId("rename-canvas-btn-canvas-2"));
		const input = screen.getByRole("textbox", { name: "canvas.tabs.rename" });
		fireEvent.keyDown(input, { key: "Escape" });
		// Esc cancels only the rename; the switcher stays open.
		expect(screen.getByTestId("canvas-switcher-popover")).toBeTruthy();
		expect(screen.queryByRole("textbox", { name: "canvas.tabs.rename" })).toBeNull();

		fireEvent.keyDown(document, { key: "Escape" });
		expect(screen.queryByTestId("canvas-switcher-popover")).toBeNull();
	});

	it("closes popovers on outside pointerdown and hides delete for a single canvas", () => {
		renderSubBar({
			canvasState: { activeCanvasId: "default", canvases: [{ id: "default", name: "" }] },
		});

		fireEvent.click(screen.getByTestId("canvas-switcher-btn"));
		expect(screen.getByTestId("canvas-switcher-popover")).toBeTruthy();
		expect(screen.queryByTestId("delete-canvas-btn-default")).toBeNull();
		fireEvent.pointerDown(document.body);
		expect(screen.queryByTestId("canvas-switcher-popover")).toBeNull();
	});

	it("opens the save-template input from the more menu and submits the entered name", () => {
		const onSaveTemplate = vi.fn();
		renderSubBar({ onSaveTemplate });

		expect(screen.queryByTestId("subbar-save-template-btn")).toBeNull();
		fireEvent.click(screen.getByTestId("subbar-more-btn"));
		fireEvent.click(screen.getByTestId("subbar-save-template-btn"));
		const input = screen.getByLabelText("studio.templates.custom.placeholder");
		fireEvent.change(input, { target: { value: "我的模板" } });
		fireEvent.keyDown(input, { key: "Enter" });
		expect(onSaveTemplate).toHaveBeenCalledWith("我的模板");
	});

	it("closes an open popover when another sub-bar control is clicked and returns focus on Escape", () => {
		renderSubBar();

		fireEvent.click(screen.getByTestId("canvas-switcher-btn"));
		expect(screen.getByTestId("canvas-switcher-popover")).toBeTruthy();
		fireEvent.pointerDown(screen.getByTestId("undo-btn"));
		expect(screen.queryByTestId("canvas-switcher-popover")).toBeNull();

		fireEvent.click(screen.getByTestId("canvas-switcher-btn"));
		fireEvent.keyDown(document, { key: "Escape" });
		expect(screen.queryByTestId("canvas-switcher-popover")).toBeNull();
		expect(document.activeElement).toBe(screen.getByTestId("canvas-switcher-btn"));
	});

	it("navigates more-menu items with arrow keys", () => {
		renderSubBar();

		fireEvent.click(screen.getByTestId("subbar-more-btn"));
		const menu = screen.getByRole("menu");
		fireEvent.keyDown(menu, { key: "ArrowDown" });
		const items = Array.from(menu.querySelectorAll('[role="menuitem"]:not([disabled])')) as HTMLButtonElement[];
		expect(document.activeElement).toBe(items[0]);
		fireEvent.keyDown(menu, { key: "ArrowDown" });
		expect(document.activeElement).toBe(items[1]);
		fireEvent.keyDown(menu, { key: "End" });
		expect(document.activeElement).toBe(items[items.length - 1]);
		fireEvent.keyDown(menu, { key: "Home" });
		expect(document.activeElement).toBe(items[0]);
	});

	it("renders the active job count badge for narrow layouts", () => {
		renderSubBar();
		expect(screen.getByTestId("subbar-jobs-count").textContent).toBe("1");
	});

	it("exposes the export action as an icon-only control", () => {
		const onExport = vi.fn();
		renderSubBar({ onExport });
		const button = screen.getByTestId("subbar-export-btn");

		expect(button.className).toContain("cc-subbar-icon-btn");
		expect(button.className).not.toContain("cc-subbar-label-actions");
		expect(button.textContent ?? "").toBe("");
		fireEvent.click(button);
		expect(onExport).toHaveBeenCalledOnce();
	});

	it("reflects undo/redo state and routes to the shared history actions", () => {
		const props = renderSubBar({ history: { canUndo: true, canRedo: false } });

		const undo = screen.getByTestId("undo-btn") as HTMLButtonElement;
		const redo = screen.getByTestId("redo-btn") as HTMLButtonElement;
		expect(undo.disabled).toBe(false);
		expect(redo.disabled).toBe(true);
		fireEvent.click(undo);
		expect(props.onUndo).toHaveBeenCalledOnce();
		fireEvent.click(redo);
		expect(props.onRedo).not.toHaveBeenCalled();
	});

	it("shows active jobs and focuses their nodes from the queue popover", () => {
		const props = renderSubBar();

		const pill = screen.getByLabelText("subbar.jobs.active:1");
		expect(pill.textContent).toContain("subbar.jobs.active:1");
		expect(pill.className).toContain("cc-badge-accent");
		fireEvent.click(pill);
		expect(screen.getByTestId("subbar-jobs-popover")).toBeTruthy();
		expect(screen.getByTestId("subbar-job-item-j1").getAttribute("data-status")).toBe("running");
		expect(screen.getByTestId("subbar-job-item-j2").getAttribute("data-status")).toBe("failed");
		const focusButton = screen.getByTestId("subbar-job-item-j1").querySelector("button");
		fireEvent.click(focusButton as HTMLButtonElement);
		expect(props.onFocusNodes).toHaveBeenCalledWith(["n1"]);
	});

	it("cancels an active job from the queue popover", () => {
		const onCancelJob = vi.fn();
		renderSubBar({ onCancelJob });
		fireEvent.click(screen.getByTestId("subbar-jobs-pill"));
		fireEvent.click(screen.getByTestId("subbar-job-cancel-j1"));
		expect(onCancelJob).toHaveBeenCalledWith("j1");
		expect(screen.queryByTestId("subbar-job-cancel-j2")).toBeNull();
	});

	it("renders the sync status pill and retries failed saves", () => {
		const onRetrySave = vi.fn();
		renderSubBar({ saveState: "saved" });
		expect(screen.getByTestId("subbar-sync-pill").textContent).toContain("subbar.sync.saved");
		cleanup();
		renderSubBar({ saveState: "saving" });
		expect(screen.getByTestId("subbar-sync-pill").textContent).toContain("subbar.sync.saving");
		cleanup();
		renderSubBar({ saveState: "error", onRetrySave });
		fireEvent.click(screen.getByTestId("subbar-sync-retry"));
		expect(onRetrySave).toHaveBeenCalledOnce();
	});

	it("opens branch comparison from the project menu and disables it without branch data", () => {
		const onOpenBranchCompare = vi.fn();
		renderSubBar({ onOpenBranchCompare, branchCompareSummary: null });
		fireEvent.click(screen.getByTestId("subbar-more-btn"));
		const disabledItem = screen.getByTestId("subbar-branch-compare-btn") as HTMLButtonElement;
		expect(disabledItem.disabled).toBe(true);
		expect(disabledItem.textContent).toContain("projectMenu.action.branchCompare");
		fireEvent.click(disabledItem);
		expect(onOpenBranchCompare).not.toHaveBeenCalled();
		cleanup();

		renderSubBar({ onOpenBranchCompare, branchCompareSummary: { current: 3, other: 2 } });
		fireEvent.click(screen.getByTestId("subbar-more-btn"));
		const item = screen.getByTestId("subbar-branch-compare-btn") as HTMLButtonElement;
		expect(item.disabled).toBe(false);
		expect(item.textContent).toContain("projectMenu.branchCompareMeta");
		fireEvent.click(item);
		expect(onOpenBranchCompare).toHaveBeenCalledOnce();
	});

	it("exposes project actions in the more menu", () => {
		const props = renderSubBar();

		fireEvent.click(screen.getByTestId("subbar-more-btn"));
		fireEvent.click(screen.getByRole("menuitem", { name: "projectMenu.action.fitContent" }));
		expect(props.onFitContent).toHaveBeenCalledOnce();

		fireEvent.click(screen.getByTestId("subbar-more-btn"));
		fireEvent.click(screen.getByRole("menuitem", { name: /projectMenu\.action\.resetZoom/ }));
		expect(props.onResetZoom).toHaveBeenCalledOnce();

		fireEvent.click(screen.getByTestId("subbar-more-btn"));
		fireEvent.click(screen.getByRole("menuitem", { name: "projectMenu.action.workspace" }));
		expect(props.onOpenStudio).toHaveBeenCalledOnce();

		fireEvent.click(screen.getByTestId("subbar-more-btn"));
		fireEvent.click(screen.getByRole("menuitem", { name: "studio.nav.remake" }));
		expect(props.onOpenRemake).toHaveBeenCalledOnce();

		fireEvent.click(screen.getByTestId("subbar-more-btn"));
		fireEvent.click(screen.getByRole("menuitem", { name: "connectionMenu.item.editor" }));
		expect(props.onOpenEditor).toHaveBeenCalledOnce();

		fireEvent.click(screen.getByTestId("subbar-more-btn"));
		fireEvent.click(screen.getByRole("menuitem", { name: "projectMenu.action.settings" }));
		expect(props.onOpenSettings).toHaveBeenCalledOnce();
	});

	it("cancels canvas deletion from the confirm dialog and returns focus to the switcher", () => {
		const props = renderSubBar();

		fireEvent.click(screen.getByTestId("canvas-switcher-btn"));
		fireEvent.click(screen.getByTestId("delete-canvas-btn-canvas-2"));
		expect(screen.getByTestId("delete-canvas-confirm-dialog")).toBeTruthy();
		expect(screen.getByTestId("delete-canvas-confirm-summary").textContent).toContain("5");
		expect(screen.queryByTestId("canvas-switcher-popover")).toBeNull();

		fireEvent.click(screen.getByTestId("confirm-dialog-cancel"));
		expect(props.onDeleteCanvas).not.toHaveBeenCalled();
		expect(screen.queryByTestId("delete-canvas-confirm-dialog")).toBeNull();
		expect(document.activeElement).toBe(screen.getByTestId("canvas-switcher-btn"));
	});

	it("shows an error and retries when canvas deletion fails", async () => {
		const onDeleteCanvas = vi
			.fn()
			.mockRejectedValueOnce(new Error("permission denied"))
			.mockResolvedValueOnce(undefined);
		renderSubBar({ onDeleteCanvas });

		fireEvent.click(screen.getByTestId("canvas-switcher-btn"));
		fireEvent.click(screen.getByTestId("delete-canvas-btn-canvas-2"));
		fireEvent.click(screen.getByTestId("confirm-dialog-confirm"));

		await waitFor(() => expect(onDeleteCanvas).toHaveBeenCalledTimes(1));
		expect(screen.getByTestId("delete-canvas-confirm-dialog")).toBeTruthy();
		expect(screen.getByText("permission denied")).toBeTruthy();
		const confirm = screen.getByTestId("confirm-dialog-confirm");
		expect(confirm.textContent).toBe("subbar.canvas.deleteRetry");

		fireEvent.click(confirm);
		await waitFor(() => expect(onDeleteCanvas).toHaveBeenCalledTimes(2));
		await waitFor(() => expect(screen.queryByTestId("delete-canvas-confirm-dialog")).toBeNull());
	});

	it("marks duplicate canvas names with their position ordinal", () => {
		renderSubBar({
			canvasState: {
				activeCanvasId: "default",
				canvases: [
					{ id: "default", name: "主画布", nodeCount: 2 },
					{ id: "canvas-copy", name: "主画布", nodeCount: 1 },
				],
			},
		});
		fireEvent.click(screen.getByTestId("canvas-switcher-btn"));
		const popover = screen.getByTestId("canvas-switcher-popover");
		const ordinals = Array.from(popover.querySelectorAll(".cc-canvas-switcher-ordinal")).map((el) => el.textContent);
		expect(ordinals).toEqual(["#1", "#2"]);
	});

	it("shows the current-canvas badge and active notice for the active canvas", () => {
		const canvases = [
			{ id: "default", name: "", nodeCount: 2 },
			{ id: "canvas-2", name: "分镜 B", nodeCount: 5 },
		];
		renderSubBar({
			canvasState: { activeCanvasId: "canvas-2", canvases },
		});

		fireEvent.click(screen.getByTestId("canvas-switcher-btn"));
		fireEvent.click(screen.getByTestId("delete-canvas-btn-canvas-2"));
		const summary = screen.getByTestId("delete-canvas-confirm-summary");
		expect(summary.textContent).toContain("subbar.canvas.deleteActiveBadge");
		expect(summary.textContent).toContain("subbar.canvas.deleteActiveNotice");
		expect(summary.textContent).toContain("subbar.canvas.deletePluralCount:2");
	});
});
