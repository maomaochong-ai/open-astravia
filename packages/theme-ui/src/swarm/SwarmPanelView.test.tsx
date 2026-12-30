// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type SwarmPanelMode, SwarmPanelView } from "./SwarmPanelView";
import { TEST_SWARM_LABELS as labels, endedSwarm, prototypeSwarm } from "./swarm-fixtures.test-support";
import type { SwarmViewModel } from "./swarm-view-model";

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

function render(model: SwarmViewModel, mode: SwarmPanelMode, onModeChange: (mode: SwarmPanelMode) => void = () => {}, landings?: string) {
	act(() =>
		root.render(
			<SwarmPanelView
				model={model}
				labels={labels}
				mode={mode}
				onModeChange={onModeChange}
				selectedId={null}
				onSelectMember={() => {}}
				onOpenMember={() => {}}
				landings={landings}
				switcher={<button type="button">Latest · 12/21 14:02</button>}
			/>,
		),
	);
}

const modeButton = (label: string) =>
	[...host.querySelectorAll<HTMLButtonElement>("[data-swarm-mode] button")].find((button) => button.textContent === label)!;

describe("SwarmPanelView header", () => {
	it("puts the swarm picker at the foot of the overview alone, and says nothing about an ended swarm", () => {
		const footer = () => host.querySelector("[data-swarm-footer]");
		render(endedSwarm(), "overview");
		expect(host.querySelector("[data-swarm-mode]")!.parentElement!.textContent).toBe("OverviewBoardHive");
		expect(footer()?.textContent).toBe("Latest · 12/21 14:02");
		render(endedSwarm(), "board");
		expect(footer()).toBeNull();
		render(prototypeSwarm(), "overview");
		expect(footer()?.textContent).toBe("Latest · 12/21 14:026 workers · 3 busy · $1.27");
	});

	it("switches between the overview, the board and the hive with a button group that marks the current view", () => {
		const picked: SwarmPanelMode[] = [];
		render(prototypeSwarm(), "board", (mode) => picked.push(mode));
		expect(modeButton("Board").getAttribute("aria-pressed")).toBe("true");
		expect(modeButton("Hive").getAttribute("aria-pressed")).toBe("false");
		act(() => modeButton("Hive").click());
		expect(picked).toEqual(["hive"]);
	});

	it("offers the landings view only once something landed, and shows the overview while a remembered one is missing", () => {
		render(prototypeSwarm(), "landings");
		expect(modeButton("Landings")).toBeUndefined();
		expect(modeButton("Overview").getAttribute("aria-pressed")).toBe("true");
		expect(host.querySelector("[data-swarm-overview]")).not.toBeNull();
		render(prototypeSwarm(), "landings", () => {}, "the log");
		expect(modeButton("Landings").getAttribute("aria-pressed")).toBe("true");
		expect(host.textContent).toContain("the log");
		expect(host.querySelector("[data-swarm-overview]")).toBeNull();
	});
});

describe("SwarmPanelView in a wide panel", () => {
	const widen = (width: number) =>
		vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width, height: 700 } as DOMRect);
	const modes = () => [...host.querySelectorAll("[data-swarm-mode] button")].map((button) => button.textContent);
	const cards = () => [...host.querySelectorAll<HTMLElement>("[data-swarm-card]")].map((card) => card.dataset.swarmCard);

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("keeps the overview and the footer open beside the board, and offers only the other views", () => {
		widen(1000);
		render(prototypeSwarm(), "overview", () => {}, "the log");
		expect(host.querySelector("[data-swarm-overview]")).not.toBeNull();
		expect(cards()).toEqual(["board"]);
		expect(modes()).toEqual(["Board", "Hive", "Landings"]);
		expect(modeButton("Board").getAttribute("aria-pressed")).toBe("true");
		render(prototypeSwarm(), "landings", () => {}, "the log");
		expect(cards()).toEqual(["landings"]);
		expect(host.querySelector("[data-swarm-overview]")).not.toBeNull();
		expect(host.querySelector("[data-swarm-footer]")?.textContent).toContain("Latest · 12/21 14:02");
	});

	it("leaves a picked member's details to the overview rather than repeating them under the hive", () => {
		widen(1000);
		render(prototypeSwarm(), "hive");
		expect(cards()).toEqual(["hive"]);
		expect(host.querySelector("[data-detail]")).toBeNull();
	});

	it("shows the board and the hive together once three fit, and drops a switch with one choice", () => {
		widen(1500);
		render(prototypeSwarm(), "board");
		expect(cards()).toEqual(["board", "hive"]);
		expect(modes()).toEqual([]);
		render(prototypeSwarm(), "landings", () => {}, "the log");
		expect(cards()).toEqual(["board", "landings"]);
		expect(modes()).toEqual(["Hive", "Landings"]);
	});
});
