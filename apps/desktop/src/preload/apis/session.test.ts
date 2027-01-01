import type { IpcRenderer } from "electron";
import { describe, expect, it, vi } from "vitest";
import { createSessionApi } from "./session.js";

describe("createSessionApi trace propagation", () => {
	it("forwards the same correlation envelope for create and prompt", async () => {
		const invoke = vi.fn(async () => undefined);
		const ipc = { invoke } as unknown as IpcRenderer;
		const session = createSessionApi(ipc).session;
		const traceContext = { interactionId: "00000000-0000-4000-8000-000000000001" };

		await session.create({ cwd: "C:/workspace" }, "conversation", traceContext);
		await session.prompt("session-1", { text: "hello" }, traceContext);

		expect(invoke).toHaveBeenNthCalledWith(
			1,
			"astravia:session:create",
			{ cwd: "C:/workspace" },
			"conversation",
			traceContext,
		);
		expect(invoke).toHaveBeenNthCalledWith(
			2,
			"astravia:session:prompt",
			"session-1",
			{ text: "hello" },
			traceContext,
		);
	});

	it("exposes MCP Task snapshot, cancellation and cleanup channels", async () => {
		const invoke = vi.fn(async () => undefined);
		const ipc = { invoke } as unknown as IpcRenderer;
		const session = createSessionApi(ipc).session;

		await session.listMcpTasks("session-1");
		await session.cancelMcpTask("task-record-1");
		await session.clearFinishedMcpTasks("session-1");

		expect(invoke).toHaveBeenNthCalledWith(1, "astravia:session:mcp-tasks-list", "session-1");
		expect(invoke).toHaveBeenNthCalledWith(2, "astravia:session:mcp-tasks-cancel", "task-record-1");
		expect(invoke).toHaveBeenNthCalledWith(3, "astravia:session:mcp-tasks-clear-finished", "session-1");
	});

	it("exposes queued context compaction without using the interrupting prompt path", async () => {
		const invoke = vi.fn(async () => ({ status: "queued", id: "compact-1", pendingCount: 1 }));
		const ipc = { invoke } as unknown as IpcRenderer;
		const session = createSessionApi(ipc).session;

		await session.queueContextCompaction("session-1");

		expect(invoke).toHaveBeenCalledWith("astravia:session:queue-context-compaction", "session-1");
	});

	it("exposes goal lifecycle channels", async () => {
		const invoke = vi.fn(async () => undefined);
		const ipc = { invoke } as unknown as IpcRenderer;
		const session = createSessionApi(ipc).session;

		await session.getGoalState("session-1");
		await session.startGoal("session-1", "Ship");
		await session.pauseGoal("session-1", "goal-1");
		await session.resumeGoal("session-1", "goal-1");
		await session.clearGoal("session-1", "goal-1");

		expect(invoke.mock.calls).toEqual([
			["astravia:session:goal-get-state", "session-1"],
			["astravia:session:goal-start", "session-1", "Ship"],
			["astravia:session:goal-pause", "session-1", "goal-1"],
			["astravia:session:goal-resume", "session-1", "goal-1"],
			["astravia:session:goal-clear", "session-1", "goal-1"],
		]);
	});

	it("exposes the MCP Apps surface proxy channels", async () => {
		const invoke = vi.fn(async () => undefined);
		const ipc = { invoke } as unknown as IpcRenderer;
		const session = createSessionApi(ipc).session;

		await session.getMcpAppSurface("surface-1");
		await session.callMcpAppTool({ surfaceId: "surface-1", name: "refresh", arguments: { page: 1 } });
		await session.readMcpAppResource({ surfaceId: "surface-1", uri: "ui://data" });
		await session.releaseMcpAppSurface("surface-1");

		expect(invoke).toHaveBeenNthCalledWith(1, "astravia:session:mcp-app-surface-get", "surface-1");
		expect(invoke).toHaveBeenNthCalledWith(2, "astravia:session:mcp-app-call-tool", {
			surfaceId: "surface-1",
			name: "refresh",
			arguments: { page: 1 },
		});
		expect(invoke).toHaveBeenNthCalledWith(3, "astravia:session:mcp-app-read-resource", {
			surfaceId: "surface-1",
			uri: "ui://data",
		});
		expect(invoke).toHaveBeenNthCalledWith(4, "astravia:session:mcp-app-release", "surface-1");
	});

	it("forwards session search requests through the dedicated channel", async () => {
		const invoke = vi.fn(async () => "search-1");
		const ipc = { invoke, on: vi.fn(), removeListener: vi.fn() } as unknown as IpcRenderer;
		const session = createSessionApi(ipc).session;

		await session.searchSessions({ query: "release plan", limit: 20 }, vi.fn());

		expect(invoke).toHaveBeenCalledWith("astravia:session:search-sessions", expect.any(String), {
			query: "release plan",
			limit: 20,
		});
	});

	it("exposes recall of a queued message as its own channel", async () => {
		const invoke = vi.fn(async () => ({ id: "m1", text: "hello" }));
		const ipc = { invoke } as unknown as IpcRenderer;
		const session = createSessionApi(ipc).session;

		await session.recallQueuedMessage("session-1", "m1");

		expect(invoke).toHaveBeenCalledWith("astravia:session:queue-recall", "session-1", "m1");
	});
	it("forwards host metadata entries for persisted plugin turns", async () => {
		const invoke = vi.fn(async () => undefined);
		const ipc = { invoke } as unknown as IpcRenderer;
		const session = createSessionApi(ipc).session;
		const turn = { id: "turn-1", pluginId: "farsight", goal: "g", reply: "r", status: "done" };

		await session.appendMetadata("session-1", "astravia.plugin-turn.v1", turn);

		expect(invoke).toHaveBeenCalledWith(
			"astravia:session:append-metadata",
			"session-1",
			"astravia.plugin-turn.v1",
			turn,
		);
	});
});
