// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { swarmWorkerColor } from "./pixel-bee-data";
import { SwarmPanelView } from "./SwarmPanelView";
import { SwarmTurnCardView } from "./SwarmTurnCardView";
import { SwarmWorkerReplyCardView } from "./SwarmWorkerReplyCardView";
import { TEST_SWARM_LABELS as labels, endedSwarm, prototypeSwarm, worker } from "./swarm-fixtures.test-support";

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

describe("SwarmTurnCardView", () => {
	it("shows the goal, task progress, and below the tasks only the bees that have none", () => {
		let opened = 0;
		act(() =>
			root.render(<SwarmTurnCardView model={prototypeSwarm()} labels={labels} onOpen={() => opened++} />),
		);
		expect(host.querySelector("[data-card-goal]")?.textContent).toBe("Move the avatar field to the new API");
		expect(host.querySelector("[data-card-progress]")?.textContent).toBe("1 of 3 done");
		const workers = [...host.querySelectorAll("[data-card-worker]")].map((item) => item.getAttribute("data-card-worker"));
		expect(workers).toEqual(["migrate", "verifier", "parser", "scout"]);
		expect(host.querySelector("[data-card-summary]")?.textContent).toBe("3 busy · 1 blocked · 1 not landed · $1.27");
		// Progress and the way in share the last row, so the goal has the card's full width.
		const footer = host.querySelector("[data-card-open]")!.lastElementChild;
		expect(footer?.textContent).toBe(`1 of 3 done · 3 busy · 1 blocked · 1 not landed · $1.27${labels.openPanel}`);
		act(() => host.querySelector<HTMLElement>("[data-card-open]")!.click());
		expect(opened).toBe(1);
	});

	it("reads as an ended swarm without its spend, and still opens the panel", () => {
		let opened = 0;
		act(() => root.render(<SwarmTurnCardView model={endedSwarm()} labels={labels} onOpen={() => opened++} />));
		expect(host.querySelector("[data-card-summary]")?.textContent).toBe("Ended · 7 workers");
		act(() => host.querySelector<HTMLElement>("[data-card-open]")!.click());
		expect(opened).toBe(1);
	});

	it("opens the panel on a worker when its task owner or its bee is clicked", () => {
		let cardOpened = 0;
		const picked: string[] = [];
		const tasks = [{ id: 1, title: "Build module", worker: "api", status: "in_progress" }] as const;
		const model = prototypeSwarm({
			tasks,
			workers: [worker("api", 0, { kind: "working" }), worker("ui", 1, { kind: "idle" })],
		});
		act(() =>
			root.render(
				<SwarmTurnCardView
					model={model}
					labels={labels}
					onOpen={() => cardOpened++}
					onSelectWorker={(id) => picked.push(id)}
				/>,
			),
		);
		const ownerAvatar = host.querySelector<HTMLElement>('[data-task-owner="api"] [role="img"]')!;
		const chipAvatar = host.querySelector<HTMLElement>('[data-card-worker="ui"] [role="img"]')!;
		expect(ownerAvatar.getAttribute("aria-label")).toBe("@api, Working");
		expect(ownerAvatar.style.getPropertyValue("--pixel-bee-color")).toBe(swarmWorkerColor(0));
		expect(chipAvatar.getAttribute("aria-label")).toBe("@ui, Idle");
		expect(chipAvatar.style.getPropertyValue("--pixel-bee-color")).toBe(swarmWorkerColor(1));
		expect(ownerAvatar.style.getPropertyValue("--pixel-bee-color")).not.toBe(
			chipAvatar.style.getPropertyValue("--pixel-bee-color"),
		);
		act(() => host.querySelector<HTMLElement>('[data-task-owner="api"]')!.click());
		act(() => host.querySelector<HTMLElement>('[data-card-worker="ui"]')!.click());
		expect(picked).toEqual(["api", "ui"]);
		expect(cardOpened).toBe(0);
		act(() => host.querySelector<HTMLElement>("[data-card-open]")!.click());
		expect(cardOpened).toBe(1);
	});

	it("shows at most six bees and counts the rest", () => {
		const workers = Array.from({ length: 11 }, (_, i) => worker(`w${i}`, i, { kind: "working" }));
		act(() => root.render(<SwarmTurnCardView model={prototypeSwarm({ workers })} labels={labels} onOpen={vi.fn()} />));
		expect(host.querySelectorAll("[data-card-worker]")).toHaveLength(6);
		expect(host.querySelector("[data-more]")?.textContent).toBe("+5");
	});

	it("lists tasks with their worker, dropping finished ones first when there are too many", () => {
		const statuses = ["done", "done", "in_progress", "pending", "pending", "pending", "cancelled"] as const;
		const tasks = statuses.map((status, i) => ({ id: i + 1, title: `task ${i + 1}`, worker: "api", status }));
		act(() => root.render(<SwarmTurnCardView model={prototypeSwarm({ tasks })} labels={labels} onOpen={vi.fn()} />));
		const listed = [...host.querySelectorAll("[data-card-task]")].map((row) => row.getAttribute("data-card-task"));
		expect(listed).toEqual(["1", "3", "4", "5", "6"]);
		expect(host.querySelector("[data-card-task='3']")?.textContent).toContain("@api");
		expect(host.querySelector("[data-more-tasks]")?.textContent).toBe("1 more tasks");
	});

	it("puts each worker's state on one of its task rows, the one it is on, and drops the row of bees", () => {
		const tasks = [
			{ id: 1, title: "first", worker: "a", status: "done" },
			{ id: 2, title: "second", worker: "a", status: "in_progress" },
			{ id: 3, title: "third", worker: "b", status: "done" },
		] as const;
		const workers = [
			worker("a", 0, { kind: "blocked", cause: { kind: "sync-conflict", files: 2 } }),
			worker("b", 1, { kind: "idle" }),
		];
		const owners = () =>
			[...host.querySelectorAll("[data-task-owner]")].map((owner) => [
				owner.querySelector("[data-owner-status]")?.textContent ?? null,
				owner.getAttribute("data-task-owner"),
			]);
		const model = prototypeSwarm({ tasks, workers });
		act(() => root.render(<SwarmTurnCardView model={model} labels={labels} onOpen={vi.fn()} />));
		expect(owners()).toEqual([
			[null, "a"],
			["Blocked · Sync conflict · 2 files", "a"],
			["Idle", "b"],
		]);
		expect(host.querySelectorAll("[data-card-worker]")).toHaveLength(0);
		act(() => root.render(<SwarmTurnCardView model={{ ...model, ended: true }} labels={labels} onOpen={vi.fn()} />));
		expect(owners().map(([status]) => status)).toEqual([null, null, null]);
	});

	it("says the swarm is paused and notes spend it cannot see", () => {
		act(() =>
			root.render(
				<SwarmTurnCardView
					model={prototypeSwarm({ paused: true, excludesExternalCost: true })}
					labels={labels}
					onOpen={vi.fn()}
				/>,
			),
		);
		expect(host.querySelector("[data-card-summary]")?.textContent).toBe("Paused · 1 not landed · $1.27");
		expect(host.textContent).toContain("excludes external agents");
	});
});

describe("SwarmWorkerReplyCardView", () => {
	it("speaks in the worker's name and opens its record", () => {
		const opened: string[] = [];
		act(() =>
			root.render(
				<SwarmWorkerReplyCardView
					worker={{ id: "api", name: "api", dispatchIndex: 1 }}
					instruction="keep the old field too"
					labels={{ title: (name) => `${name} replied`, instruction: "You asked:", openRecord: "Open record" }}
					onOpenWorker={(id) => opened.push(id)}
				>
					<p>Kept both fields.</p>
				</SwarmWorkerReplyCardView>,
			),
		);
		expect(host.textContent).toContain("@api replied");
		expect(host.textContent).toContain("You asked: keep the old field too");
		expect(host.textContent).toContain("Kept both fields.");
		const avatar = host.querySelector<HTMLElement>('[data-swarm-reply="api"] [role="img"]')!;
		expect(avatar.getAttribute("aria-label")).toBe("@api");
		expect(avatar.style.getPropertyValue("--pixel-bee-color")).toBe(swarmWorkerColor(1));
		act(() => [...host.querySelectorAll("button")].find((b) => b.textContent === "Open record")!.click());
		expect(opened).toEqual(["api"]);
	});
});

describe("SwarmPanelView", () => {
	function renderPanel(props: Partial<Parameters<typeof SwarmPanelView>[0]> = {}) {
		const modes: string[] = [];
		act(() =>
			root.render(
				<SwarmPanelView
					model={prototypeSwarm()}
					labels={labels}
					mode="overview"
					onModeChange={(mode) => modes.push(mode)}
					selectedId={null}
					onSelectMember={vi.fn()}
					onOpenMember={vi.fn()}
					{...props}
				/>,
			),
		);
		return modes;
	}

	it("shares one summary line between its views and switches between them", () => {
		const modes = renderPanel();
		expect(host.querySelector("[data-swarm-summary]")?.textContent).toBe("6 workers · 3 busy · $1.27");
		expect(host.querySelector("[data-swarm-overview]")).not.toBeNull();
		act(() => [...host.querySelectorAll("button")].find((b) => b.textContent === "Hive")!.click());
		expect(modes).toEqual(["hive"]);
		renderPanel({ mode: "hive" });
		expect(host.querySelector("[data-member=coordinator]")).not.toBeNull();
		expect(host.querySelector("[data-swarm-summary]")?.textContent).toBe("6 workers · 3 busy · $1.27");
	});

	it("reads paused, with changes kept, while the swarm is paused", () => {
		renderPanel({ model: prototypeSwarm({ paused: true }) });
		expect(host.querySelector("[data-swarm-summary]")?.textContent).toBe("Paused · 6 workers · all changes kept");
	});

	it("freezes motion with the pause class when asked", () => {
		renderPanel({ motionPaused: true });
		expect(host.querySelector(".swarm-motion-paused")).not.toBeNull();
	});

	it("offers ending the swarm only when the host can", () => {
		renderPanel();
		expect([...host.querySelectorAll("button")].some((b) => b.textContent === "End swarm")).toBe(false);
		let ended = 0;
		renderPanel({ onEndSwarm: () => ended++ });
		act(() => [...host.querySelectorAll("button")].find((b) => b.textContent === "End swarm")!.click());
		expect(ended).toBe(1);
	});

	it("offers pausing while someone is at work, and continuing once paused", () => {
		const pressed: string[] = [];
		const handlers = { onPauseSwarm: () => pressed.push("pause"), onResumeSwarm: () => pressed.push("resume") };
		const find = (label: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === label);
		const model = prototypeSwarm();
		renderPanel(handlers);
		act(() => find("Pause")!.click());
		expect(find("Continue")).toBeUndefined();

		renderPanel({ ...handlers, model: { ...model, paused: true } });
		expect(find("Pause")).toBeUndefined();
		act(() => find("Continue")!.click());
		expect(pressed).toEqual(["pause", "resume"]);

		const resting = model.workers.map((worker) => ({ ...worker, status: { kind: "idle" as const } }));
		renderPanel({ ...handlers, model: { ...model, coordinator: { state: "standby" }, workers: resting } });
		expect(find("Pause")).toBeUndefined();
	});
});
