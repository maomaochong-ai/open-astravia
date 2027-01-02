import type { SwarmSessionDocument, TreeSnapshot } from "@astravia/agent-swarm";
import { describe, expect, it, vi } from "vitest";
import type { SpawnWorkerDefinition, SwarmPortDependencies } from "./swarm-runtime-port.js";
import { SwarmRuntimePortImpl } from "./swarm-runtime-port.js";

const session = (overrides: Partial<SwarmSessionDocument> = {}): SwarmSessionDocument => ({
	schemaVersion: 1,
	id: "swarm-1",
	name: "Swarm",
	cwd: "/work",
	workspaceMode: "copy",
	status: "running",
	coordinator: { id: "coordinator", sessionId: "coordinator-session" },
	workers: [
		{ id: "w1", handle: "builder", sessionId: "w1-session", state: "running", workingCopyPath: "/work/.copy-w1" },
		{ id: "w2", handle: "researcher", sessionId: "w2-session", state: "running", workingCopyPath: "/work/.copy-w2" },
	],
	tasks: [],
	board: [],
	createdAt: 0,
	updatedAt: 0,
	...overrides,
});

function harness(current: SwarmSessionDocument, trees?: Map<string, TreeSnapshot>) {
	let latest = current;
	const persisted: SwarmSessionDocument[] = [];
	const scheduled: Array<{ tasks: string[] }> = [];
	const wakeCoordinator = vi.fn();
	const wakeWorker = vi.fn();
	const interruptWorker = vi.fn();
	const disposeWorkerSession = vi.fn(async () => undefined);
	let queue: Promise<unknown> = Promise.resolve();
	const exclusive = <T>(_sessionId: string, operation: () => Promise<T>): Promise<T> => {
		const next = queue.then(operation, operation);
		queue = next.catch(() => undefined);
		return next;
	};
	const deps: SwarmPortDependencies = {
		findSessionByRuntimeSessionId: (id) =>
			latest.coordinator.sessionId === id || latest.workers.some((w) => w.sessionId === id) ? latest : undefined,
		persist: async (next) => {
			latest = next;
			persisted.push(next);
		},
		exclusive,
		scheduleWorkerTurns: async (_s, tasks) => {
			scheduled.push({ tasks: tasks.map((t) => t.id) });
		},
		wakeCoordinator,
		wakeWorker,
		interruptWorker,
		disposeWorkerSession,
		ensureSwarm: vi.fn(async () => latest),
		addWorkers: vi.fn(
			async ({
				session: currentSession,
				workers,
			}: {
				session: SwarmSessionDocument;
				workers: readonly SpawnWorkerDefinition[];
			}) => {
				const next: SwarmSessionDocument = {
					...currentSession,
					workers: [
						...currentSession.workers,
						...workers.map((worker, index) => ({
							id: `worker-${currentSession.workers.length + index + 1}`,
							handle: worker.name,
							sessionId: `${worker.name}-session`,
							kind: worker.kind ?? "general",
							...(worker.paths?.length ? { paths: worker.paths } : {}),
							state: "idle" as const,
						})),
					],
				};
				latest = next;
				persisted.push(next);
				return next;
			},
		),
		snapshotTree: async (dir) => trees?.get(dir) ?? { files: {} },
		applyTree: async (dir, snapshot) => {
			trees?.set(dir, snapshot);
		},
		resolveWorkerCopyDir: (_s, workerId) => `/.copy-${workerId}`,
	};
	const port = new SwarmRuntimePortImpl(deps);
	return {
		port,
		get latest() {
			return latest;
		},
		persisted,
		scheduled,
		wakeCoordinator,
		wakeWorker,
		interruptWorker,
		disposeWorkerSession,
		deps,
	};
}

describe("SwarmRuntimePortImpl", () => {
	it("lets the coordinator spawn workers with briefs and schedule worker turns", async () => {
		const { port, persisted, scheduled } = harness(session());
		const result = await port.spawn({
			sourceRuntimeSessionId: "coordinator-session",
			goal: "ship the feature",
			workers: [{ name: "builder", brief: "build the module" }],
		});
		expect(result.workerIds).toEqual(["w1"]);
		expect(persisted[0].tasks[0]).toMatchObject({
			state: "queued",
			assignedWorkerId: "w1",
			title: "build the module",
			objective: "build the module",
		});
		expect(scheduled).toHaveLength(1);
		expect(scheduled[0].tasks).toEqual([persisted[0].tasks[0].id]);
	});

	it("uses a one-line summary as the task title while keeping the full brief as the objective", async () => {
		const { port, persisted } = harness(session());
		const brief = `调研 DMS 插件集成方案\n${"详细要求".repeat(60)}`;
		await port.spawn({
			sourceRuntimeSessionId: "coordinator-session",
			goal: "ship the feature",
			workers: [{ name: "builder", brief }],
		});
		const created = persisted[0].tasks[0];
		expect(created?.title).toBe("调研 DMS 插件集成方案");
		expect(created?.objective).toBe(brief);
	});

	it("uses explicit spawn tasks and skips the brief fallback for workers they name", async () => {
		const { port, persisted, scheduled } = harness(session());
		await port.spawn({
			sourceRuntimeSessionId: "coordinator-session",
			goal: "ship the feature",
			tasks: [{ title: "build core", worker: "builder" }],
			workers: [{ name: "builder", brief: "full brief", kind: "general" }],
		});
		expect(persisted[0].tasks).toHaveLength(1);
		expect(persisted[0].tasks[0]).toMatchObject({
			title: "build core",
			objective: "build core",
			assignedWorkerId: "w1",
			state: "queued",
		});
		expect(scheduled[0].tasks).toEqual([persisted[0].tasks[0]?.id]);
	});

	it("opens a swarm lazily when an ordinary session spawns for the first time", async () => {
		const fresh = session({
			id: "swarm-fresh",
			coordinator: { id: "coordinator:swarm-fresh", sessionId: "plain-session" },
			workers: [{ id: "worker-1", handle: "builder", sessionId: "worker-session-1", state: "idle" }],
		});
		const ensureSwarm = vi.fn(async () => fresh);
		const { port, scheduled, deps } = harness(fresh);
		deps.findSessionByRuntimeSessionId = () => undefined;
		deps.ensureSwarm = ensureSwarm;
		const result = await port.spawn({
			sourceRuntimeSessionId: "plain-session",
			goal: "ship the feature",
			workers: [{ name: "builder", brief: "build the module" }],
		});
		expect(ensureSwarm).toHaveBeenCalledWith({
			sourceRuntimeSessionId: "plain-session",
			goal: "ship the feature",
			workspace: "copy",
			workers: [{ name: "builder", brief: "build the module" }],
		});
		expect(result.workerIds).toEqual(["worker-1"]);
		expect(scheduled).toHaveLength(1);
	});

	it("adds a new worker when the coordinator spawns an unknown handle on an existing swarm", async () => {
		const { port, deps } = harness(session());
		const result = await port.spawn({
			sourceRuntimeSessionId: "coordinator-session",
			goal: "ship the feature",
			workers: [{ name: "reviewer", brief: "review the diff", kind: "verifier" }],
		});
		expect(deps.addWorkers).toHaveBeenCalledWith({
			session: expect.objectContaining({ id: "swarm-1" }),
			workers: [{ name: "reviewer", brief: "review the diff", kind: "verifier" }],
		});
		expect(result.session.workers.map((worker) => worker.handle)).toContain("reviewer");
		expect(result.workerIds).toEqual(["worker-3"]);
		expect(result.session.tasks[0]).toMatchObject({ assignedWorkerId: "worker-3", objective: "review the diff" });
	});

	it("replaces the swarm goal on a later spawn while keeping existing work", async () => {
		const existingTask = {
			id: "task-1",
			title: "existing task",
			objective: "existing task",
			assignedWorkerId: "w1",
			state: "running" as const,
			createdAt: 0,
			updatedAt: 0,
		};
		const h = harness(session({ goal: "first goal", tasks: [existingTask] }));
		const result = await h.port.spawn({
			sourceRuntimeSessionId: "coordinator-session",
			goal: "  second goal  ",
			workers: [{ name: "builder", brief: "keep going" }],
		});
		expect(result.session.goal).toBe("second goal");
		expect(h.latest.goal).toBe("second goal");
		expect(h.latest.workers.map((worker) => worker.id)).toEqual(["w1", "w2"]);
		expect(h.latest.tasks[0]).toEqual(existingTask);
		expect(h.latest.tasks).toHaveLength(2);
		expect(h.persisted.at(-1)?.goal).toBe("second goal");

		await expect(
			h.port.spawn({
				sourceRuntimeSessionId: "coordinator-session",
				goal: "should not stick",
				workers: [{ name: "builder", brief: "   " }],
			}),
		).rejects.toThrow("brief must not be empty");
		expect(h.latest.goal).toBe("second goal");
	});

	it("rejects invalid spawn tasks before adding new workers", async () => {
		const { port, deps, persisted } = harness(session());
		await expect(
			port.spawn({
				sourceRuntimeSessionId: "coordinator-session",
				goal: "ship the feature",
				workers: [{ name: "reviewer", brief: "review the diff", kind: "verifier" }],
				tasks: [{ title: "check api", worker: "missing-worker" }],
			}),
		).rejects.toThrow("Unknown swarm worker: missing-worker");
		expect(deps.addWorkers).not.toHaveBeenCalled();
		expect(persisted).toEqual([]);
	});

	it("rejects mixing a retired worker handle with new workers before persisting", async () => {
		const retired = session({
			workers: [
				{ id: "w1", handle: "builder", sessionId: "w1-session", state: "retired" },
				{ id: "w2", handle: "researcher", sessionId: "w2-session", state: "idle" },
			],
		});
		const { port, deps, persisted } = harness(retired);
		await expect(
			port.spawn({
				sourceRuntimeSessionId: "coordinator-session",
				goal: "g",
				workers: [
					{ name: "builder", brief: "retry" },
					{ name: "reviewer", brief: "review", kind: "verifier" },
				],
			}),
		).rejects.toThrow("Swarm worker is retired: builder");
		expect(deps.addWorkers).not.toHaveBeenCalled();
		expect(persisted).toEqual([]);
	});

	it("rejects switching workspace mode on an existing swarm", async () => {
		const { port } = harness(session());
		await expect(
			port.spawn({
				sourceRuntimeSessionId: "coordinator-session",
				goal: "g",
				workspace: "shared",
				workers: [{ name: "builder", brief: "x" }],
			}),
		).rejects.toThrow("workspace mode is fixed");
	});

	it("requires non-overlapping paths for general workers in shared workspace", async () => {
		const shared = session({
			workspaceMode: "shared",
			workers: [
				{
					id: "w1",
					handle: "builder",
					sessionId: "w1-session",
					kind: "general",
					paths: ["src"],
					state: "idle",
				},
			],
		});
		const { port } = harness(shared);
		await expect(
			port.spawn({
				sourceRuntimeSessionId: "coordinator-session",
				goal: "g",
				workers: [{ name: "writer", brief: "x", kind: "general" }],
			}),
		).rejects.toThrow("requires paths");
		await expect(
			port.spawn({
				sourceRuntimeSessionId: "coordinator-session",
				goal: "g",
				workers: [{ name: "writer", brief: "x", kind: "general", paths: ["src/api.ts"] }],
			}),
		).rejects.toThrow("already claimed");
	});

	it("rejects a worker trying to spawn", async () => {
		const { port } = harness(session());
		await expect(
			port.spawn({
				sourceRuntimeSessionId: "w1-session",
				goal: "g",
				workers: [{ name: "builder", brief: "x" }],
			}),
		).rejects.toThrow("Only the swarm coordinator");
	});

	it("creates and edits tasks atomically, rejecting the whole call when one entry is invalid", async () => {
		const { port, persisted } = harness(
			session({
				tasks: [
					{ id: "task:t1", objective: "old", assignedWorkerId: "w1", state: "queued", createdAt: 0, updatedAt: 0 },
				],
			}),
		);
		const { tasks } = await port.updateTasks({
			sourceRuntimeSessionId: "coordinator-session",
			tasks: [
				{ title: "new task", worker: "researcher" },
				{ id: "task:t1", status: "done" },
			],
		});
		expect(tasks).toHaveLength(2);
		expect(tasks.find((task) => task.id === "task:t1")?.state).toBe("completed");
		expect(tasks.find((task) => task.objective === "new task")).toMatchObject({
			assignedWorkerId: "w2",
			title: "new task",
		});
		const before = persisted.length;
		await expect(
			port.updateTasks({
				sourceRuntimeSessionId: "coordinator-session",
				tasks: [{ title: "ok" }, { id: "task:missing", status: "done" }],
			}),
		).rejects.toThrow("Swarm task not found");
		expect(persisted.length).toBe(before);
	});

	it("lands a single worker and reports conflicts", async () => {
		const trees = new Map<string, TreeSnapshot>([
			["/work", { files: { "a.txt": "A" } }],
			["/.copy-w1", { files: { "a.txt": "A1" } }],
		]);
		const { port, persisted } = harness(
			session({
				workers: [
					{
						id: "w1",
						handle: "builder",
						sessionId: "w1-session",
						state: "completed",
						workingCopyPath: "/.copy-w1",
						baseSnapshot: { files: { "a.txt": "A" } },
					},
				],
			}),
			trees,
		);
		const result = await port.land({ sourceRuntimeSessionId: "coordinator-session", worker: "builder" });
		expect(result.results[0]).toMatchObject({ worker: "builder", status: "landed", files: ["a.txt"] });
		expect(trees.get("/work")?.files["a.txt"]).toBe("A1");
		expect(persisted[0]?.landings?.[0]).toMatchObject({ workerId: "w1", files: ["a.txt"] });
	});

	it("retires a worker on remove and completes the swarm on end", async () => {
		const { port, disposeWorkerSession } = harness(
			session({
				workers: [
					{ id: "w1", handle: "builder", sessionId: "w1-session", state: "completed" },
					{ id: "w2", handle: "researcher", sessionId: "w2-session", state: "idle" },
				],
				tasks: [
					{
						id: "task:t1",
						objective: "build",
						assignedWorkerId: "w1",
						state: "queued",
						createdAt: 0,
						updatedAt: 0,
					},
					{
						id: "task:t2",
						title: "unfinished",
						objective: "keep me open",
						assignedWorkerId: "w2",
						state: "queued",
						createdAt: 0,
						updatedAt: 0,
					},
				],
			}),
		);
		const removed = await port.removeWorker({ sourceRuntimeSessionId: "coordinator-session", worker: "builder" });
		expect(removed.session.workers[0]?.state).toBe("retired");
		expect(disposeWorkerSession).toHaveBeenCalledWith("w1-session");
		const ended = await port.endSwarm({
			sourceRuntimeSessionId: "coordinator-session",
			summary: "done",
			unfinished: [2],
		});
		expect(ended.session.status).toBe("completed");
		expect(ended.session.summary).toBe("done");
		expect(ended.session.workers.every((worker) => worker.state === "retired")).toBe(true);
		expect(ended.session.tasks[0]?.state).toBe("completed");
		expect(ended.session.tasks[1]?.state).toBe("queued");
		expect(disposeWorkerSession).toHaveBeenCalledWith("w2-session");
	});

	it("lets a worker claim and release paths, rejecting overlaps", async () => {
		const shared = session({
			workspaceMode: "shared",
			workers: [
				{ id: "w1", handle: "builder", sessionId: "w1-session", state: "idle", paths: ["src"] },
				{ id: "w2", handle: "researcher", sessionId: "w2-session", state: "idle" },
			],
		});
		const { port } = harness(shared);
		await expect(port.claimPaths({ sourceRuntimeSessionId: "w2-session", paths: ["src/api.ts"] })).rejects.toThrow(
			"already claimed",
		);
		const claimed = await port.claimPaths({ sourceRuntimeSessionId: "w2-session", paths: ["docs"] });
		expect(claimed.paths).toEqual(["docs"]);
		const released = await port.claimPaths({
			sourceRuntimeSessionId: "w2-session",
			paths: ["docs"],
			release: true,
		});
		expect(released.paths).toEqual([]);
	});

	it("cuts the echo when a worker asks the coordinator while answering a task", async () => {
		const running = session({
			tasks: [
				{ id: "t1", objective: "build", assignedWorkerId: "w1", state: "running", createdAt: 0, updatedAt: 0 },
			],
		});
		const { port, wakeCoordinator } = harness(running);
		const { post } = await port.postBoard({
			sourceRuntimeSessionId: "w1-session",
			intent: "question",
			text: "please confirm",
			to: ["coordinator"],
		});
		expect(post.deliveries).toEqual([
			{ recipientId: "coordinator", recipient: "coordinator", intent: "inform", status: "pending", echoCut: true },
		]);
		expect(wakeCoordinator).not.toHaveBeenCalled();
	});

	it("refuses to spawn workers or post to the board after the swarm has ended", async () => {
		const { port, persisted } = harness(session({ status: "completed" }));
		await expect(
			port.spawn({
				sourceRuntimeSessionId: "coordinator-session",
				goal: "more work",
				workers: [{ name: "builder", brief: "build more" }],
			}),
		).rejects.toThrow("start a new conversation");
		await expect(
			port.postBoard({
				sourceRuntimeSessionId: "coordinator-session",
				intent: "inform",
				text: "late note",
			}),
		).rejects.toThrow("start a new conversation");
		expect(persisted).toHaveLength(0);
	});

	it("rejects spawning while the swarm is paused until it is resumed", async () => {
		const { port } = harness(session({ status: "paused" }));
		await expect(
			port.spawn({
				sourceRuntimeSessionId: "coordinator-session",
				goal: "more work",
				workers: [{ name: "builder", brief: "build more" }],
			}),
		).rejects.toThrow("paused");
	});

	it("wakes the coordinator for a genuine worker question and reads the board", async () => {
		const { port, wakeCoordinator } = harness(session());
		await port.postBoard({
			sourceRuntimeSessionId: "w2-session",
			intent: "question",
			text: "which file?",
			to: ["coordinator"],
		});
		expect(wakeCoordinator).toHaveBeenCalledTimes(1);
		const { posts } = await port.readBoard({
			sourceRuntimeSessionId: "coordinator-session",
			filter: { from: "researcher" },
		});
		expect(posts).toHaveLength(1);
		expect(posts[0]?.text).toBe("which file?");
	});

	it("waits in ending when copies still hold unlanded changes and lands all on choice", async () => {
		const trees = new Map<string, TreeSnapshot>([
			["/work", { files: { "a.txt": "A" } }],
			["/.copy-w1", { files: { "a.txt": "A1" } }],
		]);
		const h = harness(
			session({
				workers: [
					{
						id: "w1",
						handle: "builder",
						sessionId: "w1-session",
						state: "completed",
						workingCopyPath: "/.copy-w1",
						baseSnapshot: { files: { "a.txt": "A" } },
					},
					{
						id: "w2",
						handle: "clean",
						sessionId: "w2-session",
						state: "completed",
						workingCopyPath: "/.copy-w2",
						baseSnapshot: { files: { "a.txt": "A" } },
					},
				],
			}),
			trees,
		);
		const { port, disposeWorkerSession } = h;
		trees.set("/.copy-w2", { files: { "a.txt": "A" } });
		const ending = await port.endSwarm({ sourceRuntimeSessionId: "coordinator-session", summary: "done" });
		expect(ending.session.status).toBe("ending");
		expect(ending.session.workers.find((worker) => worker.id === "w1")?.state).not.toBe("retired");
		expect(ending.session.workers.find((worker) => worker.id === "w2")?.state).toBe("retired");
		expect(ending.session.workers.find((worker) => worker.id === "w1")?.unlandedFiles).toBe(1);
		expect(disposeWorkerSession).toHaveBeenCalledWith("w2-session");

		const kept = await port.endSwarm({
			sourceRuntimeSessionId: "coordinator-session",
			summary: "done",
			choice: { kind: "continue" },
		});
		expect(kept.session.status).toBe("running");
		expect(kept.session.workers.find((worker) => worker.id === "w1")?.state).not.toBe("retired");

		const ended = await port.endSwarm({
			sourceRuntimeSessionId: "coordinator-session",
			summary: "done",
			choice: { kind: "land-all" },
		});
		expect(ended.session.status).toBe("completed");
		expect(ended.session.workers.every((worker) => worker.state === "retired")).toBe(true);
		expect(trees.get("/work")?.files["a.txt"]).toBe("A1");
		expect(h.latest.landings?.[0]).toMatchObject({ workerId: "w1", kind: "landed", status: "landed" });
		expect(h.latest.board.at(-1)?.system).toMatchObject({ kind: "landed", worker: "builder" });
	});

	it("ends directly with a choice from a paused swarm without a prior ending pass", async () => {
		const trees = new Map<string, TreeSnapshot>([
			["/work", { files: { "a.txt": "A" } }],
			["/.copy-w1", { files: { "a.txt": "A1" } }],
			["/.copy-w2", { files: { "a.txt": "A" } }],
		]);
		const h = harness(
			session({
				status: "paused",
				pauseReason: "app-restart",
				pausedAt: 5,
				workers: [
					{
						id: "w1",
						handle: "builder",
						sessionId: "w1-session",
						state: "completed",
						workingCopyPath: "/.copy-w1",
						baseSnapshot: { files: { "a.txt": "A" } },
					},
					{
						id: "w2",
						handle: "clean",
						sessionId: "w2-session",
						state: "completed",
						workingCopyPath: "/.copy-w2",
						baseSnapshot: { files: { "a.txt": "A" } },
					},
				],
			}),
			trees,
		);
		const ended = await h.port.endSwarm({
			sourceRuntimeSessionId: "coordinator-session",
			summary: "done",
			choice: { kind: "land-all" },
		});
		expect(ended.session.status).toBe("completed");
		expect(ended.session.workers.every((worker) => worker.state === "retired")).toBe(true);
		expect(trees.get("/work")?.files["a.txt"]).toBe("A1");
	});

	it("snapshots discarded changes and restores them for a later landing", async () => {
		const trees = new Map<string, TreeSnapshot>([
			["/work", { files: { "a.txt": "A" } }],
			["/.copy-w1", { files: { "a.txt": "A1" } }],
		]);
		const h = harness(
			session({
				workers: [
					{
						id: "w1",
						handle: "builder",
						sessionId: "w1-session",
						state: "completed",
						workingCopyPath: "/.copy-w1",
						baseSnapshot: { files: { "a.txt": "A" } },
						unlandedFiles: 1,
					},
					{ id: "w2", handle: "reader", sessionId: "w2-session", state: "idle", kind: "readonly" },
				],
			}),
			trees,
		);
		const { port } = h;
		await expect(
			port.removeWorker({ sourceRuntimeSessionId: "coordinator-session", worker: "builder" }),
		).rejects.toThrow("has unlanded changes");
		const removed = await port.removeWorker({
			sourceRuntimeSessionId: "coordinator-session",
			worker: "builder",
			changes: "discard",
		});
		const discard = removed.session.landings?.[0];
		expect(discard).toMatchObject({ kind: "discarded", status: "discarded", files: ["a.txt"] });
		expect(discard?.discardSnapshot).toEqual({ files: { "a.txt": "A1" } });
		expect(removed.session.workers[0]?.state).toBe("retired");
		expect(removed.session.board.at(-1)?.system).toMatchObject({ kind: "discarded", worker: "builder" });

		trees.set("/.copy-w1", { files: {} });
		const restored = await port.restoreDiscard({
			sourceRuntimeSessionId: "coordinator-session",
			landingId: discard!.id,
		});
		expect(restored.session.landings?.[0]?.status).toBe("restored");
		expect(restored.session.workers[0]).toMatchObject({ state: "retired", unlandedFiles: 1 });
		expect(trees.get("/.copy-w1")).toEqual({ files: { "a.txt": "A1" } });

		const landed = await port.land({ sourceRuntimeSessionId: "coordinator-session", worker: "builder" });
		expect(landed.results[0]).toMatchObject({ worker: "builder", status: "landed", files: ["a.txt"] });
		expect(h.latest.workers.find((worker) => worker.id === "w1")?.unlandedFiles).toBe(0);
		expect(trees.get("/work")?.files["a.txt"]).toBe("A1");
	});

	it("lands a clean copy without adding a landing record or a landed system event", async () => {
		const trees = new Map<string, TreeSnapshot>([
			["/work", { files: { "a.txt": "A" } }],
			["/.copy-w1", { files: { "a.txt": "A" } }],
		]);
		const h = harness(
			session({
				workers: [
					{
						id: "w1",
						handle: "builder",
						sessionId: "w1-session",
						state: "completed",
						workingCopyPath: "/.copy-w1",
						baseSnapshot: { files: { "a.txt": "A" } },
					},
				],
			}),
			trees,
		);
		const result = await h.port.land({ sourceRuntimeSessionId: "coordinator-session", worker: "builder" });
		expect(result.results[0]).toMatchObject({ worker: "builder", status: "landed", files: [] });
		expect(result.results[0]?.landingId).toBeUndefined();
		expect(h.latest.landings).toBeUndefined();
		expect(h.latest.board).toEqual([]);
		expect(h.latest.workers[0]).toMatchObject({ unlandedFiles: 0 });
	});

	it("bumps rev when restoring and re-discarding the same record, then records a new landed entry on a later land", async () => {
		const trees = new Map<string, TreeSnapshot>([
			["/work", { files: { "a.txt": "A" } }],
			["/.copy-w1", { files: { "a.txt": "A1" } }],
		]);
		const h = harness(
			session({
				workers: [
					{
						id: "w1",
						handle: "builder",
						sessionId: "w1-session",
						state: "retired",
						workingCopyPath: "/.copy-w1",
						baseSnapshot: { files: { "a.txt": "A" } },
					},
					{ id: "w2", handle: "reader", sessionId: "w2-session", state: "idle", kind: "readonly" },
				],
				landings: [
					{
						id: "landing:d",
						workerId: "w1",
						files: ["a.txt"],
						kind: "discarded",
						status: "discarded",
						discardSnapshot: { files: { "a.txt": "A1" } },
						at: 100,
					},
				],
			}),
			trees,
		);
		const restored = await h.port.restoreDiscard({
			sourceRuntimeSessionId: "coordinator-session",
			landingId: "landing:d",
		});
		expect(restored.session.landings?.[0]).toMatchObject({
			id: "landing:d",
			status: "restored",
			rev: 2,
			at: 100,
		});
		expect(restored.session.workers[0]).toMatchObject({ state: "retired", unlandedFiles: 1 });

		trees.set("/.copy-w1", { files: { "a.txt": "A2" } });
		const rediscarded = await h.port.removeWorker({
			sourceRuntimeSessionId: "coordinator-session",
			worker: "builder",
		});
		expect(rediscarded.session.landings).toHaveLength(1);
		expect(rediscarded.session.landings?.[0]).toMatchObject({
			id: "landing:d",
			files: ["a.txt"],
			status: "discarded",
			rev: 3,
			at: 100,
			discardSnapshot: { files: { "a.txt": "A2" } },
		});

		const restoredAgain = await h.port.restoreDiscard({
			sourceRuntimeSessionId: "coordinator-session",
			landingId: "landing:d",
		});
		expect(restoredAgain.session.landings?.[0]).toMatchObject({ status: "restored", rev: 4, at: 100 });
		const landed = await h.port.land({ sourceRuntimeSessionId: "coordinator-session", worker: "builder" });
		expect(landed.results[0]).toMatchObject({ worker: "builder", status: "landed", files: ["a.txt"] });
		expect(landed.results[0]?.landingId).toBeDefined();
		expect(h.latest.landings).toHaveLength(2);
		expect(h.latest.landings?.[0]).toMatchObject({ id: "landing:d", kind: "discarded", status: "restored", rev: 4 });
		expect(h.latest.landings?.[1]).toMatchObject({
			id: landed.results[0]?.landingId,
			rev: 1,
			kind: "landed",
			status: "landed",
		});
		expect(trees.get("/work")?.files["a.txt"]).toBe("A2");
	});

	it("re-discards a retired worker's restored changes on end with discard-all, reusing the same record", async () => {
		const trees = new Map<string, TreeSnapshot>([
			["/work", { files: { "a.txt": "A" } }],
			["/.copy-w1", { files: { "a.txt": "A1" } }],
		]);
		const h = harness(
			session({
				status: "ending",
				workers: [
					{
						id: "w1",
						handle: "builder",
						sessionId: "w1-session",
						state: "retired",
						workingCopyPath: "/.copy-w1",
						baseSnapshot: { files: { "a.txt": "A" } },
						unlandedFiles: 1,
					},
				],
				landings: [
					{
						id: "landing:d",
						workerId: "w1",
						files: ["a.txt"],
						kind: "discarded",
						status: "restored",
						discardSnapshot: { files: { "a.txt": "A1" } },
						at: 100,
					},
				],
			}),
			trees,
		);
		const ended = await h.port.endSwarm({
			sourceRuntimeSessionId: "coordinator-session",
			summary: "done",
			choice: { kind: "discard-all" },
		});
		expect(ended.session.status).toBe("completed");
		expect(ended.session.landings).toHaveLength(1);
		expect(ended.session.landings?.[0]).toMatchObject({
			id: "landing:d",
			files: ["a.txt"],
			status: "discarded",
			rev: 2,
			at: 100,
			discardSnapshot: { files: { "a.txt": "A1" } },
		});
	});

	it("restores a legacy discard record with empty files and still lets the worker land again", async () => {
		const trees = new Map<string, TreeSnapshot>([
			["/work", { files: { "a.txt": "A" } }],
			["/.copy-w1", { files: {} }],
		]);
		const h = harness(
			session({
				workers: [
					{
						id: "w1",
						handle: "builder",
						sessionId: "w1-session",
						state: "retired",
						workingCopyPath: "/.copy-w1",
						baseSnapshot: { files: { "a.txt": "A" } },
					},
				],
				landings: [
					{
						id: "landing:legacy",
						workerId: "w1",
						files: [],
						kind: "discarded",
						status: "discarded",
						discardSnapshot: { files: { "a.txt": "A1" } },
						at: 50,
					},
				],
			}),
			trees,
		);
		const restored = await h.port.restoreDiscard({
			sourceRuntimeSessionId: "coordinator-session",
			landingId: "landing:legacy",
		});
		expect(restored.session.workers[0]).toMatchObject({ state: "retired", unlandedFiles: 1 });
		expect(restored.session.landings?.[0]).toMatchObject({ status: "restored", rev: 2, at: 50 });

		const landed = await h.port.land({ sourceRuntimeSessionId: "coordinator-session", worker: "builder" });
		expect(landed.results[0]).toMatchObject({ worker: "builder", status: "landed", files: ["a.txt"] });
		expect(trees.get("/work")?.files["a.txt"]).toBe("A1");
	});

	it("records verified and outdated verdicts from verifier posts", async () => {
		const make = (copyChangedAt: number) => {
			const trees = new Map<string, TreeSnapshot>([
				["/work", { files: { "a.txt": "A" } }],
				["/.copy-w1", { files: { "a.txt": "A1" } }],
			]);
			return harness(
				session({
					workers: [
						{
							id: "w1",
							handle: "builder",
							sessionId: "w1-session",
							state: "completed",
							workingCopyPath: "/.copy-w1",
							baseSnapshot: { files: { "a.txt": "A" } },
							copyChangedAt,
						},
						{
							id: "w2",
							handle: "checker",
							sessionId: "w2-session",
							state: "completed",
							kind: "verifier",
						},
					],
					board: [
						{
							id: "post-1",
							seq: 1,
							authorWorkerId: "w2",
							text: "Looks good @builder",
							intent: "inform",
							to: ["builder"],
							source: "model",
							timestamp: 500,
						},
					],
				}),
				trees,
			);
		};
		const verified = make(400);
		await verified.port.land({ sourceRuntimeSessionId: "coordinator-session", worker: "builder" });
		expect(verified.latest.landings?.[0]).toMatchObject({ verified: true, verdictOutdated: false });
		expect(verified.latest.board.at(-1)?.system).toMatchObject({ kind: "landed", verdict: "verified" });

		const outdated = make(600);
		await outdated.port.land({ sourceRuntimeSessionId: "coordinator-session", worker: "builder" });
		expect(outdated.latest.landings?.[0]).toMatchObject({ verified: false, verdictOutdated: true });
		expect(outdated.latest.board.at(-1)?.system).toMatchObject({ kind: "landed", verdict: "outdated" });
	});

	it("counts a first copy measurement with unlanded changes as newer than an earlier verifier post", async () => {
		const trees = new Map<string, TreeSnapshot>([
			["/work", { files: { "a.txt": "A" } }],
			["/.copy-w1", { files: { "a.txt": "A1" } }],
		]);
		const h = harness(
			session({
				workers: [
					{
						id: "w1",
						handle: "builder",
						sessionId: "w1-session",
						state: "completed",
						workingCopyPath: "/.copy-w1",
						baseSnapshot: { files: { "a.txt": "A" } },
					},
					{
						id: "w2",
						handle: "checker",
						sessionId: "w2-session",
						state: "completed",
						kind: "verifier",
					},
				],
				board: [
					{
						id: "post-1",
						seq: 1,
						authorWorkerId: "w2",
						text: "Looks good @builder",
						intent: "inform",
						to: ["builder"],
						source: "model",
						timestamp: 500,
					},
				],
			}),
			trees,
		);
		await h.port.land({ sourceRuntimeSessionId: "coordinator-session", worker: "builder" });
		expect(h.latest.landings?.[0]).toMatchObject({ verified: false, verdictOutdated: true });
		expect(h.latest.board.at(-1)?.system).toMatchObject({ kind: "landed", verdict: "outdated" });
	});

	it("marks a worker blocked by a sync conflict and clears it on a later landing", async () => {
		const trees = new Map<string, TreeSnapshot>([
			["/work", { files: { "a.txt": "A", "clash.txt": "coordinator" } }],
			["/.copy-w1", { files: { "a.txt": "A", "clash.txt": "worker" } }],
		]);
		const h = harness(
			session({
				workers: [
					{
						id: "w1",
						handle: "builder",
						sessionId: "w1-session",
						state: "completed",
						workingCopyPath: "/.copy-w1",
						baseSnapshot: { files: { "a.txt": "A", "clash.txt": "base" } },
					},
				],
			}),
			trees,
		);
		const { port } = h;
		const conflicted = await port.land({ sourceRuntimeSessionId: "coordinator-session", worker: "builder" });
		expect(conflicted.results[0]).toMatchObject({ status: "conflicted", files: ["clash.txt"] });
		expect(h.latest.workers[0]).toMatchObject({ blockedReason: "sync-conflict", blockedFiles: 1 });
		expect(h.latest.board.at(-1)?.system).toMatchObject({ kind: "conflict", worker: "builder", files: 1 });

		trees.set("/.copy-w1", { files: { "a.txt": "A2", "clash.txt": "coordinator" } });
		const landed = await port.land({ sourceRuntimeSessionId: "coordinator-session", worker: "builder" });
		expect(landed.results[0]?.status).toBe("landed");
		expect(h.latest.workers[0]?.blockedReason).toBeUndefined();
	});

	it("refuses to land a worker whose turn is still running", async () => {
		const trees = new Map<string, TreeSnapshot>([
			["/work", { files: { "a.txt": "A" } }],
			["/.copy-w1", { files: { "a.txt": "A1" } }],
		]);
		const h = harness(session(), trees);
		const result = await h.port.land({ sourceRuntimeSessionId: "coordinator-session", worker: "builder" });
		expect(result.results[0]).toMatchObject({ worker: "builder", status: "worker-busy", files: [] });
		expect(trees.get("/work")?.files["a.txt"]).toBe("A");
		expect(h.persisted).toHaveLength(0);
		expect(h.wakeWorker).not.toHaveBeenCalled();
	});

	it("records a conflict for a retired worker's restored changes without waking or blocking it", async () => {
		const trees = new Map<string, TreeSnapshot>([
			["/work", { files: { "a.txt": "A", "clash.txt": "coordinator" } }],
			["/.copy-w1", { files: { "a.txt": "A", "clash.txt": "worker" } }],
		]);
		const h = harness(
			session({
				workers: [
					{
						id: "w1",
						handle: "builder",
						sessionId: "w1-session",
						state: "retired",
						workingCopyPath: "/.copy-w1",
						baseSnapshot: { files: { "a.txt": "A", "clash.txt": "base" } },
						unlandedFiles: 1,
					},
				],
				landings: [
					{
						id: "landing:discarded",
						workerId: "w1",
						files: ["clash.txt"],
						kind: "discarded",
						status: "restored",
						discardSnapshot: { files: { "a.txt": "A", "clash.txt": "worker" } },
						at: 10,
					},
				],
			}),
			trees,
		);
		const conflicted = await h.port.land({ sourceRuntimeSessionId: "coordinator-session", worker: "builder" });
		expect(conflicted.results[0]).toMatchObject({ worker: "builder", status: "conflicted", files: ["clash.txt"] });
		expect(h.latest.workers[0]).toMatchObject({ state: "retired" });
		expect(h.latest.workers[0]?.blockedReason).toBeUndefined();
		expect(h.wakeWorker).not.toHaveBeenCalled();
		expect(h.latest.board.at(-1)?.system).toMatchObject({ kind: "conflict", worker: "builder", files: 1 });
	});

	it("retires a running worker after interrupting it when removing with changes=land", async () => {
		const trees = new Map<string, TreeSnapshot>([
			["/work", { files: { "a.txt": "A" } }],
			["/.copy-w1", { files: { "a.txt": "A1" } }],
		]);
		const h = harness(
			session({
				workers: [
					{
						id: "w1",
						handle: "builder",
						sessionId: "w1-session",
						state: "running",
						workingCopyPath: "/.copy-w1",
						baseSnapshot: { files: { "a.txt": "A" } },
					},
				],
			}),
			trees,
		);
		const removed = await h.port.removeWorker({
			sourceRuntimeSessionId: "coordinator-session",
			worker: "builder",
			changes: "land",
		});
		expect(h.interruptWorker).toHaveBeenCalledWith(expect.anything(), "w1");
		expect(removed.session.workers[0]?.state).toBe("retired");
		expect(trees.get("/work")?.files["a.txt"]).toBe("A1");
	});
});
