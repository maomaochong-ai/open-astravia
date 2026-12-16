// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	BACKGROUND_OUTPUT_VIRTUALIZE_THRESHOLD,
	BackgroundTaskStageView,
	type BackgroundTaskStageViewLabels,
	countOutputLines,
	splitOutputIntoDisplayLines,
} from "./BackgroundTaskStageView";
import {
	BackgroundTasksTabPanelView,
	type BackgroundTaskViewItem,
	type BackgroundWorkViewItem,
} from "./BackgroundTasksTabPanelView";

const STAGE_LABELS: BackgroundTaskStageViewLabels = {
	close: "Close",
	command: "Command",
	task: "Task",
	output: "Output",
	loadingOutput: "Loading full output…",
	noOutput: "No output",
	error: "Error",
	status: "Status",
	duration: "Duration",
	exitCode: "Exit code",
	cwd: "Working directory",
	processGroup: "Process group",
	progress: "Progress",
	usage: "Usage",
	server: "Server",
	tool: "Tool",
	stop: "Stop",
	copyOutput: "Copy output",
	copied: "Copied",
	jumpToBottom: "Jump to bottom",
	lineUnit: "lines",
	characterUnit: "chars",
	bashDescription: "Shell command running in the background",
	detachedDescription: "Detached process group",
	mcpDescription: "Remote task tracked over MCP",
};

const RUNNING_BASH: BackgroundTaskViewItem = {
	kind: "bash",
	id: "b1",
	command: "bun run dev",
	cwd: "/workspace/app",
	status: "running",
	tail: "listening on http://localhost:3000\nINLINE_TAIL_SHOULD_STAY_HIDDEN",
	statusIcon: "icon-[solar--refresh-linear] animate-spin",
	statusLabel: "Running",
	statusClassName: "text-emerald-400",
	durationLabel: "12s",
};

const COMPLETED_BASH: BackgroundTaskViewItem = {
	kind: "bash",
	id: "b2",
	command: "git status",
	cwd: "/workspace/app",
	status: "completed",
	exitCode: 0,
	tail: "On branch dev\nCLEAN_TREE_OUTPUT",
	statusIcon: "icon-[solar--check-circle-linear]",
	statusLabel: "Completed",
	statusClassName: "text-emerald-400",
	durationLabel: "1s",
};

describe("BackgroundTasksTabPanelView", () => {
	let host: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		class MockResizeObserver {
			observe() {}
			unobserve() {}
			disconnect() {}
		}
		vi.stubGlobal("ResizeObserver", MockResizeObserver);
		host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);
	});

	afterEach(() => {
		act(() => root.unmount());
		host.remove();
	});

	it("renders top-left task count alongside clearFinished, uses dot+text status without cards or inline output", () => {
		const onSelectItem = vi.fn();
		const onStop = vi.fn();
		const onClearFinished = vi.fn();

		act(() =>
			root.render(
				<BackgroundTasksTabPanelView
					items={[RUNNING_BASH, COMPLETED_BASH]}
					emptyLabel="No background tasks"
					taskCountLabel="2 tasks"
					clearFinishedLabel="Clear finished (1)"
					onClearFinished={onClearFinished}
					stopLabel="Stop"
					onStop={onStop}
					onSelectItem={onSelectItem}
				/>,
			),
		);

		expect(host.textContent).toContain("2 tasks");
		expect(host.textContent).toContain("Clear finished (1)");
		// Compact rows hide execution output by default.
		expect(host.textContent).not.toContain("INLINE_TAIL_SHOULD_STAY_HIDDEN");
		expect(host.textContent).not.toContain("CLEAN_TREE_OUTPUT");
		// No left status rail and no card shell.
		expect(host.innerHTML).not.toContain("w-[3px]");
		expect(host.innerHTML).not.toContain("rounded-xl border bg-card");
		// Active status dot carries live-dot class; finished status dot is static.
		expect(host.querySelectorAll(".astravia-live-dot")).toHaveLength(1);
		expect(host.textContent).toContain("Running");
		expect(host.textContent).toContain("Completed");
	});

	it("keeps showing task count on top-left even when no finished tasks can be cleared", () => {
		act(() =>
			root.render(
				<BackgroundTasksTabPanelView
					items={[RUNNING_BASH]}
					emptyLabel="No background tasks"
					taskCountLabel="1 task"
					clearFinishedLabel={null}
					onClearFinished={vi.fn()}
					stopLabel="Stop"
					onStop={vi.fn()}
				/>,
			),
		);

		expect(host.textContent).toContain("1 task");
		expect(host.textContent).not.toContain("Clear finished");
	});

	it("opens detail via row click and stops without opening detail via Stop button", () => {
		const selected: string[] = [];
		const stopped: Array<[string, string]> = [];

		act(() =>
			root.render(
				<BackgroundTasksTabPanelView
					items={[RUNNING_BASH, COMPLETED_BASH]}
					emptyLabel="No background tasks"
					taskCountLabel="2 tasks"
					clearFinishedLabel="Clear finished (1)"
					onClearFinished={() => {}}
					stopLabel="Stop"
					onStop={(id, kind) => stopped.push([id, kind])}
					onSelectItem={(item: BackgroundWorkViewItem) => selected.push(item.id)}
				/>,
			),
		);

		const stopButton = host.querySelector<HTMLButtonElement>('button[aria-label="Stop"]');
		expect(stopButton).not.toBeNull();
		act(() => stopButton?.click());
		expect(stopped).toEqual([["b1", "bash"]]);
		expect(selected).toEqual([]);

		const rowButtons = [...host.querySelectorAll<HTMLButtonElement>("button")].filter((button) =>
			button.textContent?.includes("git status"),
		);
		expect(rowButtons).toHaveLength(1);
		act(() => rowButtons[0]?.click());
		expect(selected).toEqual(["b2"]);
	});
});

describe("BackgroundTaskStageView", () => {
	let host: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		class MockResizeObserver {
			observe() {}
			unobserve() {}
			disconnect() {}
		}
		vi.stubGlobal("ResizeObserver", MockResizeObserver);
		host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);
	});

	afterEach(() => {
		act(() => root.unmount());
		host.remove();
	});

	it("splits mega-lines into bounded display segments without losing content", () => {
		const megaLine = "x".repeat(4500);
		const lines = splitOutputIntoDisplayLines(`head\n${megaLine}\ntail\n`, 2000);
		expect(lines).toHaveLength(5);
		expect(lines[0]).toBe("head");
		expect(lines[1]?.length).toBe(2000);
		expect(lines[2]?.length).toBe(2000);
		expect(lines[3]?.length).toBe(500);
		expect(lines[4]).toBe("tail");
		expect(countOutputLines(`head\n${megaLine}\ntail\n`)).toBe(3);
	});

	it("renders full output and metadata inside StageDialogContent and closes cleanly", () => {
		let closedCount = 0;

		act(() =>
			root.render(
				<BackgroundTaskStageView
					item={COMPLETED_BASH}
					outputText={"first line\nsecond line\nfinal line"}
					labels={STAGE_LABELS}
					onClose={() => {
						closedCount += 1;
					}}
					onStop={() => {}}
				/>,
			),
		);

		const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
		expect(dialog).not.toBeNull();
		expect(dialog?.textContent).toContain("b2");
		expect(dialog?.textContent).toContain("git status");
		expect(dialog?.textContent).toContain("first line");
		expect(dialog?.textContent).toContain("final line");
		expect(dialog?.textContent).toContain("/workspace/app");

		const closeButton = dialog?.querySelector<HTMLButtonElement>('button[aria-label="Close"]');
		expect(closeButton).not.toBeNull();
		act(() => closeButton?.click());
		expect(closedCount).toBe(1);
	});

	it("virtualizes large outputs so only visible lines are mounted in the DOM", () => {
		const clientHeightSpy = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(460);
		const clientWidthSpy = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(640);
		try {
			const totalLines = BACKGROUND_OUTPUT_VIRTUALIZE_THRESHOLD + 400;
			const largeOutput = Array.from({ length: totalLines }, (_, i) => `log line ${i + 1}`).join("\n");

			act(() =>
				root.render(
					<BackgroundTaskStageView
						item={COMPLETED_BASH}
						outputText={largeOutput}
						labels={STAGE_LABELS}
						onClose={vi.fn()}
						onStop={vi.fn()}
					/>,
				),
			);

			const scroller = document.querySelector<HTMLElement>('[data-output-virtualized="true"]');
			expect(scroller).not.toBeNull();
			const renderedRows = scroller?.querySelectorAll("[data-index]") ?? [];
			expect(renderedRows.length).toBeGreaterThan(0);
			expect(renderedRows.length).toBeLessThan(totalLines / 2);
			expect(scroller?.textContent).toContain("log line 1");
		} finally {
			clientHeightSpy.mockRestore();
			clientWidthSpy.mockRestore();
		}
	});
});
