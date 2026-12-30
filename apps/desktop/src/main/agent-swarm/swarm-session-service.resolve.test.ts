import { SWARM_SESSION_STATE_CUSTOM_TYPE, type SwarmSessionDocument, type SwarmWorker } from "@astravia/agent-swarm";
import type { RuntimeHost } from "@astravia/runtime-core";
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
	app: { isPackaged: false, getPath: () => "/tmp", getAppPath: () => "/tmp/app" },
}));
vi.mock("../logger.js", () => ({
	getAppLogger: () => ({
		info: () => undefined,
		warn: () => undefined,
		error: () => undefined,
		debug: () => undefined,
	}),
}));
vi.mock("../runtime.js", () => ({
	getSharedRuntime: () => {
		throw new Error("runtime should not be constructed by this test");
	},
}));
vi.mock("../runtime-configuration/runtime-configuration-composition.js", () => ({
	getDesktopRuntimeConfigurationService: () => ({
		readSwarmSettings: () => {
			throw new Error("swarm settings should not be read by this test");
		},
	}),
}));

const { SwarmSessionService } = await import("./swarm-session-service.js");

function swarmDocument(
	workers: readonly SwarmWorker[],
	overrides: Partial<SwarmSessionDocument> = {},
): SwarmSessionDocument {
	return {
		schemaVersion: 1,
		id: "swarm-1",
		name: "Swarm",
		cwd: "/work",
		workspaceMode: "copy",
		status: "paused",
		coordinator: { id: "coordinator:swarm-1", sessionId: "coordinator-session" },
		workers,
		tasks: [],
		board: [],
		createdAt: 0,
		updatedAt: 0,
		...overrides,
	};
}

function harness(workers: readonly SwarmWorker[], overrides: Partial<SwarmSessionDocument> = {}) {
	const pathBySession = new Map<string, string>();
	const appended: Array<{ sessionId: string; customType: string; data: unknown }> = [];
	const session = swarmDocument(workers, overrides);
	const runtime = {
		readSessionDocument: vi.fn(() => ({
			entries: [
				{
					type: "custom",
					customType: SWARM_SESSION_STATE_CUSTOM_TYPE,
					data: { customType: SWARM_SESSION_STATE_CUSTOM_TYPE, session },
				},
			],
		})),
		appendSessionMetadataEntry: vi.fn(async (sessionId: string, customType: string, data: unknown) => {
			appended.push({ sessionId, customType, data });
		}),
		getSessionPath: vi.fn((sessionId: string) => pathBySession.get(sessionId)),
	} as unknown as RuntimeHost;
	const service = new SwarmSessionService({ runtime: () => runtime });
	const firstSession = service.findByCoordinator("coordinator-session");
	return { service, runtime, pathBySession, appended, firstSession };
}

describe("SwarmSessionService restart recovery", () => {
	it("pauses a swarm reloaded from disk as running so the user can resume or end it", async () => {
		const h = harness([{ id: "worker-1", handle: "api", sessionId: "w1", state: "running" }], {
			status: "running",
		});
		expect(h.firstSession?.status).toBe("paused");
		expect(h.firstSession?.pauseReason).toBe("app-restart");
		expect(h.firstSession?.workers[0]?.state).toBe("paused");
		expect(h.firstSession?.workers[0]?.unfinishedTurn).toBe(true);
		expect(h.service.listSessions()[0]?.status).toBe("paused");
		await vi.waitFor(() => expect(h.appended).toHaveLength(1));
		const record = h.appended[0]?.data as { session: SwarmSessionDocument };
		expect(record.session.status).toBe("paused");
		expect(record.session.pauseReason).toBe("app-restart");
	});

	it("continues or ends from the restart decision", async () => {
		const cont = harness(
			[
				{ id: "worker-1", handle: "api", sessionId: "w1", state: "running" },
				{ id: "worker-2", handle: "docs", sessionId: "w2", state: "completed" },
			],
			{ status: "running" },
		);
		const resumed = await cont.service.resumeAfterRestart("swarm-1", "continue");
		expect(resumed.status).toBe("running");
		expect(resumed.pauseReason).toBeUndefined();
		expect(resumed.workers.map((worker) => worker.state)).toEqual(["idle", "completed"]);
		// 被中断的回合只标记待恢复，真正的 running 由调度器在收到第一轮输出后才置位。
		expect(resumed.workers[0]?.unfinishedTurn).toBe(true);

		const ended = harness([{ id: "worker-1", handle: "api", sessionId: "w1", state: "running" }], {
			status: "running",
		});
		const completed = await ended.service.resumeAfterRestart("swarm-1", "end");
		expect(completed.status).toBe("completed");
		expect(completed.workers.every((worker) => worker.state === "retired")).toBe(true);
	});

	it("lists earlier swarms from the coordinator session records without treating them as live", async () => {
		const h = harness([{ id: "worker-1", handle: "api", sessionId: "w1", state: "completed" }], {
			status: "completed",
			createdAt: 20,
			updatedAt: 30,
		});
		const earlier = swarmDocument([{ id: "worker-1", handle: "old", sessionId: "old-session", state: "completed" }], {
			id: "swarm-0",
			status: "completed",
			createdAt: 1,
			updatedAt: 5,
		});
		(h.runtime.readSessionDocument as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
			entries: [
				{
					type: "custom",
					customType: SWARM_SESSION_STATE_CUSTOM_TYPE,
					data: { customType: SWARM_SESSION_STATE_CUSTOM_TYPE, session: earlier },
				},
				{
					type: "custom",
					customType: SWARM_SESSION_STATE_CUSTOM_TYPE,
					data: { customType: SWARM_SESSION_STATE_CUSTOM_TYPE, session: h.firstSession },
				},
			],
		});
		const listed = h.service.listEarlierSwarms("coordinator-session", "swarm-1");
		expect(listed.map((session) => session.id)).toEqual(["swarm-0"]);
		expect(listed[0]?.workers[0]?.handle).toBe("old");
		// 回看旧蜂巢不应把它并入当前蜂巢列表，否则侧栏和查询会把旧蜂巢当成本轮。
		expect(h.service.listSessions().map((session) => session.id)).toEqual(["swarm-1"]);
		h.pathBySession.set("old-session", "/sessions/old.jsonl");
		await expect(h.service.resolveWorkerRecordPath("swarm-0", "old")).resolves.toBe("/sessions/old.jsonl");
	});
});

describe("SwarmSessionService.resolveWorkerRecordPath", () => {
	it("returns the persisted session path without touching the runtime", async () => {
		const h = harness([
			{
				id: "worker-1",
				handle: "api",
				sessionId: "worker-session-1",
				sessionPath: "/sessions/worker-1.jsonl",
				state: "completed",
			},
		]);
		await expect(h.service.resolveWorkerRecordPath("swarm-1", "worker-1")).resolves.toBe("/sessions/worker-1.jsonl");
		await expect(h.service.resolveWorkerRecordPath("swarm-1", "api")).resolves.toBe("/sessions/worker-1.jsonl");
		expect(h.runtime.getSessionPath).not.toHaveBeenCalled();
		expect(h.appended).toEqual([]);
	});

	it("falls back to the runtime session path without writing the session document", async () => {
		const h = harness([
			{ id: "worker-1", handle: "api", sessionId: "worker-session-1", state: "completed" },
			{ id: "worker-2", handle: "docs", sessionId: "", state: "idle" },
		]);
		h.pathBySession.set("worker-session-1", "/sessions/worker-1.jsonl");

		await expect(h.service.resolveWorkerRecordPath("swarm-1", "api")).resolves.toBe("/sessions/worker-1.jsonl");
		expect(h.appended).toEqual([]);

		await expect(h.service.resolveWorkerRecordPath("swarm-1", "worker-2")).resolves.toBeNull();
		await expect(h.service.resolveWorkerRecordPath("swarm-1", "ghost")).resolves.toBeNull();
		await expect(h.service.resolveWorkerRecordPath("swarm-missing", "api")).resolves.toBeNull();
	});
});
