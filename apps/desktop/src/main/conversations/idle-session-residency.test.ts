import { describe, expect, it } from "vitest";
import {
	collectRunningInteractiveSessionIds,
	IDLE_RESIDENT_SESSION_LIMIT,
	InteractiveSessionResidencyTracker,
	reconcileIdleInteractiveSessions,
	selectIdleSessionsToEvict,
} from "./idle-session-residency.js";

describe("selectIdleSessionsToEvict", () => {
	it("keeps every running session and the most recently used idle sessions", () => {
		expect(
			selectIdleSessionsToEvict(
				[
					{ sessionId: "run-a", lastUsedAt: 1, running: true },
					{ sessionId: "idle-old", lastUsedAt: 2, running: false },
					{ sessionId: "idle-mid", lastUsedAt: 3, running: false },
					{ sessionId: "idle-new", lastUsedAt: 4, running: false },
					{ sessionId: "run-b", lastUsedAt: 5, running: true },
					{ sessionId: "idle-oldest", lastUsedAt: 0, running: false },
				],
				3,
			),
		).toEqual(["idle-oldest"]);
	});

	it("does not evict when idle sessions fit in the warm window", () => {
		expect(
			selectIdleSessionsToEvict(
				[
					{ sessionId: "a", lastUsedAt: 1, running: false },
					{ sessionId: "b", lastUsedAt: 2, running: false },
					{ sessionId: "c", lastUsedAt: 3, running: true },
				],
				3,
			),
		).toEqual([]);
	});

	it("never evicts a running session even when it is the oldest", () => {
		expect(
			selectIdleSessionsToEvict(
				[
					{ sessionId: "ancient-running", lastUsedAt: 0, running: true },
					{ sessionId: "idle-1", lastUsedAt: 10, running: false },
					{ sessionId: "idle-2", lastUsedAt: 11, running: false },
					{ sessionId: "idle-3", lastUsedAt: 12, running: false },
					{ sessionId: "idle-4", lastUsedAt: 13, running: false },
				],
				3,
			),
		).toEqual(["idle-1"]);
	});

	it("uses a stable id order when lastUsedAt ties", () => {
		expect(
			selectIdleSessionsToEvict(
				[
					{ sessionId: "b", lastUsedAt: 1, running: false },
					{ sessionId: "a", lastUsedAt: 1, running: false },
					{ sessionId: "c", lastUsedAt: 1, running: false },
					{ sessionId: "d", lastUsedAt: 1, running: false },
				],
				2,
			),
		).toEqual(["c", "d"]);
	});
});

describe("InteractiveSessionResidencyTracker", () => {
	it("evicts idle sessions beyond the default warm window after later touches", () => {
		const tracker = new InteractiveSessionResidencyTracker();
		const ids = sessionIds(IDLE_RESIDENT_SESSION_LIMIT + 1);
		ids.forEach((sessionId, index) => {
			tracker.touch(sessionId, index + 1);
		});
		tracker.touch(ids[1], ids.length + 1);

		expect(tracker.idsToEvict(new Set())).toEqual([ids[0]]);
		expect(IDLE_RESIDENT_SESSION_LIMIT).toBe(8);
	});

	it("orders same-tick opens by call order so the newest session stays warm", () => {
		const tracker = new InteractiveSessionResidencyTracker();
		const ids = sessionIds(IDLE_RESIDENT_SESSION_LIMIT + 1);
		for (const sessionId of ids) tracker.touch(sessionId);

		expect(tracker.idsToEvict(new Set())).toEqual([ids[0]]);
	});

	it("stops tracking a forgotten session so it cannot be selected again", () => {
		const tracker = new InteractiveSessionResidencyTracker();
		tracker.touch("s1", 1);
		tracker.touch("s2", 2);
		tracker.touch("s3", 3);
		tracker.touch("s4", 4);
		tracker.forget("s1");

		expect(tracker.has("s1")).toBe(false);
		expect(tracker.idsToEvict(new Set())).toEqual([]);
		expect(tracker.trackedIds()).toEqual(["s2", "s3", "s4"]);
	});

	it("does not evict a tracked session that is currently running", () => {
		const tracker = new InteractiveSessionResidencyTracker();
		tracker.touch("old-running", 1);
		tracker.touch("a", 2);
		tracker.touch("b", 3);
		tracker.touch("c", 4);

		expect(tracker.idsToEvict(new Set(["old-running"]))).toEqual([]);
	});

	it("evicts idle sessions past maxIdleMs while sparing running and protected sessions", () => {
		let now = 1_000;
		const tracker = new InteractiveSessionResidencyTracker(() => now);
		tracker.touch("stale");
		tracker.touch("protected");
		tracker.touch("running");
		now = 20_000;
		tracker.touch("fresh");

		const evicted = tracker.idsToEvict(new Set(["running"]), 3, {
			maxIdleMs: 10_000,
			nowMs: 25_000,
			protectedIds: new Set(["protected"]),
		});
		expect(evicted).toEqual(["stale"]);
		expect(
			tracker.nextExpiryDelayMs(new Set(["running"]), 10_000, {
				nowMs: 25_000,
				protectedIds: new Set(["protected"]),
			}),
		).toBe(0);
	});

	it("drains all non-running sessions when idleLimit is 0", async () => {
		const host = createInteractiveHost(["running", "s1", "s2"]);
		for (const sessionId of host.live.keys()) host.tracker.touch(sessionId);
		host.running.add("running");

		await reconcileIdleInteractiveSessions({
			tracker: host.tracker,
			runningIds: host.runningIds(),
			idleLimit: 0,
			dispose: (sessionId) => host.dispose(sessionId),
		});

		expect([...host.live.keys()]).toEqual(["running"]);
	});
});

describe("reconcileIdleInteractiveSessions user flows", () => {
	it("after opening more idle conversations than the warm window, only the most recent stay live", async () => {
		const ids = sessionIds(IDLE_RESIDENT_SESSION_LIMIT + 1);
		const host = createInteractiveHost(ids);
		for (const sessionId of host.live.keys()) host.tracker.touch(sessionId);

		await reconcileIdleInteractiveSessions({
			tracker: host.tracker,
			runningIds: host.runningIds(),
			dispose: (sessionId) => host.dispose(sessionId),
		});

		const expected = ids.slice(1);
		expect([...host.live.keys()]).toEqual(expected);
		expect(host.tracker.trackedIds()).toEqual(expected);
	});

	it("keeps a background-running conversation even if it is the oldest", async () => {
		const ids = sessionIds(IDLE_RESIDENT_SESSION_LIMIT + 1);
		const host = createInteractiveHost(["old-running", ...ids]);
		for (const sessionId of host.live.keys()) host.tracker.touch(sessionId);
		host.running.add("old-running");

		await reconcileIdleInteractiveSessions({
			tracker: host.tracker,
			runningIds: host.runningIds(),
			dispose: (sessionId) => host.dispose(sessionId),
		});

		expect([...host.live.keys()]).toEqual(["old-running", ...ids.slice(1)]);
		expect(host.running.has("old-running")).toBe(true);
	});

	it("switching back to an older idle conversation keeps it in the warm window", async () => {
		const ids = sessionIds(IDLE_RESIDENT_SESSION_LIMIT + 1);
		const host = createInteractiveHost(ids);
		for (const sessionId of host.live.keys()) host.tracker.touch(sessionId);
		host.tracker.touch(ids[0]);

		await reconcileIdleInteractiveSessions({
			tracker: host.tracker,
			runningIds: host.runningIds(),
			dispose: (sessionId) => host.dispose(sessionId),
		});

		expect([...host.live.keys()]).toEqual([ids[0], ...ids.slice(2)]);
	});

	it("does not drop a session from tracking when dispose fails, so a later reconcile can retry", async () => {
		const ids = sessionIds(IDLE_RESIDENT_SESSION_LIMIT + 1);
		const doomed = ids[0];
		const host = createInteractiveHost(ids);
		for (const sessionId of host.live.keys()) host.tracker.touch(sessionId);
		const errors: string[] = [];

		await reconcileIdleInteractiveSessions({
			tracker: host.tracker,
			runningIds: host.runningIds(),
			dispose: async (sessionId) => {
				if (sessionId === doomed) throw new Error("lock held");
				await host.dispose(sessionId);
			},
			onDisposeError: (sessionId) => errors.push(sessionId),
		});

		expect(errors).toEqual([doomed]);
		expect(host.tracker.has(doomed)).toBe(true);
		expect(host.live.has(doomed)).toBe(true);

		await reconcileIdleInteractiveSessions({
			tracker: host.tracker,
			runningIds: host.runningIds(),
			dispose: (sessionId) => host.dispose(sessionId),
		});
		expect(host.live.has(doomed)).toBe(false);
		expect(host.tracker.has(doomed)).toBe(false);
	});
});

describe("sessions with background work", () => {
	it("survive both the idle timeout and a full reclaim, and go once their work is done", async () => {
		let now = 0;
		const live = new Set(["building", "idle"]);
		const working = new Set(["building"]);
		const tracker = new InteractiveSessionResidencyTracker(() => now);
		for (const sessionId of live) tracker.touch(sessionId);
		const reconcile = (idleLimit?: number) =>
			reconcileIdleInteractiveSessions({
				tracker,
				runningIds: new Set(),
				idleLimit,
				maxIdleMs: idleLimit === 0 ? undefined : 1_000,
				isBusy: async (sessionId) => working.has(sessionId),
				dispose: async (sessionId) => {
					live.delete(sessionId);
					tracker.forget(sessionId);
				},
			});

		now = 1_000;
		expect(await reconcile()).toEqual(["idle"]);
		// The next check waits a whole period instead of firing again right away.
		expect(tracker.nextExpiryDelayMs(new Set(), 1_000)).toBe(1_000);
		expect(await reconcile(0)).toEqual([]);
		expect([...live]).toEqual(["building"]);

		working.clear();
		now = 2_000;
		expect(await reconcile()).toEqual(["building"]);
	});
});

describe("collectRunningInteractiveSessionIds", () => {
	it("marks a tracked session running only when its live path is in the running set", () => {
		expect([
			...collectRunningInteractiveSessionIds(["live", "idle", "missing"], getSessionPath, ["/sessions/live.jsonl"]),
		]).toEqual(["live"]);
	});
});

/** 热窗口是产品参数：测试跟着它跑，而不是把具体数字再写一遍。 */
function sessionIds(count: number): string[] {
	return Array.from({ length: count }, (_, index) => `s${index + 1}`);
}

function getSessionPath(sessionId: string): string | undefined {
	if (sessionId === "missing") return undefined;
	return `/sessions/${sessionId}.jsonl`;
}

function createInteractiveHost(sessionIds: readonly string[]) {
	const live = new Map(sessionIds.map((sessionId) => [sessionId, `/sessions/${sessionId}.jsonl`]));
	const running = new Set<string>();
	const tracker = new InteractiveSessionResidencyTracker();
	return {
		live,
		running,
		tracker,
		runningIds(): Set<string> {
			return collectRunningInteractiveSessionIds(
				tracker.trackedIds(),
				(sessionId) => live.get(sessionId),
				[...running].map((sessionId) => live.get(sessionId)).filter((path): path is string => path !== undefined),
			);
		},
		async dispose(sessionId: string): Promise<void> {
			live.delete(sessionId);
			running.delete(sessionId);
			tracker.forget(sessionId);
		},
	};
}
