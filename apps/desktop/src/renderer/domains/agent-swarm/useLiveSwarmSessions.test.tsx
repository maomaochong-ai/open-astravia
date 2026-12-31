// @vitest-environment jsdom
import { AGENT_SWARM_SCHEMA_VERSION, type SwarmSessionDocument } from "@astravia/agent-swarm";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useLiveSwarmSessions } from "./useLiveSwarmSessions";

function document(overrides: Partial<SwarmSessionDocument> = {}): SwarmSessionDocument {
	return {
		schemaVersion: AGENT_SWARM_SCHEMA_VERSION,
		id: "swarm-1",
		name: "Swarm",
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

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

function mount() {
	let push: ((next: SwarmSessionDocument) => void) | undefined;
	const unsubscribe = vi.fn();
	const subscribe = vi.fn(async (_id: string, handler: (next: SwarmSessionDocument) => void) => {
		push = handler;
		return unsubscribe;
	});
	Object.defineProperty(window, "astravia", {
		configurable: true,
		value: { agentSwarm: { subscribe } },
	});
	const load = vi.fn(async () => [document()]);
	const view = renderHook(() => useLiveSwarmSessions(load, "key"));
	return { view, push: () => push };
}

describe("useLiveSwarmSessions", () => {
	it("keeps the session and list when a push repeats what is already known", async () => {
		const { view, push } = mount();
		await waitFor(() => expect(view.result.current.sessions).toHaveLength(1));
		const first = view.result.current.sessions[0]!;
		const firstList = view.result.current.sessions;
		const captured = push();
		act(() => captured?.(structuredClone(first)));
		expect(view.result.current.sessions).toBe(firstList);
		expect(view.result.current.sessions[0]).toBe(first);
	});

	it("ignores a push carrying an older document than the one already shown", async () => {
		const { view, push } = mount();
		await waitFor(() => expect(view.result.current.sessions).toHaveLength(1));
		const first = view.result.current.sessions[0]!;
		const captured = push();
		// e.g. a late app-restart pause push arriving after the user ended the swarm.
		act(() =>
			captured?.({
				...structuredClone(first),
				status: "completed",
				updatedAt: 5,
			}),
		);
		const ended = view.result.current.sessions[0]!;
		expect(ended.status).toBe("completed");
		act(() =>
			captured?.({
				...structuredClone(first),
				status: "paused",
				pauseReason: "app-restart",
				updatedAt: 3,
			}),
		);
		expect(view.result.current.sessions[0]?.status).toBe("completed");
		expect(view.result.current.sessions[0]).toBe(ended);
	});

	it("ignores a stale snapshot with the same timestamp as the newer state", async () => {
		const { view, push } = mount();
		await waitFor(() => expect(view.result.current.sessions).toHaveLength(1));
		const first = view.result.current.sessions[0]!;
		const captured = push();
		act(() =>
			captured?.({
				...structuredClone(first),
				status: "completed",
				updatedAt: 5,
			}),
		);
		act(() =>
			captured?.({
				...structuredClone(first),
				status: "paused",
				pauseReason: "app-restart",
				updatedAt: 5,
			}),
		);
		expect(view.result.current.sessions[0]?.status).toBe("completed");
	});

	it("does not let a polling reload overwrite a newer pushed state with a stale snapshot", async () => {
		let push: ((next: SwarmSessionDocument) => void) | undefined;
		const stale = document({ status: "paused", pauseReason: "app-restart", pausedAt: 3, updatedAt: 5 });
		const load = vi.fn(async () => [stale]);
		const subscribe = vi.fn(async (_id: string, handler: (next: SwarmSessionDocument) => void) => {
			push = handler;
			return vi.fn();
		});
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: { agentSwarm: { subscribe } },
		});
		const view = renderHook(({ key }) => useLiveSwarmSessions(load, key), {
			initialProps: { key: "first" },
		});
		await waitFor(() => expect(view.result.current.sessions).toHaveLength(1));
		act(() => push?.({ ...stale, status: "completed", updatedAt: 6, pauseReason: undefined, pausedAt: undefined }));
		expect(view.result.current.sessions[0]?.status).toBe("completed");
		view.rerender({ key: "second" });
		await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
		expect(view.result.current.sessions[0]?.status).toBe("completed");
	});

	it("shares unchanged workers and posts when a push changes one worker", async () => {
		const { view, push } = mount();
		await waitFor(() => expect(view.result.current.sessions).toHaveLength(1));
		const first = view.result.current.sessions[0]!;
		const next: SwarmSessionDocument = {
			...structuredClone(first),
			updatedAt: 2,
			workers: first.workers.map((worker, index) => (index === 1 ? { ...worker, state: "completed" } : worker)),
		};
		const captured = push();
		act(() => captured?.(next));
		const shared = view.result.current.sessions[0]!;
		expect(shared).not.toBe(first);
		expect(shared.workers[0]).toBe(first.workers[0]);
		expect(shared.workers[1]).not.toBe(first.workers[1]);
		expect(shared.workers[1]?.state).toBe("completed");
		expect(shared.board[0]).toBe(first.board[0]);
	});
});
