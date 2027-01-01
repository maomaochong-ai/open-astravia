// @vitest-environment jsdom
import { AGENT_SWARM_SCHEMA_VERSION, type SwarmSessionDocument } from "@astravia/agent-swarm";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useSwarmActivity } from "./useSwarmActivity";

function swarm(overrides: Partial<SwarmSessionDocument> = {}): SwarmSessionDocument {
	return {
		schemaVersion: AGENT_SWARM_SCHEMA_VERSION,
		id: "swarm-1",
		name: "Swarm",
		goal: "Ship it",
		cwd: "/work",
		workspaceMode: "copy",
		status: "running",
		coordinator: { id: "coordinator:1", sessionId: "coordinator-session" },
		workers: [{ id: "worker-1", handle: "builder", sessionId: "worker-session-1", state: "running" }],
		tasks: [
			{
				id: "task-1",
				title: "Build module",
				objective: "Build module",
				assignedWorkerId: "worker-1",
				state: "running",
				createdAt: 1,
				updatedAt: 1,
			},
		],
		board: [],
		createdAt: 1,
		updatedAt: 1,
		...overrides,
	};
}

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe("useSwarmActivity", () => {
	it("applies pushed swarm updates immediately so completed tasks tick without waiting for the next poll", async () => {
		let push: ((session: SwarmSessionDocument) => void) | undefined;
		const unsubscribe = vi.fn();
		const findByCoordinator = vi.fn(async () => swarm());
		const subscribe = vi.fn(async (_id: string, handler: (session: SwarmSessionDocument) => void) => {
			push = handler;
			return unsubscribe;
		});
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: {
				agentSwarm: { findByCoordinator, subscribe, subscribeCoordinator: vi.fn(async () => () => {}) },
			},
		});

		const { result, unmount } = renderHook(() => useSwarmActivity(["coordinator-session"]));
		await waitFor(() => expect(result.current.sessions).toHaveLength(1));
		await waitFor(() => expect(subscribe).toHaveBeenCalledWith("swarm-1", expect.any(Function)));
		expect(result.current.session?.tasks[0]?.state).toBe("running");

		const running = swarm().tasks[0];
		if (!running) throw new Error("test swarm needs a task");
		act(() => {
			push?.(swarm({ updatedAt: 2, tasks: [{ ...running, state: "completed", updatedAt: 2 }] }));
		});
		expect(result.current.session?.tasks[0]?.state).toBe("completed");

		unmount();
		expect(unsubscribe).toHaveBeenCalled();
	});

	it("loads a historical swarm read back from the session document together with its landings", async () => {
		const historical = swarm({
			id: "swarm-old",
			status: "completed",
			updatedAt: 9,
			coordinator: { id: "coordinator:old", sessionId: "runtime-new" },
			landings: [
				{ id: "legacy", workerId: "builder", files: ["a.ts"], status: "landed", at: 2 },
				{ id: "legacy-discarded", workerId: "builder", files: [], kind: "discarded", status: "discarded", at: 3 },
			],
		});
		const findByCoordinator = vi.fn(async () => historical);
		const subscribe = vi.fn(async () => () => {});
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: {
				agentSwarm: { findByCoordinator, subscribe, subscribeCoordinator: vi.fn(async () => () => {}) },
			},
		});
		const { result } = renderHook(() => useSwarmActivity(["runtime-new"]));
		await waitFor(() => expect(result.current.session?.id).toBe("swarm-old"));
		expect(result.current.session?.landings).toEqual(historical.landings);
		expect(findByCoordinator).toHaveBeenCalledWith("runtime-new");
		await waitFor(() => expect(subscribe).toHaveBeenCalledWith("swarm-old", expect.any(Function)));
	});

	it("shows a lazily created swarm from the coordinator subscription without waiting for the next poll", async () => {
		let push: ((session: SwarmSessionDocument) => void) | undefined;
		const unsubscribe = vi.fn();
		const findByCoordinator = vi.fn(async () => null);
		const subscribeCoordinator = vi.fn(async (_id: string, handler: (session: SwarmSessionDocument) => void) => {
			push = handler;
			return unsubscribe;
		});
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: {
				agentSwarm: {
					findByCoordinator,
					subscribe: vi.fn(async () => vi.fn()),
					subscribeCoordinator,
				},
			},
		});

		const { result, unmount } = renderHook(() => useSwarmActivity(["coordinator-new"]));
		await waitFor(() => expect(subscribeCoordinator).toHaveBeenCalledWith("coordinator-new", expect.any(Function)));
		expect(result.current.sessions).toHaveLength(0);

		act(() => {
			push?.(swarm({ id: "swarm-new", coordinator: { id: "coordinator:new", sessionId: "coordinator-new" } }));
		});
		expect(result.current.session?.id).toBe("swarm-new");

		unmount();
		expect(unsubscribe).toHaveBeenCalled();
	});
});
