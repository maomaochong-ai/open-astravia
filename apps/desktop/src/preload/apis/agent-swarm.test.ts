import type { IpcRenderer } from "electron";
import { describe, expect, it, vi } from "vitest";
import { createAgentSwarmApi } from "./agent-swarm.js";

const SESSION_UPDATED_EVENT = "astravia:agent-swarm:session-updated";

function createFakeIpc() {
	let nextSubscription = 0;
	const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
	const on = vi.fn((channel: string, listener: (...args: unknown[]) => void) => {
		const set = listeners.get(channel) ?? new Set();
		set.add(listener);
		listeners.set(channel, set);
	});
	const removeListener = vi.fn((channel: string, listener: (...args: unknown[]) => void) => {
		listeners.get(channel)?.delete(listener);
	});
	const invoke = vi.fn(async (channel: string) => {
		if (channel === "astravia:agent-swarm:subscribe" || channel === "astravia:agent-swarm:subscribe-coordinator") {
			return `sub-${++nextSubscription}`;
		}
		return undefined;
	});
	const emit = (channel: string, ...args: unknown[]): void => {
		for (const listener of [...(listeners.get(channel) ?? [])]) listener({}, ...args);
	};
	const listenerCount = (channel: string): number => listeners.get(channel)?.size ?? 0;
	const ipc = { on, removeListener, invoke } as unknown as IpcRenderer;
	return { ipc, on, removeListener, invoke, emit, listenerCount };
}

describe("createAgentSwarmApi", () => {
	it("dispatches all session subscriptions through one ipc listener and cleans up on dispose", async () => {
		const fake = createFakeIpc();
		const api = createAgentSwarmApi(fake.ipc).agentSwarm;
		const first = vi.fn();
		const second = vi.fn();

		const disposeFirst = await api.subscribe("swarm-1", first);
		const disposeSecond = await api.subscribe("swarm-2", second);

		expect(fake.listenerCount(SESSION_UPDATED_EVENT)).toBe(1);
		expect(fake.on).toHaveBeenCalledTimes(1);

		const session = { id: "swarm-1" };
		fake.emit(SESSION_UPDATED_EVENT, "sub-1", session);
		fake.emit(SESSION_UPDATED_EVENT, "sub-2", { id: "swarm-2" });
		fake.emit(SESSION_UPDATED_EVENT, "sub-1", null);
		expect(first).toHaveBeenCalledOnce();
		expect(first).toHaveBeenCalledWith(session);
		expect(second).toHaveBeenCalledWith({ id: "swarm-2" });

		disposeFirst();
		expect(fake.invoke).toHaveBeenCalledWith("astravia:agent-swarm:unsubscribe", "sub-1");
		expect(fake.listenerCount(SESSION_UPDATED_EVENT)).toBe(1);
		fake.emit(SESSION_UPDATED_EVENT, "sub-1", session);
		expect(first).toHaveBeenCalledOnce();

		disposeSecond();
		disposeSecond();
		expect(fake.removeListener).toHaveBeenCalledWith(SESSION_UPDATED_EVENT, expect.any(Function));
		expect(fake.listenerCount(SESSION_UPDATED_EVENT)).toBe(0);
		expect(fake.invoke.mock.calls.filter(([channel]) => channel === "astravia:agent-swarm:unsubscribe")).toHaveLength(
			2,
		);
	});

	it("subscribes by coordinator through the same dispatcher and releases both handlers on dispose", async () => {
		const fake = createFakeIpc();
		const api = createAgentSwarmApi(fake.ipc).agentSwarm;
		const swarm = vi.fn();
		const coordinator = vi.fn();

		const disposeSwarm = await api.subscribe("swarm-1", swarm);
		const disposeCoordinator = await api.subscribeCoordinator("coordinator-1", coordinator);

		expect(fake.invoke).toHaveBeenCalledWith("astravia:agent-swarm:subscribe", "swarm-1");
		expect(fake.invoke).toHaveBeenCalledWith("astravia:agent-swarm:subscribe-coordinator", "coordinator-1");
		expect(fake.listenerCount(SESSION_UPDATED_EVENT)).toBe(1);
		expect(fake.on).toHaveBeenCalledTimes(1);

		const session = { id: "swarm-new" };
		fake.emit(SESSION_UPDATED_EVENT, "sub-2", session);
		expect(coordinator).toHaveBeenCalledWith(session);
		expect(swarm).not.toHaveBeenCalled();

		disposeCoordinator();
		expect(fake.invoke).toHaveBeenCalledWith("astravia:agent-swarm:unsubscribe", "sub-2");
		fake.emit(SESSION_UPDATED_EVENT, "sub-2", session);
		expect(coordinator).toHaveBeenCalledOnce();
		expect(fake.listenerCount(SESSION_UPDATED_EVENT)).toBe(1);

		disposeSwarm();
		expect(fake.listenerCount(SESSION_UPDATED_EVENT)).toBe(0);
	});

	it("shares the dispatcher when the api is created more than once for the same ipc", async () => {
		const fake = createFakeIpc();
		const first = createAgentSwarmApi(fake.ipc).agentSwarm;
		const second = createAgentSwarmApi(fake.ipc).agentSwarm;
		const received = vi.fn();

		const disposeFirst = await first.subscribe("swarm-1", received);
		const disposeSecond = await second.subscribe("swarm-2", vi.fn());
		expect(fake.listenerCount(SESSION_UPDATED_EVENT)).toBe(1);

		fake.emit(SESSION_UPDATED_EVENT, "sub-1", { id: "swarm-1" });
		expect(received).toHaveBeenCalledWith({ id: "swarm-1" });

		disposeFirst();
		disposeSecond();
		expect(fake.listenerCount(SESSION_UPDATED_EVENT)).toBe(0);
	});
});
