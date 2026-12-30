import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
	const handlers = new Map<string, (...args: unknown[]) => unknown>();
	const service = {
		create: vi.fn(),
		list: vi.fn(() => []),
		findByCoordinator: vi.fn(() => undefined),
		readSession: vi.fn(),
		send: vi.fn(),
		pause: vi.fn(),
		resume: vi.fn(),
		land: vi.fn(),
		undoLand: vi.fn(),
		restoreDiscard: vi.fn(),
		removeWorker: vi.fn(),
		messageWorker: vi.fn(),
		postBoard: vi.fn(),
		endSwarm: vi.fn(),
		resumeAfterRestart: vi.fn(),
		listEarlierSwarms: vi.fn(() => []),
		isSwarmAvailable: vi.fn(() => true),
		resolveWorkerRecordPath: vi.fn(() => null),
		deleteSession: vi.fn(),
		abort: vi.fn(),
		subscribe: vi.fn(() => () => undefined),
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
