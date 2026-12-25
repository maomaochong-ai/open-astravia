// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CanvasDock } from "../src/canvas/CanvasDock";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({
		t: (key: string, values?: { percent?: number }) =>
			values?.percent === undefined ? key : `${key}:${values.percent}`,
		locale: "zh",
	}),
}));

describe("CanvasDock (upstream bottom bar)", () => {
	afterEach(cleanup);

	it("renders tools, auto layout and no history or quick-create entries", () => {
		const onToolChange = vi.fn();
		const onAutoLayout = vi.fn();
		const { container } = render(
			<CanvasDock activeTool="select" onToolChange={onToolChange} onAutoLayout={onAutoLayout} />,
		);

		const bar = screen.getByTestId("canvas-dock");
		expect(bar.className).toContain("otv-canvas-bottom-bar");
		expect(bar.querySelector(".otv-canvas-bottom-bar-track")).toBeTruthy();
		expect(bar.querySelectorAll(".otv-canvas-bottom-bar-sep").length).toBeGreaterThan(0);

		fireEvent.click(screen.getByTestId("canvas-dock-tool-pan"));
		expect(onToolChange).toHaveBeenCalledWith("pan");
		fireEvent.click(screen.getByTestId("canvas-auto-layout-btn"));
		expect(onAutoLayout).toHaveBeenCalledOnce();
		expect(screen.queryByTestId("canvas-dock-history-undo")).toBeNull();
		expect(container.querySelector(".otv-canvas-dock-popover")).toBeNull();
	});

	it("switches views through the view popover and closes on Escape", () => {
		const onViewModeChange = vi.fn();
		const onOpenInteractive = vi.fn();
		render(
			<CanvasDock
				activeTool="select"
				onToolChange={vi.fn()}
				viewMode="canvas"
				onViewModeChange={onViewModeChange}
				onOpenInteractive={onOpenInteractive}
			/>,
		);

		fireEvent.click(screen.getByTestId("canvas-dock-view-trigger"));
		expect(screen.getByTestId("canvas-dock-view-popover")).toBeTruthy();
		expect(screen.getByTestId("canvas-view-canvas").getAttribute("aria-checked")).toBe("true");
		expect(document.activeElement).toBe(screen.getByTestId("canvas-view-canvas"));
		fireEvent.keyDown(screen.getByTestId("canvas-dock-view-popover"), { key: "ArrowDown" });
		expect(document.activeElement).toBe(screen.getByTestId("canvas-view-storyboard"));
		fireEvent.keyDown(screen.getByTestId("canvas-dock-view-popover"), { key: "End" });
		expect(document.activeElement).toBe(screen.getByTestId("canvas-view-interactive"));
		expect(screen.getByTestId("canvas-view-interactive").getAttribute("aria-checked")).toBe("false");
		fireEvent.click(screen.getByTestId("canvas-view-storyboard"));
		expect(onViewModeChange).toHaveBeenCalledWith("storyboard");
		expect(screen.queryByTestId("canvas-dock-view-popover")).toBeNull();

		fireEvent.click(screen.getByTestId("canvas-dock-view-trigger"));
		fireEvent.click(screen.getByTestId("canvas-view-interactive"));
		expect(onOpenInteractive).toHaveBeenCalledOnce();
		expect(onViewModeChange).toHaveBeenCalledTimes(1);

		fireEvent.click(screen.getByTestId("canvas-dock-view-trigger"));
		fireEvent.keyDown(window, { key: "Escape" });
		expect(screen.queryByTestId("canvas-dock-view-popover")).toBeNull();
	});

	it("renders the interactive entry only when onOpenInteractive is provided", () => {
		render(<CanvasDock activeTool="select" onToolChange={vi.fn()} viewMode="canvas" onViewModeChange={vi.fn()} />);
		fireEvent.click(screen.getByTestId("canvas-dock-view-trigger"));
		expect(screen.queryByTestId("canvas-view-interactive")).toBeNull();
	});

	it("routes zoom slider, preset, fit view and minimap from the zoom popover", () => {
		const onSetZoom = vi.fn();
		const onFitView = vi.fn();
		const onToggleMinimap = vi.fn();
		render(
			<CanvasDock
				activeTool="select"
				onToolChange={vi.fn()}
				zoomPercent={125}
				onSetZoom={onSetZoom}
				onFitView={onFitView}
				minimapVisible
				onToggleMinimap={onToggleMinimap}
			/>,
		);

		const trigger = screen.getByTestId("canvas-dock-zoom-trigger");
		expect(trigger.textContent).toContain("125%");
		fireEvent.click(trigger);
		expect(document.activeElement).toBe(screen.getByTestId("canvas-dock-zoom-slider"));

		const slider = screen.getByTestId("canvas-dock-zoom-slider") as HTMLInputElement;
		expect(slider.min).toBe("25");
		expect(slider.max).toBe("200");
		expect(slider.value).toBe("125");
		fireEvent.change(slider, { target: { value: "150" } });
		expect(onSetZoom).toHaveBeenCalledWith(150);

		fireEvent.click(screen.getByTestId("canvas-dock-zoom-preset-100"));
		expect(onSetZoom).toHaveBeenCalledWith(100);
		expect(screen.queryByTestId("canvas-dock-zoom-popover")).toBeNull();

		fireEvent.click(screen.getByTestId("canvas-dock-zoom-trigger"));
		fireEvent.click(screen.getByTestId("canvas-dock-minimap-toggle"));
		expect(onToggleMinimap).toHaveBeenCalledOnce();

		fireEvent.click(screen.getByTestId("canvas-dock-zoom-fit"));
		expect(onFitView).toHaveBeenCalledOnce();
	});

	it("renders run-all inside the bar with running and disabled states", () => {
		const onRunAll = vi.fn();
		const { rerender } = render(
			<CanvasDock activeTool="select" onToolChange={vi.fn()} nodeCount={2} onRunAll={onRunAll} />,
		);
		const runButton = screen.getByTestId("canvas-run-all-btn") as HTMLButtonElement;
		expect(runButton.closest(".otv-canvas-bottom-bar")).toBeTruthy();
		expect(runButton.disabled).toBe(false);
		fireEvent.click(runButton);
		expect(onRunAll).toHaveBeenCalledOnce();

		rerender(
			<CanvasDock
				activeTool="select"
				onToolChange={vi.fn()}
				nodeCount={2}
				runCount={1}
				onRunAll={onRunAll}
			/>,
		);
		expect((screen.getByTestId("canvas-run-all-btn") as HTMLButtonElement).disabled).toBe(true);
		expect(screen.getByTestId("canvas-run-all-btn").className).toContain("otv-bar-run-btn");

		rerender(
			<CanvasDock
				activeTool="select"
				onToolChange={vi.fn()}
				nodeCount={2}
				onRunAll={onRunAll}
				runDisabledReason="missing prompt"
			/>,
		);
		expect((screen.getByTestId("canvas-run-all-btn") as HTMLButtonElement).disabled).toBe(true);
		expect(screen.getByTestId("canvas-run-all-btn").getAttribute("title")).toBe("missing prompt");
		expect(screen.getByRole("status").textContent).toBe("missing prompt");
	});

	it("runs the current director branch and offers a run-all scope menu when other branches exist", () => {
		const onRunAll = vi.fn();
		const onRunNodeIds = vi.fn();
		const { rerender } = render(
			<CanvasDock
				activeTool="select"
				onToolChange={vi.fn()}
				nodeCount={3}
				onRunAll={onRunAll}
				onRunNodeIds={onRunNodeIds}
				directorBranches={{ current: new Set(["vid-1"]), other: new Set(["vid-old"]) }}
			/>,
		);
		const runButton = screen.getByTestId("canvas-run-all-btn");
		expect(runButton.getAttribute("aria-label")).toBe("canvas.run.current");
		fireEvent.click(runButton);
		expect(onRunNodeIds).toHaveBeenCalledWith(["vid-1"]);
		expect(onRunAll).not.toHaveBeenCalled();

		fireEvent.click(screen.getByTestId("director-run-options"));
		expect(screen.getByTestId("director-run-menu")).toBeTruthy();
		fireEvent.click(screen.getByTestId("director-run-all"));
		expect(onRunAll).toHaveBeenCalledOnce();
		expect(screen.queryByTestId("director-run-menu")).toBeNull();

		rerender(
			<CanvasDock
				activeTool="select"
				onToolChange={vi.fn()}
				nodeCount={3}
				onRunAll={onRunAll}
				onRunNodeIds={onRunNodeIds}
				directorBranches={{ current: new Set(), other: new Set(["vid-old"]) }}
			/>,
		);
		expect((screen.getByTestId("canvas-run-all-btn") as HTMLButtonElement).disabled).toBe(true);
		expect(screen.getByTestId("canvas-run-all-btn").getAttribute("title")).toBe("canvas.run.noShots");
	});

	it("hides the run scope menu when the director has no other branch", () => {
		render(
			<CanvasDock
				activeTool="select"
				onToolChange={vi.fn()}
				nodeCount={3}
				onRunAll={vi.fn()}
				onRunNodeIds={vi.fn()}
				directorBranches={{ current: new Set(["vid-1"]), other: new Set() }}
			/>,
		);
		expect(screen.queryByTestId("director-run-options")).toBeNull();
	});

	it("collapses input device modes into the dock popover instead of inline buttons", () => {
		const onInputModeChange = vi.fn();
		render(
			<CanvasDock
				activeTool="select"
				onToolChange={vi.fn()}
				inputMode="auto"
				onInputModeChange={onInputModeChange}
			/>,
		);
		const track = screen.getByTestId("canvas-dock").querySelector(".otv-canvas-bottom-bar-track") as HTMLElement;
		// Only the trigger lives in the bar; the three options are inside the popover.
		expect(track.querySelectorAll('[data-testid^="canvas-input-mode-option-"]')).toHaveLength(0);
		fireEvent.click(screen.getByTestId("canvas-input-mode-btn"));
		const popover = screen.getByTestId("canvas-dock-input-popover");
		expect(popover.querySelectorAll('[role="menuitemradio"]')).toHaveLength(3);
		expect(screen.getByTestId("canvas-input-mode-option-auto").getAttribute("aria-checked")).toBe("true");
		fireEvent.click(screen.getByTestId("canvas-input-mode-option-trackpad"));
		expect(onInputModeChange).toHaveBeenCalledWith("trackpad");
		expect(screen.queryByTestId("canvas-dock-input-popover")).toBeNull();
	});
});
