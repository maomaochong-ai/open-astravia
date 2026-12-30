import { describe, expect, it } from "vitest";
import { parseWorkerMention } from "../src/board.js";
import type { SwarmSessionDocument, SwarmTask } from "../src/contracts.js";
import {
	appendBoardPost,
	assignTask,
	completeSwarm,
	isSwarmMergeReady,
	pauseSwarm,
	resumeSwarm,
	transitionSwarmStatus,
	transitionTaskState,
	transitionWorkerState,
	workersAwaitingLanding,
} from "../src/domain.js";

const session = (overrides: Partial<SwarmSessionDocument> = {}): SwarmSessionDocument => ({
	schemaVersion: 1,
	id: "swarm-1",
	name: "Swarm",
	cwd: "/work",
	workspaceMode: "copy",
	status: "running",
	coordinator: { id: "coordinator", sessionId: "q-session" },
	workers: [
		{ id: "w1", handle: "w1", sessionId: "w1-session", workingCopyPath: "/work/.copy-w1", state: "running" },
		{ id: "w2", handle: "w2", sessionId: "w2-session", workingCopyPath: "/work/.copy-w2", state: "running" },
	],
	tasks: [],
	board: [],
	createdAt: 0,
	updatedAt: 0,
	...overrides,
});

const task = (id: string, overrides: Partial<SwarmTask> = {}): SwarmTask => ({
	id,
	objective: `do ${id}`,
	state: "queued",
	createdAt: 1,
	updatedAt: 1,
	...overrides,
});

describe("swarm state machine", () => {
	it("allows running -> paused -> running and rejects illegal transitions", () => {
		expect(transitionSwarmStatus("running", "paused")).toBe("paused");
		expect(transitionSwarmStatus("paused", "running")).toBe("running");
		expect(transitionSwarmStatus("running", "ending")).toBe("ending");
		expect(transitionSwarmStatus("ending", "completed")).toBe("completed");
		expect(transitionSwarmStatus("ending", "running")).toBe("running");
		expect(() => transitionSwarmStatus("completed", "running")).toThrow("Invalid swarm status transition");
	});

	it("pause cascades running workers to paused and resume returns them to standby with unfinished turns", () => {
		const paused = pauseSwarm(session(), 10, "app-restart");
		expect(paused.status).toBe("paused");
		expect(paused.pauseReason).toBe("app-restart");
		expect(paused.pausedAt).toBe(10);
		expect(paused.workers.map((w) => w.state)).toEqual(["paused", "paused"]);
		expect(paused.workers.every((w) => w.unfinishedTurn === true)).toBe(true);

		expect(transitionWorkerState("paused", "idle")).toBe("idle");
		expect(() => transitionWorkerState("paused", "running")).toThrow("Invalid swarm worker transition");

		const resumed = resumeSwarm(paused, 20);
		expect(resumed.status).toBe("running");
		expect(resumed.pauseReason).toBeUndefined();
		expect(resumed.workers.map((w) => w.state)).toEqual(["idle", "idle"]);
		expect(resumed.workers.every((w) => w.unfinishedTurn === true)).toBe(true);
	});

	it("tracks workers with unlanded changes, including restored retired copies", () => {
		const base = session({
			workers: [
				{
					id: "w1",
					handle: "w1",
					sessionId: "w1-session",
					workingCopyPath: "/c1",
					state: "completed",
					unlandedFiles: 2,
				},
				{
					id: "w2",
					handle: "w2",
					sessionId: "w2-session",
					workingCopyPath: "/c2",
					state: "retired",
					unlandedFiles: 1,
				},
			],
			landings: [
				{
					id: "l1",
					workerId: "w2",
					files: ["a.txt"],
					kind: "discarded",
					status: "restored",
					at: 1,
				},
			],
		});
		expect(workersAwaitingLanding(base).map((worker) => worker.id)).toEqual(["w1", "w2"]);
		const landed = session({
			workers: [
				{ id: "w2", handle: "w2", sessionId: "", workingCopyPath: "/c2", state: "retired", unlandedFiles: 0 },
			],
			landings: base.landings,
		});
		expect(workersAwaitingLanding(landed)).toEqual([]);
	});

	it("refuses to pause or resume from an illegal state", () => {
		expect(() => pauseSwarm(session({ status: "completed" }), 1)).toThrow("Only a running swarm can be paused");
		expect(() => resumeSwarm(session({ status: "running" }), 1)).toThrow("Only a paused swarm can be resumed");
	});
});

describe("task assignment", () => {
	it("accepts a queued task assigned to a known worker", () => {
		const next = assignTask(session(), task("t1", { assignedWorkerId: "w1" }));
		expect(next.tasks).toHaveLength(1);
	});

	it("rejects duplicate ids, unknown workers and non-queued assignments", () => {
		const withTask = assignTask(session(), task("t1"));
		expect(() => assignTask(withTask, task("t1"))).toThrow("Duplicate swarm task id");
		expect(() => assignTask(session(), task("t2", { assignedWorkerId: "ghost" }))).toThrow("Unknown swarm worker");
		expect(() => assignTask(session(), task("t3", { assignedWorkerId: "w1", state: "running" }))).toThrow(
			"must start queued",
		);
	});

	it("refuses to assign while not running", () => {
		expect(() => assignTask(session({ status: "paused" }), task("t1"))).toThrow(
			"only be assigned while the swarm is running",
		);
	});
});

describe("message board", () => {
	it("appends a post from a known participant", () => {
		const next = appendBoardPost(session(), {
			id: "p1",
			authorWorkerId: "w1",
			text: "finished mine",
			intent: "inform",
			timestamp: 5,
		});
		expect(next.board).toHaveLength(1);
	});

	it("lets the coordinator post and rejects empty or unknown authors", () => {
		expect(
			appendBoardPost(session(), {
				id: "p1",
				authorWorkerId: "coordinator",
				text: "merge now",
				intent: "inform",
				timestamp: 5,
			}).board,
		).toHaveLength(1);
		expect(() =>
			appendBoardPost(session(), { id: "p1", authorWorkerId: "w1", text: "   ", intent: "inform", timestamp: 5 }),
		).toThrow("must not be empty");
		expect(() =>
			appendBoardPost(session(), { id: "p1", authorWorkerId: "ghost", text: "hi", intent: "inform", timestamp: 5 }),
		).toThrow("Unknown swarm worker");
	});

	it("refuses to post to a terminal swarm", () => {
		expect(() =>
			appendBoardPost(session({ status: "cancelled" }), {
				id: "p1",
				authorWorkerId: "w1",
				text: "hi",
				intent: "inform",
				timestamp: 5,
			}),
		).toThrow("Cannot post to a cancelled swarm");
	});
});

describe("worker mention parsing", () => {
	it("parses a leading @worker instruction and rejects plain text or empty body", () => {
		expect(parseWorkerMention("@builder 请修一下边界")).toEqual({ handle: "builder", text: "请修一下边界" });
		expect(parseWorkerMention("  @reviewer check tests ")).toEqual({ handle: "reviewer", text: "check tests" });
		expect(parseWorkerMention("hello @builder")).toBeUndefined();
		expect(parseWorkerMention("@builder")).toBeUndefined();
	});
});

describe("completion", () => {
	it("completes a running or ending swarm only", () => {
		expect(completeSwarm(session(), 9).status).toBe("completed");
		expect(completeSwarm(session({ status: "ending" }), 9).status).toBe("completed");
		expect(() => completeSwarm(session({ status: "paused" }), 9)).toThrow(
			"Only a running or ending swarm can complete",
		);
	});
});

describe("worker and task transitions", () => {
	it("tracks the expected lifecycle", () => {
		expect(transitionWorkerState("idle", "running")).toBe("running");
		expect(transitionWorkerState("running", "paused")).toBe("paused");
		expect(() => transitionWorkerState("completed", "running")).toThrow("Invalid swarm worker transition");
		expect(transitionTaskState("queued", "running")).toBe("running");
		expect(transitionTaskState("running", "completed")).toBe("completed");
		expect(() => transitionTaskState("completed", "running")).toThrow("Invalid swarm task transition");
	});
});

describe("isSwarmMergeReady", () => {
	it("is ready when every task is terminal and the swarm is still running", () => {
		const ready = session({
			tasks: [
				{ id: "t1", objective: "a", assignedWorkerId: "w1", state: "completed", createdAt: 0, updatedAt: 0 },
				{ id: "t2", objective: "b", assignedWorkerId: "w2", state: "failed", createdAt: 0, updatedAt: 0 },
			],
		});
		expect(isSwarmMergeReady(ready)).toBe(true);
	});

	it("is not ready with no tasks, non-terminal tasks, or a non-running swarm", () => {
		expect(isSwarmMergeReady(session())).toBe(false);
		expect(
			isSwarmMergeReady(
				session({
					tasks: [
						{ id: "t1", objective: "a", assignedWorkerId: "w1", state: "running", createdAt: 0, updatedAt: 0 },
					],
				}),
			),
		).toBe(false);
		expect(
			isSwarmMergeReady(
				session({
					status: "completed",
					tasks: [
						{ id: "t1", objective: "a", assignedWorkerId: "w1", state: "completed", createdAt: 0, updatedAt: 0 },
					],
				}),
			),
		).toBe(false);
	});
});
