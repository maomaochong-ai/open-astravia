// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SwarmOverviewView } from "./SwarmOverviewView";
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
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

const onSelectMember = vi.fn();
const onOpenWorker = vi.fn();

function render(model: SwarmViewModel, selectedId: string | null = null): void {
	act(() =>
		root.render(
			<SwarmOverviewView
				model={model}
				labels={labels}
				selectedId={selectedId}
				onSelectMember={onSelectMember}
				onOpenWorker={onOpenWorker}
			/>,
		),
	);
}

const rows = () => [...host.querySelectorAll<HTMLElement>("[data-member-strip] [data-member]:not([data-member=coordinator])")];
const rowNames = () => rows().map((row) => row.dataset.member);

describe("SwarmOverviewView team", () => {
	const members = () => [...host.querySelectorAll<HTMLElement>("[data-member-strip] button")];

	it("puts the whole swarm first, then live workers in dispatch order, then retired ones, and keeps that order as states change", () => {
		const model = prototypeSwarm();
		render(model);
		expect(members()[0]?.dataset.member).toBe("coordinator");
		expect(rowNames()).toEqual(["frontend", "api", "parser", "docs", "verifier", "migrate", "scout"]);
		render({
			...model,
			workers: model.workers.map((worker) =>
				worker.id === "verifier" ? { ...worker, status: { kind: "working" as const } } : worker,
			),
		});
		expect(rowNames()).toEqual(["frontend", "api", "parser", "docs", "verifier", "migrate", "scout"]);
	});

	it("tells each worker's state and detail in its description, and keeps a retired one in the row", () => {
		render(prototypeSwarm());
		const describe = (id: string) => rows().find((row) => row.dataset.member === id)?.title;
		expect(describe("api")).toBe("@api, Waiting: claude -p · 12 min");
		expect(describe("migrate")).toBe("@migrate, Blocked: Sync conflict · 2 files");
		expect(rows().find((row) => row.dataset.member === "scout")?.dataset.state).toBe("retired");
	});

	it("shows every live worker as paused while the swarm is paused", () => {
		render(prototypeSwarm({ paused: true }));
		for (const row of rows().filter((row) => row.dataset.member !== "scout")) {
			expect(row.dataset.state).toBe("paused");
			expect(row.querySelector("[data-badge]")?.getAttribute("data-badge")).toBe("paused");
		}
	});

	it("draws the bees on the whole-swarm tile larger the fewer there are", () => {
		const model = prototypeSwarm();
		const bees = (count: number) => {
			render({ ...model, workers: model.workers.slice(0, count) });
			return [...host.querySelectorAll<HTMLElement>("[data-member=coordinator] .pixel-bee")].map((bee) => bee.style.width);
		};
		expect(bees(0)).toEqual([]);
		expect(bees(1)).toEqual(["40px"]);
		expect(bees(2)).toEqual(["25px", "25px"]);
		expect(bees(3)).toEqual(["18px", "18px", "18px"]);
		expect(bees(5)).toHaveLength(3);
	});

	it("scrolls the picked worker into view in the team row", () => {
		const scroll = vi.fn();
		Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: scroll });
		try {
			render(prototypeSwarm());
			scroll.mockClear();
			render(prototypeSwarm(), "api");
			const api = host.querySelector<HTMLElement>('[data-member="api"]');
			expect(scroll).toHaveBeenCalled();
			expect(scroll.mock.instances).toContain(api);
		} finally {
			delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView;
		}
	});

	it("scrolls the row sideways with the wheel, and lets the wheel through once it reaches the end", () => {
		render(prototypeSwarm());
		const strip = host.querySelector<HTMLElement>("[data-member-strip]")!;
		Object.defineProperty(strip, "scrollWidth", { configurable: true, value: 600 });
		Object.defineProperty(strip, "clientWidth", { configurable: true, value: 300 });
		const wheel = (deltaY: number) => {
			const event = new WheelEvent("wheel", { deltaY, cancelable: true });
			strip.dispatchEvent(event);
			return event.defaultPrevented;
		};
		expect(wheel(120)).toBe(true);
		expect(strip.scrollLeft).toBe(120);
		expect(wheel(1000)).toBe(true);
		expect(strip.scrollLeft).toBe(300);
		expect(wheel(50)).toBe(false);
		expect(strip.scrollLeft).toBe(300);
	});
});

const progress = () =>
	[...host.querySelectorAll<HTMLElement>("[data-task-progress]")].map((count) => count.dataset.taskProgress);
const tasks = () =>
	[...host.querySelectorAll<HTMLElement>("[data-task]")].map((task) => [
		[...task.querySelectorAll("span")].map((span) => span.textContent).join(""), task.dataset.taskStatus]);

/** The prototype swarm with what the queen told api and the todo list api keeps. */
function withApi(patch: Partial<SwarmViewModel["workers"][number]>): SwarmViewModel {
	const model = prototypeSwarm();
	return { ...model, workers: model.workers.map((worker) => (worker.id === "api" ? { ...worker, ...patch } : worker)) };
}

describe("SwarmOverviewView goal and tasks", () => {
	it("shows the swarm's goal and every task with its owner, counting cancelled ones out", () => {
		render(prototypeSwarm());
		expect(host.querySelector("[data-swarm-goal]")?.textContent).toBe("Move the avatar field to the new API");
		expect(progress()).toEqual(["1/3"]);
		expect(tasks()).toEqual([
			["Switch the settings page@frontend", "in_progress"],
			["Add the endpoint@api", "done"],
			["Update the guide@docs", "pending"],
			["Rename the old column@migrate", "cancelled"],
		]);
	});

	it("says when workers share the project directory, and which files each owns", () => {
		render(prototypeSwarm());
		expect(host.querySelector("[data-shared-workspace]")).toBeNull();
		const model = withApi({ sharedPaths: ["frames/home.tsx", "frames/login.tsx"] });
		render(model);
		expect(host.querySelector("[data-shared-workspace]")?.textContent).toContain(labels.overview.sharedWorkspaceHint);
		render(model, "api");
		expect([...host.querySelectorAll("[data-owned-paths] li")].map((item) => item.textContent)).toEqual([
			"frames/home.tsx",
			"frames/login.tsx",
		]);
	});

	it("picks a worker from the team row or from its task", () => {
		onSelectMember.mockClear();
		render(prototypeSwarm());
		act(() => host.querySelector<HTMLButtonElement>('[data-member="api"]')!.click());
		act(() => host.querySelector<HTMLButtonElement>('[data-task="3"] button')!.click());
		expect(onSelectMember.mock.calls).toEqual([["api"], ["docs"]]);
	});

	it("shows one worker's own goal, tasks and todo list, and opens its record", () => {
		render(
			withApi({
				title: "Own the endpoint",
				brief: "Add `PATCH /avatar`.",
				todo: { done: 1, total: 2 },
				todos: [
					{ content: "Read the schema", status: "done" },
					{ content: "Write the handler", status: "in_progress" },
				],
			}),
			"api",
		);
		expect(host.querySelector('[data-member="api"]')?.getAttribute("aria-pressed")).toBe("true");
		expect(host.querySelector("[data-swarm-goal]")?.textContent).toBe("Own the endpoint");
		expect(host.querySelector("[data-post-body]")?.textContent).toBe("Add `PATCH /avatar`.");
		expect(tasks()).toEqual([
			["Add the endpoint", "done"],
			["Read the schema", "done"],
			["Write the handler", "in_progress"],
		]);
		expect(progress()).toEqual(["1/1", "1/2"]);
		act(() => host.querySelector<HTMLButtonElement>("[data-open-record]")!.click());
		expect(onOpenWorker.mock.calls).toEqual([["api"]]);
	});

	it("opens the record from the worker avatar when it has a session, and hides the button otherwise", () => {
		onOpenWorker.mockClear();
		render(withApi({ hasSession: true }), "api");
		const avatar = host.querySelector<HTMLButtonElement>("[data-open-record-avatar]")!;
		expect(avatar.getAttribute("aria-label")).toBe(labels.overview.openRecord);
		act(() => avatar.click());
		expect(onOpenWorker.mock.calls).toEqual([["api"]]);

		onOpenWorker.mockClear();
		render(withApi({ hasSession: false }), "api");
		expect(host.querySelector("[data-open-record-avatar]")).toBeNull();
		expect(host.querySelector("[data-open-record]")).toBeNull();
		expect(onOpenWorker).not.toHaveBeenCalled();
	});

	it("says so when a swarm recorded before goals and tasks has none, and keeps a worker's bare counts", () => {
		render({ ...prototypeSwarm(), goal: null, tasks: [] });
		expect(host.textContent).toContain("No goal recorded");
		expect(host.textContent).toContain("No tasks planned");
		render({ ...withApi({ todo: { done: 2, total: 5 }, todos: [] }), tasks: [] }, "api");
		expect(progress()).toEqual(["2/5"]);
	});

	it("falls back to the whole swarm when the picked member is not in it", () => {
		render(prototypeSwarm(), "gone");
		expect(host.querySelector("[data-swarm-overview]")?.getAttribute("data-swarm-overview")).toBe("coordinator");
	});

	it("lists every worker of a finished swarm as retired, in dispatch order", () => {
		render(endedSwarm());
		expect(rowNames()).toEqual(["frontend", "api", "parser", "docs", "verifier", "migrate", "scout"]);
		expect(rows().every((row) => row.dataset.state === "retired")).toBe(true);
	});
});
