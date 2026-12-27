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
			value: { agentSwarm: { findByCoordinator, subscribe } },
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
});
