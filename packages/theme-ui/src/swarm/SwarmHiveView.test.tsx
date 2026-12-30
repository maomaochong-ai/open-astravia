// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SWARM_BUBBLE_MS, SwarmHiveView } from "./SwarmHiveView";
import { TEST_SWARM_LABELS as labels, endedSwarm, prototypeSwarm, worker } from "./swarm-fixtures.test-support";
import type { SwarmPostView, SwarmViewModel } from "./swarm-view-model";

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
	vi.useRealTimers();
});

interface Handlers {
	selectedId?: string | null;
	onSelectMember?: (id: string) => void;
	onOpenMember?: (id: string) => void;
}

function render(model: SwarmViewModel, handlers: Handlers = {}): void {
	act(() =>
		root.render(
			<SwarmHiveView
				model={model}
				labels={labels}
				selectedId={handlers.selectedId ?? null}
				onSelectMember={handlers.onSelectMember ?? (() => {})}
				onOpenMember={handlers.onOpenMember ?? (() => {})}
			/>,
		),
	);
}

const cell = (id: string) => host.querySelector<HTMLElement>(`[data-member="${id}"]`);
const message = (seq: number, from: string, text: string, to: string[] = []): SwarmPostView => ({
	kind: "message",
	seq,
	from,
	to,
	intent: "question",
	text,
});

describe("SwarmHiveView cells", () => {
	it("keeps every worker of a finished swarm in its cell, grey and still", () => {
		render(endedSwarm());
		for (const id of ["frontend", "api", "parser", "scout"]) {
			expect(cell(id)?.getAttribute("aria-label")).toBe(`@${id}, Retired`);
			expect(cell(id)?.getAttribute("data-border")).toBe("none");
		}
	});

	it("lays the cells on a comb that fades out towards the pane's edges and is centred on the queen", () => {
		render(prototypeSwarm());
		const comb = host.querySelector<SVGSVGElement>("[data-hive-comb]")!;
		expect(comb.classList).toContain("swarm-hive-comb");
		const tile = comb.querySelector("pattern")!;
		const width = Number(comb.getAttribute("width"));
		const height = Number(comb.getAttribute("height"));
		expect([Number(tile.getAttribute("x")), Number(tile.getAttribute("y"))]).toEqual([width / 2, height / 2]);
		expect(comb.querySelector(":scope > rect")?.getAttribute("fill")).toBe(`url(#${tile.id})`);
	});

	it("puts the coordinator in the middle and leaves a retired worker's cell empty", () => {
		render(prototypeSwarm());
		expect(cell("coordinator")?.textContent).toContain("Queen");
		expect(cell("frontend")).not.toBeNull();
		expect(cell("scout")).toBeNull();
	});

	it("keeps each worker's cell where it was when another one retires", () => {
		const model = prototypeSwarm();
		render(model);
		const before = cell("migrate")!.style.cssText;
		render({
			...model,
			workers: model.workers.map((w) => (w.id === "frontend" ? { ...w, status: { kind: "retired" as const } } : w)),
		});
		expect(cell("frontend")).toBeNull();
		expect(cell("migrate")!.style.cssText).toBe(before);
	});

	it("maps each state to its border and badge", () => {
		render(prototypeSwarm());
		const border = (id: string) => cell(id)?.dataset.border;
		const badge = (id: string) => cell(id)?.querySelector("[data-badge]")?.getAttribute("data-badge") ?? null;
		expect([border("frontend"), badge("frontend")]).toEqual(["solid-own", null]);
		expect([border("api"), badge("api")]).toEqual(["dashed-own", "waiting"]);
		expect([border("migrate"), badge("migrate")]).toEqual(["solid-danger", "blocked"]);
		expect([border("verifier"), badge("verifier")]).toEqual(["dashed-muted", null]);
		expect([border("parser"), badge("parser")]).toEqual(["none", "idle"]);
		expect(border("coordinator")).toBe("none");
	});

	it("fills honey to the share of todos done", () => {
		render(prototypeSwarm());
		expect(cell("frontend")?.querySelector("[data-honey]")?.getAttribute("data-honey")).toBe("0.6");
		expect(cell("verifier")?.querySelector("[data-honey]")).toBeNull();
	});

	it("selects a cell on the first click and opens its record on the second", () => {
		const events: string[] = [];
		const onSelectMember = (id: string) => events.push(`select ${id}`);
		const onOpenMember = (id: string) => events.push(`open ${id}`);
		render(prototypeSwarm(), { onSelectMember, onOpenMember });
		act(() => cell("api")!.click());
		expect(events).toEqual(["select api"]);

		render(prototypeSwarm(), { selectedId: "api", onSelectMember, onOpenMember });
		const detail = host.querySelector('[data-detail="api"]')!;
		expect(detail.textContent).toContain("@api");
		expect(detail.textContent).toContain("General");
		expect(detail.textContent).toContain("Waiting · claude -p · 12 min · Todo 2/4 · $0.18");
		act(() => cell("api")!.click());
		expect(events).toEqual(["select api", "open api"]);
	});

	it("lists unlanded changes in the detail bar", () => {
		render(prototypeSwarm(), { selectedId: "parser" });
		expect(host.querySelector('[data-detail="parser"]')?.textContent).toContain("3 files not landed");
	});
});

describe("SwarmHiveView call-outs", () => {
	it("flashes the asked cell in the asker's colour", () => {
		render(prototypeSwarm({ callouts: [{ from: "frontend", to: "api", intent: "question" }] }));
		const ring = cell("api")?.querySelector("[data-callout-ring]");
		expect(ring?.getAttribute("data-callout-ring")).toBe("#EC3B62");
		expect(ring?.classList).toContain("swarm-hive-callout-ring--live");
		expect(cell("frontend")?.querySelector("[data-callout-ring]")).toBeNull();
	});

	it("draws a curve only between cells that do not touch", () => {
		// frontend (ring 1, upper right) and api (ring 1, right) touch; far (ring 2, lower right) does not.
		const model = prototypeSwarm({
			workers: [...prototypeSwarm().workers, worker("far", 9, { kind: "working" })],
			callouts: [
				{ from: "frontend", to: "api", intent: "question" },
				{ from: "frontend", to: "far", intent: "inform" },
			],
		});
		render(model);
		const links = [...host.querySelectorAll("[data-callout-link]")].map((link) => link.getAttribute("data-callout-link"));
		expect(links).toEqual(["frontend>far"]);
		expect(host.querySelector('[data-callout-link="frontend>far"]')?.getAttribute("stroke-dasharray")).toBe("3 5");
	});

	it("hides curves and stops the flashing while paused, and every bee shows the pause badge", () => {
		const model = prototypeSwarm({
			paused: true,
			workers: [...prototypeSwarm().workers, worker("far", 9, { kind: "working" })],
			callouts: [{ from: "frontend", to: "far", intent: "question" }],
		});
		render(model);
		expect(host.querySelector("[data-callout-link]")).toBeNull();
		expect(cell("far")?.querySelector("[data-callout-ring]")?.classList).not.toContain("swarm-hive-callout-ring--live");
		for (const member of host.querySelectorAll<HTMLElement>("[data-member]"))
			expect(member.querySelector("[data-badge]")?.getAttribute("data-badge")).toBe("paused");
	});

	it("stops curves, rings and bubbles for a finished swarm", () => {
		vi.useFakeTimers();
		const model = prototypeSwarm({
			workers: [...prototypeSwarm().workers, worker("far", 9, { kind: "working" })],
			callouts: [{ from: "frontend", to: "far", intent: "question" }],
		});
		render(model);
		render({
			...model,
			ended: true,
			workers: model.workers.map((entry) => ({ ...entry, status: { kind: "retired" as const } })),
			posts: [...model.posts, message(46, "frontend", "Done")],
		});
		expect(host.querySelector("[data-callout-link]")).toBeNull();
		expect(cell("far")?.querySelector("[data-callout-ring]")).toBeNull();
		expect(host.querySelector("[data-bubble]")).toBeNull();
		expect(cell("far")?.getAttribute("aria-label")).toBe("@far, Retired");
	});
});

describe("SwarmHiveView bubble", () => {
	it("shows only the newest post, over its author, and lets it fade after six seconds", () => {
		vi.useFakeTimers();
		const model = prototypeSwarm();
		render(model);
		expect(host.querySelector("[data-bubble]")).toBeNull();

		render({ ...model, posts: [...model.posts, message(45, "frontend", "Is user.avatar still there?\nmore")] });
		render({
			...model,
			posts: [...model.posts, message(45, "frontend", "first"), message(46, "api", "Yes, renamed to avatarUrl")],
		});
		const bubbles = host.querySelectorAll("[data-bubble]");
		expect(bubbles).toHaveLength(1);
		expect(bubbles[0]?.getAttribute("data-bubble")).toBe("api");
		expect(bubbles[0]?.textContent).toBe("Yes, renamed to avatarUrl");

		act(() => vi.advanceTimersByTime(SWARM_BUBBLE_MS));
		expect(host.querySelector("[data-bubble]")?.hasAttribute("data-leaving")).toBe(true);
		act(() => vi.advanceTimersByTime(400));
		expect(host.querySelector("[data-bubble]")).toBeNull();
	});

	it("shows the first line of the post only", () => {
		const model = prototypeSwarm();
		render(model);
		render({ ...model, posts: [...model.posts, message(45, "frontend", "Is user.avatar still there?\nsecond line")] });
		expect(host.querySelector("[data-bubble]")?.textContent).toBe("Is user.avatar still there?");
	});

	it("hides the bubble while paused", () => {
		const model = prototypeSwarm();
		render(model);
		render({ ...model, paused: true, posts: [...model.posts, message(45, "frontend", "hello")] });
		expect(host.querySelector("[data-bubble]")).toBeNull();
	});
});
