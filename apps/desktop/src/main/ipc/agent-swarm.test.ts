import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
	const handlers = new Map<string, (...args: unknown[]) => unknown>();
	const session = { id: "swarm-1", workers: [] };
	const service = {
		create: vi.fn(),
		list: vi.fn(() => []),
		findByCoordinator: vi.fn(() => undefined),
		readSession: vi.fn(() => Promise.resolve(session)),
		send: vi.fn(),
		pause: vi.fn(() => Promise.resolve(session)),
		resume: vi.fn(() => Promise.resolve(session)),
		land: vi.fn(() => Promise.resolve(session)),
		undoLand: vi.fn(() => Promise.resolve(session)),
		restoreDiscard: vi.fn(() => Promise.resolve(session)),
		removeWorker: vi.fn(() => Promise.resolve(session)),
		messageWorker: vi.fn(),
		postBoard: vi.fn(() => Promise.resolve(session)),
		endSwarm: vi.fn(() => Promise.resolve(session)),
		resumeAfterRestart: vi.fn(() => Promise.resolve(session)),
		listEarlierSwarms: vi.fn(() => []),
		isSwarmAvailable: vi.fn(() => true),
		resolveWorkerRecordPath: vi.fn(() => null),
		deleteSession: vi.fn(),
		abort: vi.fn(),
		subscribe: vi.fn(() => () => undefined),
		subscribeCoordinator: vi.fn((_coordinatorId: string, _listener: (session: unknown) => void) => () => undefined),
	};
	return { handlers, service };
});

vi.mock("electron", () => ({
	ipcMain: {
		handle: (channel: string, handler: (...args: unknown[]) => unknown) => mocks.handlers.set(channel, handler),
		removeHandler: (channel: string) => mocks.handlers.delete(channel),
	},
}));
vi.mock("../agent-swarm/swarm-session-service-instance.js", () => ({ swarmSessionService: mocks.service }));
vi.mock("../conversations/swarm-sidebar-conversation-projection.js", () => ({
	listSwarmSidebarConversations: vi.fn(async () => []),
}));
vi.mock("../logger.js", () => ({
	getAppLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

const { registerAgentSwarmIpc } = await import("./agent-swarm.js");

function handler(channel: string): (...args: unknown[]) => unknown {
	const found = mocks.handlers.get(channel);
	if (!found) throw new Error(`Missing handler: ${channel}`);
	return found;
}

beforeEach(() => {
	mocks.handlers.clear();
	registerAgentSwarmIpc();
	vi.clearAllMocks();
});

describe("agent-swarm IPC validation", () => {
	it("rejects malformed board posts and trims the recipient list", () => {
		const postBoard = handler("astravia:agent-swarm:post-board");
		expect(() => postBoard({}, "swarm-1", { intent: "other", text: "hello" })).toThrow(
			"intent must be question or inform",
		);
		expect(() => postBoard({}, "swarm-1", { intent: "inform", text: "hello", to: "api" })).toThrow(
			"to must be an array of non-empty worker names",
		);
		expect(() => postBoard({}, "swarm-1", { intent: "inform", text: "hello", to: ["api", " "] })).toThrow(
			"to must be an array of non-empty worker names",
		);
		expect(() => postBoard({}, "swarm-1", { intent: "question", text: "hello", to: [" api "] })).not.toThrow();
		expect(mocks.service.postBoard).toHaveBeenCalledWith("swarm-1", {
			intent: "question",
			text: "hello",
			to: ["api"],
		});
	});

	it("rejects non-string or empty land and remove arguments", () => {
		const land = handler("astravia:agent-swarm:land");
		expect(() => land({}, "swarm-1", 42)).toThrow("worker must be a non-empty string when provided");
		expect(() => land({}, "swarm-1", "  ")).toThrow("worker must be a non-empty string when provided");
		expect(() => land({}, "swarm-1", " api ")).not.toThrow();
		expect(mocks.service.land).toHaveBeenCalledWith("swarm-1", "api");

		const removeWorker = handler("astravia:agent-swarm:remove-worker");
		expect(() => removeWorker({}, "swarm-1", "api", "delete")).toThrow("changes must be land or discard");
		expect(mocks.service.removeWorker).not.toHaveBeenCalled();
	});

	it("rejects invalid end decisions instead of silently dropping them", () => {
		const end = handler("astravia:agent-swarm:end");
		expect(() => end({}, "swarm-1", undefined, { kind: "decisions", decisions: { api: "keep" } })).toThrow(
			"decisions must be land or discard",
		);
		expect(() => end({}, "swarm-1", undefined, { kind: "decisions", decisions: { " ": "land" } })).toThrow(
			"Invalid swarm end choice worker",
		);
		expect(() => end({}, "swarm-1", undefined, { kind: "unknown" })).toThrow("Invalid swarm end choice");
		expect(mocks.service.endSwarm).not.toHaveBeenCalled();

		expect(() => end({}, "swarm-1", " done ", { kind: "decisions", decisions: { api: "land" } })).not.toThrow();
		expect(mocks.service.endSwarm).toHaveBeenCalledWith("swarm-1", "done", {
			kind: "decisions",
			decisions: { api: "land" },
		});
	});

	it("strips work-tree snapshots from session documents sent to the renderer", () => {
		const session = {
			id: "swarm-1",
			workers: [
				{
					id: "w1",
					handle: "builder",
					baseSnapshot: { files: { "a.txt": "A".repeat(1024) } },
					baseSnapshotRef: "ref-base",
				},
			],
			landings: [
				{
					id: "landing-1",
					undoSnapshot: { files: { "a.txt": "old" } },
					undoSnapshotRef: "ref-undo",
					discardSnapshot: { files: { "a.txt": "discard" } },
					discardSnapshotRef: "ref-discard",
				},
			],
		};
		mocks.service.findByCoordinator.mockReturnValue(session as never);
		const found = handler("astravia:agent-swarm:find-by-coordinator")({}, "coordinator-1") as {
			workers: Array<Record<string, unknown>>;
			landings: Array<Record<string, unknown>>;
		};
		expect(found.workers[0]).toMatchObject({ id: "w1", handle: "builder", baseSnapshotRef: "ref-base" });
		expect(found.workers[0]).not.toHaveProperty("baseSnapshot");
		expect(found.landings[0]).toMatchObject({
			id: "landing-1",
			undoSnapshotRef: "ref-undo",
			discardSnapshotRef: "ref-discard",
		});
		expect(found.landings[0]).not.toHaveProperty("undoSnapshot");
		expect(found.landings[0]).not.toHaveProperty("discardSnapshot");
		// 同一份主进程文档被反复查询/推送时复用投影，避免重复遍历与分配。
		const again = handler("astravia:agent-swarm:find-by-coordinator")({}, "coordinator-1");
		expect(again).toBe(found);
	});

	it("registers coordinator subscriptions, forwards projected updates and cleans up on unsubscribe", () => {
		const unsubscribe = vi.fn();
		mocks.service.subscribeCoordinator.mockReturnValueOnce(unsubscribe);
		const handlers = new Map<string, () => void>();
		const sender = {
			isDestroyed: () => false,
			send: vi.fn(),
			once: vi.fn((event: string, listener: () => void) => {
				handlers.set(event, listener);
			}),
			removeListener: vi.fn((event: string) => {
				handlers.delete(event);
			}),
		};
		const event = { sender };
		const subscriptionId = handler("astravia:agent-swarm:subscribe-coordinator")(event, "coordinator-1");
		expect(typeof subscriptionId).toBe("string");
		expect(mocks.service.subscribeCoordinator).toHaveBeenCalledWith("coordinator-1", expect.any(Function));

		const listener = mocks.service.subscribeCoordinator.mock.calls[0]![1];
		const session = {
			id: "swarm-1",
			coordinator: { id: "coordinator:1", sessionId: "coordinator-1" },
			workers: [{ id: "w1", handle: "builder", baseSnapshot: { files: { "a.txt": "x" } } }],
		};
		listener(session);
		expect(sender.send).toHaveBeenCalledWith("astravia:agent-swarm:session-updated", subscriptionId, {
			id: "swarm-1",
			coordinator: { id: "coordinator:1", sessionId: "coordinator-1" },
			workers: [{ id: "w1", handle: "builder" }],
		});

		handler("astravia:agent-swarm:unsubscribe")({}, subscriptionId);
		expect(unsubscribe).toHaveBeenCalledOnce();
		expect(sender.removeListener).toHaveBeenCalledWith("destroyed", expect.any(Function));
	});

	it("rejects an empty coordinator session id", () => {
		expect(() => handler("astravia:agent-swarm:subscribe-coordinator")({}, "  ")).toThrow(
			"coordinatorSessionId must be a non-empty string",
		);
	});

	it("rejects malformed create fields instead of ignoring them", async () => {
		const create = handler("astravia:agent-swarm:create");
		await expect(
			create({}, { cwd: "/work", workspaceMode: "shared", workerCount: 1, executionMode: "unsafe" }),
		).rejects.toThrow("executionMode must be sandbox or full-access");
		await expect(
			create({}, { cwd: "/work", workspaceMode: "shared", workerCount: 1, sessionId: "  " }),
		).rejects.toThrow("sessionId must be a non-empty string when provided");
		expect(mocks.service.create).not.toHaveBeenCalled();
	});
});
