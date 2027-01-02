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

	it("shows a lazily created swarm from the coordinator push without waiting for the poll", async () => {
		const handlers = new Map<string, (next: SwarmSessionDocument) => void>();
		const unsubscribe = vi.fn();
		const subscribeCoordinator = vi.fn(async (id: string, handler: (next: SwarmSessionDocument) => void) => {
			handlers.set(id, handler);
			return unsubscribe;
		});
		const subscribe = vi.fn(async () => vi.fn());
		const load = vi.fn(async () => [] as SwarmSessionDocument[]);
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: { agentSwarm: { subscribe, subscribeCoordinator } },
		});
		const view = renderHook(({ coordinatorIds }) => useLiveSwarmSessions(load, "key", coordinatorIds), {
			initialProps: { coordinatorIds: ["coordinator-new"] },
		});
		await waitFor(() => expect(subscribeCoordinator).toHaveBeenCalledWith("coordinator-new", expect.any(Function)));
		expect(view.result.current.sessions).toHaveLength(0);

		const created = document({ id: "swarm-new", updatedAt: 2 });
		act(() => handlers.get("coordinator-new")?.(created));
		expect(view.result.current.sessions.map((session) => session.id)).toEqual(["swarm-new"]);

		act(() => handlers.get("coordinator-new")?.(document({ id: "swarm-new", status: "paused", updatedAt: 3 })));
		expect(view.result.current.sessions[0]?.status).toBe("paused");

		view.unmount();
		expect(unsubscribe).toHaveBeenCalled();
	});

	it("does not let an in-flight empty poll wipe out a swarm pushed during that load", async () => {
		let resolveLoad: ((sessions: readonly SwarmSessionDocument[]) => void) | undefined;
		const handlers = new Map<string, (next: SwarmSessionDocument) => void>();
		const subscribeCoordinator = vi.fn(async (id: string, handler: (next: SwarmSessionDocument) => void) => {
			handlers.set(id, handler);
			return vi.fn();
		});
		const load = vi.fn(
			() =>
				new Promise<readonly SwarmSessionDocument[]>((resolve) => {
					resolveLoad = resolve;
				}),
		);
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: { agentSwarm: { subscribe: vi.fn(async () => vi.fn()), subscribeCoordinator } },
		});
		const view = renderHook(() => useLiveSwarmSessions(load, "key", ["coordinator-new"]));
		await waitFor(() => expect(subscribeCoordinator).toHaveBeenCalled());

		act(() => handlers.get("coordinator-new")?.(document({ id: "swarm-new", updatedAt: 2 })));
		expect(view.result.current.sessions).toHaveLength(1);

		await act(async () => {
			resolveLoad?.([]);
		});
		expect(view.result.current.sessions.map((session) => session.id)).toEqual(["swarm-new"]);
	});

	it("subscribes every coordinator id and moves subscriptions when the ids change", async () => {
		const handlers = new Map<string, (next: SwarmSessionDocument) => void>();
		const unsubscribes = new Map<string, ReturnType<typeof vi.fn>>();
		const subscribeCoordinator = vi.fn(async (id: string, handler: (next: SwarmSessionDocument) => void) => {
			handlers.set(id, handler);
			const unsubscribe = vi.fn();
			unsubscribes.set(id, unsubscribe);
			return unsubscribe;
		});
		const load = vi.fn(async () => [] as SwarmSessionDocument[]);
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: { agentSwarm: { subscribe: vi.fn(async () => vi.fn()), subscribeCoordinator } },
		});
		const view = renderHook(({ ids }) => useLiveSwarmSessions(load, "key", ids), {
			initialProps: { ids: ["coordinator-a", "coordinator-b"] },
		});
		await waitFor(() => {
			expect(subscribeCoordinator).toHaveBeenCalledWith("coordinator-a", expect.any(Function));
			expect(subscribeCoordinator).toHaveBeenCalledWith("coordinator-b", expect.any(Function));
		});

		act(() => handlers.get("coordinator-a")?.(document({ id: "swarm-a", updatedAt: 2 })));
		act(() => handlers.get("coordinator-b")?.(document({ id: "swarm-b", updatedAt: 3 })));
		expect(view.result.current.sessions.map((session) => session.id)).toEqual(["swarm-b", "swarm-a"]);

		view.rerender({ ids: ["coordinator-b", "coordinator-c"] });
		await waitFor(() => expect(subscribeCoordinator).toHaveBeenCalledWith("coordinator-c", expect.any(Function)));
		expect(unsubscribes.get("coordinator-a")).toHaveBeenCalled();

		view.unmount();
		expect(unsubscribes.get("coordinator-b")).toHaveBeenCalled();
		expect(unsubscribes.get("coordinator-c")).toHaveBeenCalled();
	});

	it("drops an in-flight load after unmount instead of resubscribing", async () => {
		let resolveLoad: ((sessions: readonly SwarmSessionDocument[]) => void) | undefined;
		const subscribe = vi.fn(async () => vi.fn());
		const subscribeCoordinator = vi.fn(async () => vi.fn());
		const load = vi.fn(
			() =>
				new Promise<readonly SwarmSessionDocument[]>((resolve) => {
					resolveLoad = resolve;
				}),
		);
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: { agentSwarm: { subscribe, subscribeCoordinator } },
		});
		const view = renderHook(() => useLiveSwarmSessions(load, "key", ["coordinator-a"]));
		await waitFor(() => expect(subscribeCoordinator).toHaveBeenCalled());
		view.unmount();
		await act(async () => {
			resolveLoad?.([document()]);
		});
		expect(subscribe).not.toHaveBeenCalled();
	});

	it("does not let an in-flight load with the same timestamp overwrite a newer coordinator push", async () => {
		let resolveLoad: ((sessions: readonly SwarmSessionDocument[]) => void) | undefined;
		const handlers = new Map<string, (next: SwarmSessionDocument) => void>();
		const subscribeCoordinator = vi.fn(async (id: string, handler: (next: SwarmSessionDocument) => void) => {
			handlers.set(id, handler);
			return vi.fn();
		});
		const load = vi.fn(
			() =>
				new Promise<readonly SwarmSessionDocument[]>((resolve) => {
					resolveLoad = resolve;
				}),
		);
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: { agentSwarm: { subscribe: vi.fn(async () => vi.fn()), subscribeCoordinator } },
		});
		const view = renderHook(() => useLiveSwarmSessions(load, "key", ["coordinator-a"]));
		await waitFor(() => expect(subscribeCoordinator).toHaveBeenCalled());
		act(() =>
			handlers.get("coordinator-a")?.(document({ id: "swarm-a", status: "completed", updatedAt: 5 })),
		);
		await act(async () => {
			resolveLoad?.([document({ id: "swarm-a", status: "running", updatedAt: 5 })]);
		});
		expect(view.result.current.sessions[0]?.status).toBe("completed");
	});

	it("does not let a coordinator push pull a completed swarm back to an older state", async () => {
		const handlers = new Map<string, (next: SwarmSessionDocument) => void>();
		const subscribeCoordinator = vi.fn(async (id: string, handler: (next: SwarmSessionDocument) => void) => {
			handlers.set(id, handler);
			return vi.fn();
		});
		const load = vi.fn(async () => [] as SwarmSessionDocument[]);
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: { agentSwarm: { subscribe: vi.fn(async () => vi.fn()), subscribeCoordinator } },
		});
		const view = renderHook(() => useLiveSwarmSessions(load, "key", ["coordinator-a"]));
		await waitFor(() => expect(subscribeCoordinator).toHaveBeenCalled());

		act(() => handlers.get("coordinator-a")?.(document({ id: "swarm-a", status: "completed", updatedAt: 5 })));
		act(() =>
			handlers.get("coordinator-a")?.(
				document({ id: "swarm-a", status: "paused", pauseReason: "app-restart", updatedAt: 5 }),
			),
		);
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

	it("shares one load, poll and IPC subscription between hooks watching the same coordinator", async () => {
		let push: ((next: SwarmSessionDocument) => void) | undefined;
		const unsubscribeCoordinator = vi.fn();
		const unsubscribeSession = vi.fn();
		const subscribe = vi.fn(async (_id: string, handler: (next: SwarmSessionDocument) => void) => {
			push = handler;
			return unsubscribeSession;
		});
		const subscribeCoordinator = vi.fn(
			async (_id: string, handler: (next: SwarmSessionDocument) => void) => {
				push = handler;
				return unsubscribeCoordinator;
			},
		);
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: { agentSwarm: { subscribe, subscribeCoordinator } },
		});
		const load = vi.fn(async () => [document()]);
		const first = renderHook(() => useLiveSwarmSessions(load, "runtime-1", ["runtime-1"]));
		const second = renderHook(() => useLiveSwarmSessions(load, "runtime-1", ["runtime-1"]));
		await waitFor(() => expect(first.result.current.sessions).toHaveLength(1));
		await waitFor(() => expect(subscribe).toHaveBeenCalledTimes(1));
		expect(second.result.current.sessions).toHaveLength(1);
		expect(second.result.current.sessions[0]).toBe(first.result.current.sessions[0]);
		expect(load).toHaveBeenCalledTimes(1);
		expect(subscribeCoordinator).toHaveBeenCalledTimes(1);

		act(() => push?.(document({ updatedAt: 2, status: "paused", pauseReason: "user-stop" })));
		expect(first.result.current.sessions[0]?.status).toBe("paused");
		expect(second.result.current.sessions[0]?.status).toBe("paused");

		first.unmount();
		expect(unsubscribeSession).not.toHaveBeenCalled();
		expect(unsubscribeCoordinator).not.toHaveBeenCalled();
		second.unmount();
		await waitFor(() => expect(unsubscribeSession).toHaveBeenCalledTimes(1));
		await waitFor(() => expect(unsubscribeCoordinator).toHaveBeenCalledTimes(1));
	});

	it("immediately isolates state when the coordinator session changes", async () => {
		let resolveSecond: ((sessions: readonly SwarmSessionDocument[]) => void) | undefined;
		const firstDoc = document({
			id: "swarm-a",
			coordinator: { id: "coordinator:a", sessionId: "a" },
		});
		const loadA = vi.fn(async () => [firstDoc]);
		const loadB = vi.fn(
			() =>
				new Promise<readonly SwarmSessionDocument[]>((resolve) => {
					resolveSecond = resolve;
				}),
		);
		const subscribe = vi.fn(async () => vi.fn());
		const subscribeCoordinator = vi.fn(async () => vi.fn());
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: { agentSwarm: { subscribe, subscribeCoordinator } },
		});
		const view = renderHook(
			({ id }: { id: string }) => useLiveSwarmSessions(id === "a" ? loadA : loadB, id, [id]),
			{ initialProps: { id: "a" } },
		);
		await waitFor(() => expect(view.result.current.sessions.map((session) => session.id)).toEqual(["swarm-a"]));

		view.rerender({ id: "b" });
		expect(view.result.current.sessions).toEqual([]);

		await act(async () => resolveSecond?.([document({ id: "swarm-b", updatedAt: 3 })]));
		expect(view.result.current.sessions.map((session) => session.id)).toEqual(["swarm-b"]);
	});
});
