import {
	type SwarmBoardPost,
	type SwarmLandingRecord,
	type SwarmSessionDocument,
	type SwarmTask,
	type SwarmWorker,
	workersAwaitingLanding,
} from "@astravia/agent-swarm";
import type { HistoryEntry } from "@astravia/runtime-core";
import type { RemoteSwarmHost } from "./remote-swarm-requests.js";

export function swarmWorker(handle: string, overrides: Partial<SwarmWorker> = {}): SwarmWorker {
	return {
		id: `worker-${handle}`,
		handle,
		sessionId: `session-${handle}`,
		kind: "general",
		state: "idle",
		...overrides,
	};
}

export function swarmTask(id: string, overrides: Partial<SwarmTask> = {}): SwarmTask {
	return {
		id,
		objective: `Objective ${id}`,
		state: "queued",
		createdAt: 1_000,
		updatedAt: 1_000,
		...overrides,
	};
}

export function swarmPost(overrides: Partial<SwarmBoardPost> = {}): SwarmBoardPost {
	return {
		id: `post-${overrides.seq ?? 1}`,
		seq: 1,
		authorWorkerId: "coordinator:swarm-1",
		text: "hello",
		intent: "inform",
		to: ["api"],
		deliveries: [],
		source: "model",
		timestamp: 10,
		...overrides,
	};
}

export function swarmLanding(overrides: Partial<SwarmLandingRecord> = {}): SwarmLandingRecord {
	return {
		id: "l1",
		workerId: "worker-api",
		files: ["a.ts"],
		kind: "landed",
		status: "landed",
		at: 100,
		...overrides,
	};
}

export function swarmDocument(
	workers: readonly SwarmWorker[] = [swarmWorker("api")],
	overrides: Partial<SwarmSessionDocument> = {},
): SwarmSessionDocument {
	return {
		schemaVersion: 1,
		id: "swarm-1",
		name: "Swarm 1",
		goal: "Ship it",
		cwd: "/repo",
		workspaceMode: "copy",
		status: "running",
		coordinator: { id: "coordinator:swarm-1", sessionId: "rt-work" },
		workers,
		tasks: [],
		board: [],
		landings: [],
		createdAt: 1_000,
		updatedAt: 2_000,
		...overrides,
	};
}

export interface FakeSwarmHost {
	readonly host: RemoteSwarmHost;
	readonly calls: Array<{ method: string; args: unknown[] }>;
	readonly historyFiles: Map<string, HistoryEntry[]>;
	current(): SwarmSessionDocument | undefined;
	setCurrent(session: SwarmSessionDocument | undefined): void;
	publish(session: SwarmSessionDocument): void;
	subscriberCount(swarmId: string): number;
}

/** A small in-memory `SwarmSessionService` stand-in for remote swarm tests. */
export function createSwarmHost(
	initial: { readonly current?: SwarmSessionDocument; readonly earlier?: readonly SwarmSessionDocument[] } = {},
	overrides: Partial<RemoteSwarmHost> = {},
): FakeSwarmHost {
	let current = initial.current;
	const earlier = [...(initial.earlier ?? [])];
	const listeners = new Map<string, Set<(session: SwarmSessionDocument) => void>>();
	const calls: Array<{ method: string; args: unknown[] }> = [];
	const historyFiles = new Map<string, HistoryEntry[]>();
	const record = (method: string, ...args: unknown[]) => calls.push({ method, args });

	const defaults: RemoteSwarmHost = {
		findByCoordinator: () => current,
		listEarlierSwarms: (_coordinatorSessionId, excludeSwarmId) =>
			[...earlier, ...(current ? [current] : [])]
				.filter((session) => session.id !== excludeSwarmId)
				.sort((left, right) => left.createdAt - right.createdAt),
		subscribe: (swarmId, listener) => {
			const set = listeners.get(swarmId) ?? new Set();
			set.add(listener);
			listeners.set(swarmId, set);
			return () => {
				set.delete(listener);
				if (set.size === 0) listeners.delete(swarmId);
			};
		},
		pauseIfRunningForCoordinator: async () => {
			record("pauseIfRunningForCoordinator");
			if (current?.status === "running") {
				current = { ...current, status: "paused", pauseReason: "user-stop" };
			}
		},
		resumeAfterRestart: async (_swarmId, decision) => {
			record("resumeAfterRestart", decision);
			if (current) {
				const { pauseReason: _pauseReason, pausedAt: _pausedAt, ...rest } = current;
				current = { ...rest, status: "running" };
			}
			return current as SwarmSessionDocument;
		},
		resume: async () => {
			record("resume");
			if (current) {
				const { pauseReason: _pauseReason, pausedAt: _pausedAt, ...rest } = current;
				current = { ...rest, status: "running" };
			}
			return current as SwarmSessionDocument;
		},
		endSwarm: async (_swarmId, _summary, choice) => {
			record("endSwarm", choice ?? null);
			if (!current) throw new Error("Swarm session not found");
			if (choice) {
				current = { ...current, status: choice.kind === "discard-all" ? "cancelled" : "completed" };
			} else if (workersAwaitingLanding(current).length > 0) {
				current = { ...current, status: "ending" };
			} else {
				current = { ...current, status: "completed" };
			}
			return current;
		},
		undoLand: async (_swarmId, landingId) => {
			record("undoLand", landingId);
			return current as SwarmSessionDocument;
		},
		restoreDiscard: async (_swarmId, landingId) => {
			record("restoreDiscard", landingId);
			return current as SwarmSessionDocument;
		},
		...overrides,
	};

	const host: RemoteSwarmHost = {
		...defaults,
		resumeAfterRestart: (swarmId, decision) => defaults.resumeAfterRestart(swarmId, decision),
		resume: (swarmId) => defaults.resume(swarmId),
		endSwarm: (swarmId, summary, choice) => defaults.endSwarm(swarmId, summary, choice),
		undoLand: (swarmId, landingId) => defaults.undoLand(swarmId, landingId),
		restoreDiscard: (swarmId, landingId) => defaults.restoreDiscard(swarmId, landingId),
	};

	return {
		host: {
			...host,
			...(overrides.resolveWorkerRecordPath ? { resolveWorkerRecordPath: overrides.resolveWorkerRecordPath } : {}),
		},
		calls,
		historyFiles,
		current: () => current,
		setCurrent: (session) => {
			current = session;
		},
		publish: (session) => {
			current = session;
			for (const listener of listeners.get(session.id) ?? []) listener(session);
		},
		subscriberCount: (swarmId) => listeners.get(swarmId)?.size ?? 0,
	};
}
