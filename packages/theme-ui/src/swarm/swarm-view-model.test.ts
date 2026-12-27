import { describe, expect, it } from "vitest";
import { TEST_SWARM_LABELS as labels, worker } from "./swarm-fixtures.test-support";
import { swarmStatusText } from "./swarm-labels";
import { swarmCounts, swarmRoster, visibleBeeState } from "./swarm-view-model";

describe("roster order", () => {
	it("lists working, waiting, blocked, queued, idle, then retired, dispatch order within each", () => {
		const roster = swarmRoster([
			worker("idle-a", 0, { kind: "idle" }),
			worker("gone", 1, { kind: "retired" }),
			worker("queued", 2, { kind: "queued" }),
			worker("work-b", 3, { kind: "working" }),
			worker("blocked", 4, { kind: "blocked", cause: { kind: "request-failed" } }),
			worker("wait", 5, { kind: "waiting", waitingFor: { what: "claude -p", minutes: 3 } }),
			worker("work-a", 6, { kind: "working" }),
			worker("gone-2", 7, { kind: "retired" }),
		]);
		expect(roster.active.map((w) => w.id)).toEqual(["work-b", "work-a", "wait", "blocked", "queued", "idle-a"]);
		expect(roster.retired.map((w) => w.id)).toEqual(["gone", "gone-2"]);
	});
});

describe("status text", () => {
	it("adds the detail line each state calls for", () => {
		const text = (status: Parameters<typeof worker>[2]) => swarmStatusText(worker("w", 0, status), false, labels);
		expect(text({ kind: "working" })).toEqual({ state: "Working", detail: null });
		expect(text({ kind: "working", retry: { attempt: 1, max: 2 } })).toEqual({
			state: "Working",
			detail: "Retry 1/2",
		});
		expect(text({ kind: "waiting", waitingFor: { what: "claude -p", minutes: 12 } })).toEqual({
			state: "Waiting",
			detail: "claude -p · 12 min",
		});
		expect(text({ kind: "blocked", cause: { kind: "sync-conflict", files: 2 } })).toEqual({
			state: "Blocked",
			detail: "Sync conflict · 2 files",
		});
		expect(text({ kind: "blocked", cause: { kind: "request-failed" } }).detail).toBe("Request failed");
		expect(text({ kind: "idle" })).toEqual({ state: "Idle", detail: null });
		expect(text({ kind: "queued" })).toEqual({ state: "Queued", detail: null });
		expect(text({ kind: "retired" })).toEqual({ state: "Retired", detail: null });
	});

	it("shows every live worker as paused while the swarm is paused, retired ones stay retired", () => {
		const waiting = worker("w", 0, { kind: "waiting", waitingFor: { what: "claude -p", minutes: 12 } });
		expect(swarmStatusText(waiting, true, labels)).toEqual({ state: "Paused", detail: null });
		expect(visibleBeeState(waiting, true)).toBe("paused");
		expect(visibleBeeState(worker("r", 1, { kind: "retired" }), true)).toBe("retired");
	});
});

describe("counts", () => {
	it("counts working and waiting as busy and leaves retired workers out", () => {
		expect(
			swarmCounts([
				worker("a", 0, { kind: "working" }, { unlandedFiles: 2 }),
				worker("b", 1, { kind: "waiting", waitingFor: { what: "x", minutes: 1 } }),
				worker("c", 2, { kind: "blocked", cause: { kind: "request-failed" } }),
				worker("d", 3, { kind: "retired" }),
			]),
		).toEqual({ workers: 3, busy: 2, blocked: 1, unlanded: 1 });
	});
});
