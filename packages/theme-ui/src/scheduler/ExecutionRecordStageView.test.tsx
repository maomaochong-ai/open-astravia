// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	type ExecutionRecordDetailView,
	ExecutionRecordStageView,
	type ExecutionRecordStageViewLabels,
} from "./ExecutionRecordStageView";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
	(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			unobserve() {}
			disconnect() {}
		},
	);
	host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
});

afterEach(() => {
	act(() => root.unmount());
	host.remove();
	vi.unstubAllGlobals();
});

const LABELS: ExecutionRecordStageViewLabels = {
	close: "Close",
	title: "Run details",
	status: "Status",
	reason: "Reason",
	startedAt: "Time",
	duration: "Duration",
	noDuration: "—",
	missed: "Missed",
	error: "Error",
	notifyError: "Notification error",
	precheckOutput: "Pre-check output",
	noPrecheckOutput: "No pre-check output",
	copyOutput: "Copy output",
	copied: "Copied",
};

const RECORD: ExecutionRecordDetailView = {
	id: "record-1",
	status: "skipped",
	statusLabel: "Skipped",
	reasonLabel: "The run condition was not met",
	startedAtLabel: "12/17 09:30",
	durationLabel: "1.2s",
	missedSummary: null,
	error: undefined,
	notifyError: undefined,
	precheckOutput: "no open issues\nline 2",
};

describe("ExecutionRecordStageView", () => {
	it("shows the reason, duration and full pre-check output for a skipped run", async () => {
		const writeText = vi.fn(async () => {});
		Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
		const closed = vi.fn();
		act(() => root.render(<ExecutionRecordStageView record={RECORD} labels={LABELS} onClose={closed} />));
		expect(document.body.textContent).toContain("Run details");
		expect(document.body.textContent).toContain("The run condition was not met");
		expect(document.body.textContent).toContain("1.2s");
		expect(document.body.textContent).toContain("no open issues");
		expect(document.body.textContent).toContain("line 2");
		const copy = [...document.querySelectorAll<HTMLButtonElement>("button")].find((button) =>
			button.textContent?.includes("Copy output"),
		);
		expect(copy).toBeDefined();
		await act(async () => copy?.click());
		expect(writeText).toHaveBeenCalledWith("no open issues\nline 2");
	});
});
