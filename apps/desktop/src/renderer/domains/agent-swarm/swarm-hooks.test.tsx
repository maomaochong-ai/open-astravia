// @vitest-environment jsdom
import { AGENT_SWARM_SCHEMA_VERSION, type SwarmSessionDocument } from "@astravia/agent-swarm";
import { shareStructure } from "@shared/lib/share-structure";
import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useSwarmViewModel, useWhileLive } from "./swarm-hooks";

function document(overrides: Partial<SwarmSessionDocument> = {}): SwarmSessionDocument {
	return {
		schemaVersion: AGENT_SWARM_SCHEMA_VERSION,
		id: "swarm-1",
		name: "Swarm",
		goal: "Ship it",
		cwd: "/work",
		workspaceMode: "copy",
		status: "running",
		coordinator: { id: "coordinator:1", sessionId: "coordinator-session" },
		workers: [
			{ id: "worker-1", handle: "builder", sessionId: "worker-session-1", state: "running" },
			{ id: "worker-2", handle: "tester", sessionId: "worker-session-2", state: "running" },
		],
		tasks: [],
		board: [
			{
				id: "post-1",
				seq: 1,
				authorWorkerId: "coordinator:1",
				text: "start",
				intent: "inform",
				to: ["builder"],
				source: "model",
				timestamp: 1,
			},
		],
		createdAt: 1,
		updatedAt: 1,
		...overrides,
	};
}

describe("swarm hooks", () => {
	it("holds a hidden view still and catches up when shown", () => {
		const { result, rerender } = renderHook(({ value, live }) => useWhileLive(value, live), {
			initialProps: { value: 1, live: true },
		});
		rerender({ value: 2, live: true });
		rerender({ value: 3, live: false });
		expect(result.current).toBe(2);
		rerender({ value: 3, live: true });
		expect(result.current).toBe(3);
	});

	it("reuses the model when a push repeats what is known and only replaces the worker that moved", () => {
		const first = document();
		const { result, rerender } = renderHook(({ session }) => useSwarmViewModel(session), {
			initialProps: { session: shareStructure<SwarmSessionDocument | undefined>(undefined, first) },
		});
		const before = result.current!;

		const repeated = structuredClone(first);
		rerender({ session: shareStructure(first, repeated) });
		expect(result.current).toBe(before);

		const pushed: SwarmSessionDocument = {
			...structuredClone(first),
			updatedAt: 2,
			workers: first.workers.map((worker, index) => (index === 1 ? { ...worker, state: "completed" } : worker)),
		};
		rerender({ session: shareStructure(first, pushed) });
		expect(result.current).not.toBe(before);
		expect(result.current?.workers[0]).toBe(before.workers[0]);
		expect(result.current?.workers[1]?.status).toEqual({ kind: "idle" });
		expect(result.current?.posts).toBe(before.posts);
	});
});
