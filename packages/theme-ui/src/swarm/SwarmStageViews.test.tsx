// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	type SwarmEndStageLabels,
	SwarmEndStageView,
	type SwarmRestartStageLabels,
	SwarmRestartStageView,
} from "./SwarmStageViews";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
	(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
	host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
});

afterEach(() => {
	act(() => root.unmount());
	host.remove();
});

const button = (name: string): HTMLButtonElement => {
	const found = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
		(b) => b.textContent === name || b.getAttribute("aria-label") === name,
	);
	if (!found) throw new Error(`no button ${name}`);
	return found;
};

const END_LABELS: SwarmEndStageLabels = {
	eyebrow: "End swarm",
	tag: "Changes kept",
	title: (workers) => `${workers} workers have changes that have not landed`,
	description: "Land them into your folder, look at each, or discard them. Discarded changes can't be restored.",
	files: (count) => `${count} files`,
	landAll: "Land all",
	reviewEach: "Review each",
	discardAll: "Discard all",
	keepRunning: "Not yet",
	close: "Close",
};

const RESTART_LABELS: SwarmRestartStageLabels = {
	eyebrow: "Swarm paused",
	tag: "Interrupted",
	title: "The swarm was interrupted by a restart",
	unfinished: (count) => `${count} workers did not finish`,
	description: "Nothing restarts on its own.",
	continue: "Continue",
	end: "End swarm",
	later: "Later",
	close: "Close",
};

const WORKERS = [
	{ id: "parser", name: "parser", dispatchIndex: 2, unlandedFiles: 3 },
	{ id: "api", name: "api", dispatchIndex: 1, unlandedFiles: 1 },
];

describe("SwarmEndStageView", () => {
	it("lists each worker's unlanded files and reports the chosen action", () => {
		const chosen: string[] = [];
		const handlers = {
			onLandAll: () => chosen.push("land"),
			onReviewEach: () => chosen.push("review"),
			onDiscardAll: () => chosen.push("discard"),
			onClose: () => chosen.push("close"),
		};
		act(() => root.render(<SwarmEndStageView open workers={WORKERS} labels={END_LABELS} {...handlers} />));
		expect(document.body.textContent).toContain("@parser");
		expect(document.body.textContent).toContain("3 files");
		act(() => button("Land all").click());
		act(() => button("Review each").click());
		act(() => button("Discard all").click());
		act(() => button("Not yet").click());
		expect(chosen).toEqual(["land", "review", "discard", "close"]);
	});

	it("disables every choice while one is running", () => {
		act(() =>
			root.render(
				<SwarmEndStageView
					open
					busy
					workers={WORKERS}
					labels={END_LABELS}
					onLandAll={vi.fn()}
					onReviewEach={vi.fn()}
					onDiscardAll={vi.fn()}
					onClose={vi.fn()}
				/>,
			),
		);
		expect(button("Land all").disabled).toBe(true);
		expect(button("Discard all").disabled).toBe(true);
	});

	it("keeps the close button and Not yet actionable while an action is running", () => {
		const chosen: string[] = [];
		act(() =>
			root.render(
				<SwarmEndStageView
					open
					busy
					workers={WORKERS}
					labels={END_LABELS}
					onLandAll={vi.fn()}
					onReviewEach={vi.fn()}
					onDiscardAll={vi.fn()}
					onClose={() => chosen.push("close")}
				/>,
			),
		);
		expect(button("Not yet").disabled).toBe(false);
		act(() => button("Not yet").click());
		act(() => button("Close").click());
		expect(chosen).toEqual(["close", "close"]);
	});

	it("renders nothing while closed", () => {
		act(() =>
			root.render(
				<SwarmEndStageView
					open={false}
					workers={WORKERS}
					labels={END_LABELS}
					onLandAll={vi.fn()}
					onReviewEach={vi.fn()}
					onDiscardAll={vi.fn()}
					onClose={vi.fn()}
				/>,
			),
		);
		expect(document.querySelector("[data-slot=dialog-stage]")).toBeNull();
	});
});

describe("SwarmRestartStageView", () => {
	it("says how many workers did not finish and offers continue or end", () => {
		const chosen: string[] = [];
		const handlers = {
			onContinue: () => chosen.push("continue"),
			onEnd: () => chosen.push("end"),
			onClose: () => chosen.push("close"),
		};
		act(() => root.render(<SwarmRestartStageView open unfinished={WORKERS} labels={RESTART_LABELS} {...handlers} />));
		expect(document.body.textContent).toContain("2 workers did not finish");
		act(() => button("Continue").click());
		act(() => button("End swarm").click());
		act(() => button("Later").click());
		expect(chosen).toEqual(["continue", "end", "close"]);
	});

	it("still lets the user close the restart stage while an action is running", () => {
		const chosen: string[] = [];
		act(() =>
			root.render(
				<SwarmRestartStageView
					open
					busy
					unfinished={WORKERS}
					labels={RESTART_LABELS}
					onContinue={vi.fn()}
					onEnd={vi.fn()}
					onClose={() => chosen.push("close")}
				/>,
			),
		);
		expect(button("Later").disabled).toBe(false);
		act(() => button("Later").click());
		act(() => button("Close").click());
		expect(chosen).toEqual(["close", "close"]);
	});
});
