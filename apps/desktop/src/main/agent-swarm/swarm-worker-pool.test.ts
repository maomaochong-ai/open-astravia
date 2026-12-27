import type { SwarmSessionDocument } from "@astravia/agent-swarm";
import type { RuntimeHost, SessionEvent } from "@astravia/runtime-core";
import { describe, expect, it, vi } from "vitest";
import { SwarmWorkerPool } from "./swarm-worker-pool.js";

interface PendingTurn {
	readonly text: string;
	finish: () => void;
}

function createFakeRuntime() {
	const listeners = new Map<string, Set<(event: SessionEvent) => void>>();
	const streaming = new Set<string>();
	const pending: PendingTurn[] = [];
	const prompts: Array<{ sessionId: string; text: string }> = [];
	let sessionCounter = 0;
	const runtime = {
		promptWhenAvailable: vi.fn(async (sessionId: string, request: { text: string }) => {
			prompts.push({ sessionId, text: request.text });
			streaming.add(sessionId);
			emit(sessionId, { type: "session.lifecycle", phase: "agent_start" } as SessionEvent);
			await new Promise<void>((resolve) => {
				pending.push({
					text: request.text,
					finish: () => {
						streaming.delete(sessionId);
						emit(sessionId, { type: "session.lifecycle", phase: "agent_end" } as SessionEvent);
						resolve();
					},
				});
			});
			return { status: "completed" as const };
		}),
		subscribe: (sessionId: string, handler: (event: SessionEvent) => void) => {
			const set = listeners.get(sessionId) ?? new Set<(event: SessionEvent) => void>();
			set.add(handler);
			listeners.set(sessionId, set);
			return () => set.delete(handler);
		},
		getState: (sessionId: string) => ({ isStreaming: streaming.has(sessionId) }),
		getMessages: () => [],
		abort: vi.fn(async () => undefined),
		disposeSession: vi.fn(async () => undefined),
	} as unknown as RuntimeHost;

	function emit(sessionId: string, event: SessionEvent) {
		for (const handler of listeners.get(sessionId) ?? []) handler(event);
	}

	return {
		runtime,
		pending,
		prompts,
		nextSessionId: () => `worker-session-${++sessionCounter}`,
	};
}

function sessionDocument(overrides: Partial<SwarmSessionDocument> = {}): SwarmSessionDocument {
	return {
		schemaVersion: 1,
		id: "swarm-1",
		name: "Swarm",
		cwd: "/work",
		workspaceMode: "copy",
		status: "running",
		coordinator: { id: "coordinator:1", sessionId: "coordinator-session" },
		workers: [
			{ id: "worker-1", handle: "builder", sessionId: "", state: "idle", workingCopyPath: "/work/.copy-1" },
			{ id: "worker-2", handle: "researcher", sessionId: "", state: "idle", workingCopyPath: "/work/.copy-2" },
		],
		tasks: [],
		board: [],
		createdAt: 0,
		updatedAt: 0,
		...overrides,
	};
}

function harness(maxConcurrent = 2) {
	let latest = sessionDocument();
	const fake = createFakeRuntime();
	const createdSessions: string[] = [];
	const onSettled = vi.fn();
	const onWorkerTurnEnded = vi.fn();
	const pool = new SwarmWorkerPool({
		parentSessionId: "coordinator-session",
		maxConcurrent,
		runtime: () => fake.runtime,
		createWorkerRuntime: vi.fn(async (_session: SwarmSessionDocument, worker) => {
			const sessionId = fake.nextSessionId();
			createdSessions.push(`${worker.id}:${sessionId}`);
			return { sessionId };
		}),
		readSession: () => latest,
		persist: async (next) => {
			latest = next;
		},
		onSettled,
		onWorkerTurnEnded,
	});
	return {
		pool,
		fake,
		createdSessions,
		onSettled,
		onWorkerTurnEnded,
		setTasks(tasks: SwarmSessionDocument["tasks"]) {
			latest = { ...latest, tasks };
			return latest;
		},
		setStatus(status: SwarmSessionDocument["status"]) {
			latest = { ...latest, status };
			return latest;
		},
		setWorkers(workers: SwarmSessionDocument["workers"]) {
			latest = { ...latest, workers };
			return latest;
		},
		get latest() {
			return latest;
		},
	};
}

const task = (id: string, workerId: string, objective: string) => ({
	id,
	objective,
	assignedWorkerId: workerId,
	state: "queued" as const,
	createdAt: 0,
	updatedAt: 0,
});

describe("SwarmWorkerPool", () => {
	it("leaves idle workers in standby without creating sessions", () => {
		const h = harness();
		expect(h.latest.workers.every((worker) => worker.sessionId === "" && worker.state === "idle")).toBe(true);
		expect(h.createdSessions).toEqual([]);
	});

	it("runs a dispatched task in a subagent child session and completes it on agent_end", async () => {
		const h = harness();
		await h.pool.dispatch(h.setTasks([task("task:abc12345", "worker-1", "build the module")]), [
			task("task:abc12345", "worker-1", "build the module"),
		]);
		await vi.waitFor(() => expect(h.fake.prompts).toHaveLength(1));
		expect(h.createdSessions).toEqual(["worker-1:worker-session-1"]);
		expect(h.fake.prompts[0]).toMatchObject({ sessionId: "worker-session-1" });
		expect(h.fake.prompts[0].text).toContain("build the module");

		expect(h.latest.workers[0]).toMatchObject({ sessionId: "worker-session-1", state: "running" });
		expect(h.latest.tasks[0]).toMatchObject({ state: "running" });

		await vi.waitFor(() => expect(h.fake.pending).toHaveLength(1));
		h.fake.pending[0].finish();
		await vi.waitFor(() => expect(h.latest.tasks[0].state).toBe("completed"));
		expect(h.latest.workers[0].state).toBe("completed");
		await vi.waitFor(() =>
			expect(h.onWorkerTurnEnded).toHaveBeenCalledWith(
				expect.objectContaining({ workerId: "worker-1", status: "completed" }),
			),
		);
		await vi.waitFor(() => expect(h.onSettled).toHaveBeenCalled());
	});

	it("keeps tasks beyond maxConcurrent queued in standby until a slot frees", async () => {
		const h = harness(1);
		const tasks = [task("task:aaa11111", "worker-1", "first"), task("task:bbb22222", "worker-2", "second")];
		await h.pool.dispatch(h.setTasks(tasks), tasks);
		await vi.waitFor(() => expect(h.fake.prompts).toHaveLength(1));
		expect(h.fake.prompts[0].text).toContain("first");
		expect(h.latest.tasks.find((candidate) => candidate.id === "task:bbb22222")?.state).toBe("queued");
		expect(h.latest.workers.find((worker) => worker.id === "worker-2")?.state).toBe("idle");

		await vi.waitFor(() => expect(h.fake.pending).toHaveLength(1));
		h.fake.pending[0].finish();
		await vi.waitFor(() => expect(h.fake.prompts).toHaveLength(2));
		expect(h.fake.prompts[1].text).toContain("second");
		await vi.waitFor(() =>
			expect(h.latest.tasks.find((candidate) => candidate.id === "task:bbb22222")?.state).toBe("running"),
		);
		await vi.waitFor(() => expect(h.fake.pending).toHaveLength(2));
		h.fake.pending[1].finish();
		await vi.waitFor(() => expect(h.onSettled).toHaveBeenCalled());
	});

	it("reuses one worker session across later tasks and direct messages", async () => {
		const h = harness();
		const first = task("task:aaa11111", "worker-1", "first job");
		await h.pool.dispatch(h.setTasks([first]), [first]);
		await vi.waitFor(() => expect(h.fake.pending).toHaveLength(1));
		h.fake.pending[0].finish();
		await vi.waitFor(() => expect(h.latest.tasks[0].state).toBe("completed"));

		const second = task("task:bbb22222", "worker-1", "second job");
		await h.pool.dispatch(h.setTasks([first, second]), [second]);
		await vi.waitFor(() => expect(h.fake.prompts).toHaveLength(2));
		expect(h.createdSessions).toEqual(["worker-1:worker-session-1"]);
		expect(h.fake.prompts[1]).toMatchObject({ sessionId: "worker-session-1" });
		expect(h.fake.prompts[1].text).toContain("second job");
		await vi.waitFor(() => expect(h.fake.pending).toHaveLength(2));
		h.fake.pending[1].finish();
		await vi.waitFor(() => expect(h.latest.tasks[1].state).toBe("completed"));

		await h.pool.wake(h.latest, "worker-1", "follow up question");
		await vi.waitFor(() => expect(h.fake.prompts).toHaveLength(3));
		expect(h.fake.prompts[2]).toMatchObject({ sessionId: "worker-session-1" });
		expect(h.fake.prompts[2].text).toContain("follow up question");
		expect(h.createdSessions).toEqual(["worker-1:worker-session-1"]);
	});

	it("runs one turn at a time for a worker and reports a failed turn with its error message", async () => {
		const h = harness(2);
		const first = task("task:aaa11111", "worker-1", "first job");
		const second = task("task:bbb22222", "worker-1", "second job");
		await h.pool.dispatch(h.setTasks([first, second]), [first, second]);
		await vi.waitFor(() => expect(h.fake.prompts).toHaveLength(1));
		expect(h.fake.prompts[0].text).toContain("first job");
		await vi.waitFor(() => expect(h.fake.pending).toHaveLength(1));
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(h.fake.prompts).toHaveLength(1);
		h.fake.pending[0].finish();
		await vi.waitFor(() => expect(h.fake.prompts).toHaveLength(2));
		expect(h.fake.prompts[1]).toMatchObject({ sessionId: "worker-session-1" });
		expect(h.fake.prompts[1].text).toContain("second job");
		await vi.waitFor(() => expect(h.fake.pending).toHaveLength(2));
		h.fake.pending[1].finish();
		await vi.waitFor(() => expect(h.latest.tasks[1].state).toBe("completed"));

		const fake = createFakeRuntime();
		let failedSession = sessionDocument({ tasks: [task("task:ccc33333", "worker-1", "boom")] });
		const onWorkerTurnEnded = vi.fn();
		const pool = new SwarmWorkerPool({
			parentSessionId: "coordinator-session",
			maxConcurrent: 2,
			runtime: () => fake.runtime,
			createWorkerRuntime: vi.fn(async () => {
				throw new Error("worker session could not open");
			}),
			readSession: () => failedSession,
			persist: async (next) => {
				failedSession = next;
			},
			onWorkerTurnEnded,
		});
		await pool.dispatch(failedSession, failedSession.tasks);
		await vi.waitFor(() =>
			expect(onWorkerTurnEnded).toHaveBeenCalledWith(
				expect.objectContaining({
					workerId: "worker-1",
					status: "failed",
					errorMessage: expect.stringContaining("worker session could not open"),
				}),
			),
		);
	});

	it("does not start queued work while the swarm is paused", async () => {
		const h = harness(1);
		const tasks = [task("task:aaa11111", "worker-1", "first"), task("task:bbb22222", "worker-2", "second")];
		await h.pool.dispatch(h.setTasks(tasks), tasks);
		await vi.waitFor(() => expect(h.fake.prompts).toHaveLength(1));
		h.setStatus("paused");
		h.pool.interruptAll();
		await new Promise((resolve) => setTimeout(resolve, 120));
		expect(h.fake.prompts).toHaveLength(1);
	});

	it("does not start queued work for a worker that was retired while waiting", async () => {
		const h = harness(1);
		const tasks = [task("task:aaa11111", "worker-1", "first"), task("task:bbb22222", "worker-2", "second")];
		await h.pool.dispatch(h.setTasks(tasks), tasks);
		await vi.waitFor(() => expect(h.fake.prompts).toHaveLength(1));
		h.setWorkers(
			h.latest.workers.map((worker) =>
				worker.id === "worker-2" ? { ...worker, state: "retired" as const } : worker,
			),
		);
		await vi.waitFor(() => expect(h.fake.pending).toHaveLength(1));
		h.fake.pending[0].finish();
		await vi.waitFor(() => expect(h.latest.tasks[0].state).toBe("completed"));
		await new Promise((resolve) => setTimeout(resolve, 40));
		expect(h.fake.prompts).toHaveLength(1);
		expect(h.createdSessions).toEqual(["worker-1:worker-session-1"]);
	});

	it("keeps a retired worker retired when a late completion snapshot arrives", async () => {
		const h = harness();
		const only = task("task:aaa11111", "worker-1", "job");
		await h.pool.dispatch(h.setTasks([only]), [only]);
		await vi.waitFor(() => expect(h.fake.prompts).toHaveLength(1));
		h.setWorkers(
			h.latest.workers.map((worker) =>
				worker.id === "worker-1" ? { ...worker, state: "retired" as const } : worker,
			),
		);
		h.fake.pending[0].finish();
		await vi.waitFor(() => expect(h.latest.tasks[0].state).toBe("completed"));
		await new Promise((resolve) => setTimeout(resolve, 30));
		expect(h.latest.workers.find((worker) => worker.id === "worker-1")?.state).toBe("retired");
	});

	it("keeps the running task and worker intact when a pause interrupts the worker turn", async () => {
		const h = harness();
		const only = task("task:aaa11111", "worker-1", "long research");
		await h.pool.dispatch(h.setTasks([only]), [only]);
		await vi.waitFor(() => expect(h.fake.prompts).toHaveLength(1));
		await vi.waitFor(() => expect(h.latest.tasks[0].state).toBe("running"));

		h.pool.interruptAll();
		await new Promise((resolve) => setTimeout(resolve, 30));

		// 中断只是暂停：任务仍是在执行中，不会被标成失败或取消而出现删除线。
		expect(h.latest.tasks[0].state).toBe("running");
		expect(h.latest.workers[0].state).toBe("running");
	});
});
