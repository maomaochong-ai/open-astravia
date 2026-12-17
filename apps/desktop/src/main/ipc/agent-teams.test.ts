import { createAgentTeamFixture, createEmptyAgentTeamDocument } from "@astravia/agent-team";
import { providerModelNotFoundError } from "@astravia/ai";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resolveTeamSessionWorkspace } from "../agent-teams/team-workspace.js";
import { type AgentTeamsIpcDependencies, registerAgentTeamsIpc } from "./agent-teams.js";

const ipc = vi.hoisted(() => ({
	handlers: new Map<string, (...args: unknown[]) => unknown>(),
	removed: [] as string[],
	sent: [] as string[],
	payloads: [] as unknown[][],
}));

vi.mock("electron", () => ({
	ipcMain: {
		handle: (channel: string, handler: (...args: unknown[]) => unknown) => ipc.handlers.set(channel, handler),
		removeHandler: (channel: string) => ipc.removed.push(channel),
	},
	webContents: {
		getAllWebContents: () => [
			{
				isDestroyed: () => false,
				send: (channel: string, ...args: unknown[]) => {
					ipc.sent.push(channel);
					ipc.payloads.push(args);
				},
			},
			// 已经关掉的窗口不该收到广播，也不该让这一轮广播抛出来。
			{
				isDestroyed: () => true,
				send: () => {
					throw new Error("sent to a destroyed frame");
				},
			},
		],
	},
}));

vi.mock("../agent-teams/agent-team-store.js", () => ({ agentTeamStore: {} }));
vi.mock("../agent-teams/team-session-service.js", () => ({ agentTeamSessionService: {} }));
// 预设同步会拉起插件目录（进而拉起 electron.app）；这里只验 IPC 布线，把它挡在外面。
vi.mock("../agent-teams/plugin-agent-preset-sync.js", () => ({ initPluginAgentPresetSync: vi.fn() }));
vi.mock("../agent-teams/team-workspace.js", () => ({
	resolveTeamSessionWorkspace: vi.fn(
		async (teamId: string, sessionId: string, workspace?: { readonly kind: "project"; readonly path: string }) => {
			if (workspace) return { kind: "project", id: "C:/Projects/Canonical", cwd: "C:/Projects/Canonical" };
			return {
				kind: "session",
				id: `agent-team:${teamId}:session:${sessionId}`,
				cwd: `C:/session-workspaces/${teamId}/${sessionId}`,
			};
		},
	),
}));
vi.mock("../logger.js", () => ({
	getAppLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

function dependencies(): AgentTeamsIpcDependencies {
	return {
		memberModels: {
			list: vi.fn(async () => ({})),
			set: vi.fn(async () => ({})),
		},
		store: {
			read: vi.fn(async () => createEmptyAgentTeamDocument()),
			onPluginPresetsApplied: vi.fn(() => () => {}),
			listBlueprints: vi.fn(async () => []),
			createAgent: vi.fn(async (input) => ({ ...input, id: "agent" })),
			updateAgent: vi.fn(),
			deleteAgent: vi.fn(),
			previewAgentUpdate: vi.fn(),
			previewAgentDelete: vi.fn(),
			createTeam: vi.fn(),
			updateTeam: vi.fn(),
			deleteTeam: vi.fn(),
		},
		sessions: {
			create: vi.fn(),
			listSessions: vi.fn(async () => []),
			renameSession: vi.fn(),
			deleteSession: vi.fn(),
			readSnapshot: vi.fn(),
			send: vi.fn(),
			updateModelSettings: vi.fn(),
			setExecutionMode: vi.fn(),
			snapshot: vi.fn((session) => ({ session, conversationRevision: 0, messages: [], activities: [] })),
			subscribe: vi.fn(() => ({ unsubscribe: vi.fn() })),
			abort: vi.fn(),
		},
	};
}

describe("Agent Team IPC contract", () => {
	beforeEach(() => {
		ipc.handlers.clear();
		ipc.removed.length = 0;
		ipc.payloads.length = 0;
		ipc.sent.length = 0;
		vi.mocked(resolveTeamSessionWorkspace).mockClear();
	});

	it("tells every live renderer when the plugin presets are reapplied", () => {
		const deps = dependencies();
		registerAgentTeamsIpc(deps);
		const notify = vi.mocked(deps.store.onPluginPresetsApplied).mock.calls[0]?.[0];
		if (!notify) throw new Error("the store was not subscribed");

		// 插件热重载不经过渲染进程，没有这条广播，侧边栏要等到重启 App 才跟上。
		notify(createEmptyAgentTeamDocument());

		expect(ipc.sent).toEqual(["astravia:agent-teams:changed"]);
	});

	it("validates renderer input before invoking the domain service", async () => {
		const deps = dependencies();
		registerAgentTeamsIpc(deps);
		const createAgent = ipc.handlers.get("astravia:agent-teams:create-agent");
		if (!createAgent) throw new Error("create-agent handler was not registered");

		expect(() => createAgent({}, { name: "Missing required fields" })).toThrow("Invalid create agent profile input");
		expect(deps.store.createAgent).not.toHaveBeenCalled();

		await createAgent(
			{},
			{
				name: "Builder",
				mentionHandle: "builder",
				blueprintId: "builder",
				abilities: { skills: [], mcpServers: [], plugins: [] },
			},
		);
		expect(deps.store.createAgent).toHaveBeenCalledOnce();
	});

	it("rejects unknown message fields and removes every registered handler", async () => {
		const deps = dependencies();
		const teardown = registerAgentTeamsIpc(deps);
		const sendMessage = ipc.handlers.get("astravia:agent-teams:send-message");
		if (!sendMessage) throw new Error("send-message handler was not registered");

		await expect(
			sendMessage({}, "session", { requestId: "request", text: "Hello", targetMemberIds: [], privateTrace: true }),
		).rejects.toThrow("Invalid send team message input");
		expect(deps.sessions.send).not.toHaveBeenCalled();

		teardown();
		expect(ipc.removed).toHaveLength(ipc.handlers.size);
	});

	it("propagates an unavailable Team model instead of reporting the send as completed", async () => {
		const deps = dependencies();
		const failure = providerModelNotFoundError("cli-proxy-api.google", "gemini-3.8-flash-high");
		vi.mocked(deps.sessions.send).mockRejectedValueOnce(failure);
		registerAgentTeamsIpc(deps);
		const sendMessage = ipc.handlers.get("astravia:agent-teams:send-message");
		if (!sendMessage) throw new Error("send-message handler was not registered");

		await expect(
			sendMessage({}, "session", {
				requestId: "stale-model",
				text: "Continue the Team conversation",
				targetMemberIds: [],
			}),
		).rejects.toBe(failure);
	});

	it("rethrows a runtime SessionError object as a readable Error", async () => {
		const deps = dependencies();
		vi.mocked(deps.sessions.send).mockRejectedValueOnce({
			code: "SESSION_NOT_FOUND",
			message: "Session not found: 423cdad8",
			retryable: false,
			origin: "runtime",
		});
		registerAgentTeamsIpc(deps);
		const sendMessage = ipc.handlers.get("astravia:agent-teams:send-message");
		if (!sendMessage) throw new Error("send-message handler was not registered");

		await expect(
			sendMessage({}, "session", {
				requestId: "missing-session",
				text: "Continue the Team conversation",
				targetMemberIds: [],
			}),
		).rejects.toThrow("Session not found: 423cdad8");
	});

	it("passes an ordinary Conversation bookmark when reopening a Team session", async () => {
		const deps = dependencies();
		registerAgentTeamsIpc(deps);
		const getSession = ipc.handlers.get("astravia:agent-teams:get-session");
		if (!getSession) throw new Error("get-session handler was not registered");

		await getSession({}, { id: "session", coordinationSessionPath: "C:/runtime/session.jsonl" });
		expect(deps.sessions.readSnapshot).toHaveBeenCalledWith("session", "C:/runtime/session.jsonl");

		await expect(
			getSession({}, { id: "session", coordinationSessionPath: "C:/runtime/session.jsonl", privateState: true }),
		).rejects.toThrow("Invalid Team session reference");
	});

	it("keeps the Team service context when projecting a reopened session", async () => {
		const base = dependencies();
		const displayProjection = vi.fn(async function (this: { getRuntime: () => unknown }) {
			this.getRuntime();
			return { memberConversations: [] };
		});
		const sessionServices = {
			...base.sessions,
			readSnapshot: vi.fn(async () => ({
				session: {} as never,
				conversationRevision: 0,
				messages: [],
				activities: [],
			})),
			getRuntime: vi.fn(),
			displayProjection: displayProjection as AgentTeamsIpcDependencies["sessions"]["displayProjection"],
		};
		const deps: AgentTeamsIpcDependencies = {
			...base,
			sessions: sessionServices as AgentTeamsIpcDependencies["sessions"],
		};
		registerAgentTeamsIpc(deps);
		const getSession = ipc.handlers.get("astravia:agent-teams:get-session");
		if (!getSession) throw new Error("get-session handler was not registered");

		await expect(getSession({}, "session")).resolves.toMatchObject({ display: { memberConversations: [] } });
		expect(displayProjection).toHaveBeenCalledOnce();
	});

	it("returns the bootstrap snapshot without starting the display projection", async () => {
		const base = dependencies();
		const displayProjection = vi.fn(async () => ({ memberConversations: [] }));
		const sessionServices = {
			...base.sessions,
			readSnapshot: vi.fn(async () => ({
				session: {} as never,
				conversationRevision: 1,
				messages: [],
				activities: [],
			})),
			displayProjection: displayProjection,
		};
		registerAgentTeamsIpc({ ...base, sessions: sessionServices as AgentTeamsIpcDependencies["sessions"] });
		const getSession = ipc.handlers.get("astravia:agent-teams:get-session");
		if (!getSession) throw new Error("get-session handler was not registered");

		await expect(
			getSession({}, { id: "session", coordinationSessionPath: "C:/runtime/session.jsonl" }),
		).resolves.toMatchObject({
			display: { memberConversations: [] },
		});
		expect(displayProjection).toHaveBeenCalledOnce();
	});

	it("creates each Team session in its own workspace and lists the Team catalog", async () => {
		const deps = dependencies();
		const document = createAgentTeamFixture();
		const team = document.teams[0];
		if (!team) throw new Error("missing Team fixture");
		deps.store.read = vi.fn(async () => document);
		deps.sessions.create = vi.fn(async (_team, _document, cwd) => ({ cwd }) as never);
		deps.sessions.listSessions = vi.fn(async () => []);
		registerAgentTeamsIpc(deps);

		const createSession = ipc.handlers.get("astravia:agent-teams:create-session");
		const listSessions = ipc.handlers.get("astravia:agent-teams:list-sessions");
		if (!createSession || !listSessions) throw new Error("Team session handlers were not registered");
		await createSession({}, team.id);
		await listSessions({}, team.id);

		const createdSessionId = vi.mocked(resolveTeamSessionWorkspace).mock.calls[0]?.[1];
		if (!createdSessionId) throw new Error("missing allocated Team session id");
		expect(deps.sessions.create).toHaveBeenCalledWith(
			team,
			document,
			{
				kind: "session",
				id: `agent-team:${team.id}:session:${createdSessionId}`,
				cwd: `C:/session-workspaces/${team.id}/${createdSessionId}`,
			},
			{ sessionId: createdSessionId },
		);
		expect(deps.sessions.listSessions).toHaveBeenCalledWith(team.id);
	});

	it("publishes the product-level sidebar projection through one IPC call", async () => {
		const deps = dependencies();
		const projected = [
			{
				kind: "agent-team" as const,
				teamId: "team-1",
				teamSessionId: "team-session-1",
				coordinationSessionPath: "C:/sessions/team.jsonl",
				cwd: "C:/sessions",
				memberAvatarUrls: ["./agent-team-avatars/master.webp"],
				sessionTitle: "Build",
				createdAt: 1,
				updatedAt: 2,
				placement: { kind: "default" as const },
			},
		];
		const listSidebarConversations = vi.fn(async () => projected);
		registerAgentTeamsIpc({ ...deps, listSidebarConversations });
		const listSidebar = ipc.handlers.get("astravia:agent-teams:list-sidebar-conversations");
		if (!listSidebar) throw new Error("list-sidebar-conversations handler was not registered");

		await expect(listSidebar({})).resolves.toEqual(projected);
		expect(listSidebarConversations).toHaveBeenCalledOnce();
	});

	it("routes Team session rename and delete through validated references", async () => {
		const deps = dependencies();
		registerAgentTeamsIpc(deps);
		const reference = { id: "session-1", coordinationSessionPath: "C:/sessions/session-1.jsonl" };
		const renameSession = ipc.handlers.get("astravia:agent-teams:rename-session");
		const deleteSession = ipc.handlers.get("astravia:agent-teams:delete-session");
		if (!renameSession || !deleteSession) throw new Error("Team session mutation handlers were not registered");

		await renameSession({}, reference, "Renamed");
		await deleteSession({}, reference);
		expect(deps.sessions.renameSession).toHaveBeenCalledWith(reference, "Renamed");
		expect(deps.sessions.deleteSession).toHaveBeenCalledWith(reference);
		await expect(renameSession({}, reference, " ")).rejects.toThrow("name must be a non-empty string");
	});

	it("creates the visible session record through the lightweight path", async () => {
		const deps = dependencies();
		const document = createAgentTeamFixture();
		const team = document.teams[0];
		if (!team) throw new Error("missing Team fixture");
		deps.store.read = vi.fn(async () => document);
		deps.sessions.createRecord = vi.fn(async (_team, _document, cwd) => ({ cwd }) as never);
		registerAgentTeamsIpc(deps);

		const createSessionRecord = ipc.handlers.get("astravia:agent-teams:create-session-record");
		if (!createSessionRecord) throw new Error("create-session-record handler was not registered");
		await createSessionRecord({}, team.id);

		const firstSessionId = vi.mocked(resolveTeamSessionWorkspace).mock.calls[0]?.[1];
		if (!firstSessionId) throw new Error("missing allocated Team session id");
		expect(deps.sessions.createRecord).toHaveBeenCalledWith(
			team,
			document,
			{
				kind: "session",
				id: `agent-team:${team.id}:session:${firstSessionId}`,
				cwd: `C:/session-workspaces/${team.id}/${firstSessionId}`,
			},
			{ sessionId: firstSessionId },
		);
		const reservedSessionId = "11111111-1111-4111-8111-111111111111";
		await createSessionRecord({}, team.id, { sessionId: reservedSessionId, executionMode: "sandbox" });
		expect(deps.sessions.createRecord).toHaveBeenLastCalledWith(
			team,
			document,
			{
				kind: "session",
				id: `agent-team:${team.id}:session:${reservedSessionId}`,
				cwd: `C:/session-workspaces/${team.id}/${reservedSessionId}`,
			},
			{
				sessionId: reservedSessionId,
				executionMode: "sandbox",
			},
		);
		await createSessionRecord({}, team.id, {
			sessionId: reservedSessionId,
			workspace: { kind: "project", path: "c:/projects/selected/" },
		});
		expect(deps.sessions.createRecord).toHaveBeenLastCalledWith(
			team,
			document,
			{ kind: "project", id: "C:/Projects/Canonical", cwd: "C:/Projects/Canonical" },
			{ sessionId: reservedSessionId },
		);
		await expect(createSessionRecord({}, team.id, { sessionId: "../unsafe" })).rejects.toThrow("Invalid sessionId");
		await expect(
			createSessionRecord({}, team.id, { workspace: { kind: "project", path: "C:/project", extra: true } }),
		).rejects.toThrow("Invalid Team session workspace");
		expect(deps.sessions.create).not.toHaveBeenCalled();
	});

	it("validates and forwards Team-session model settings", async () => {
		const deps = dependencies();
		registerAgentTeamsIpc(deps);
		const updateModelSettings = ipc.handlers.get("astravia:agent-teams:update-model-settings");
		if (!updateModelSettings) throw new Error("update-model-settings handler was not registered");

		await updateModelSettings({}, "session", { modelKey: "openai/gpt-5", reasoning: "high" });
		expect(deps.sessions.updateModelSettings).toHaveBeenCalledWith("session", {
			modelKey: "openai/gpt-5",
			reasoning: "high",
		});

		await expect(updateModelSettings({}, "session", { reasoning: "high" })).rejects.toThrow(
			"Invalid Team session model settings input",
		);
	});

	it("validates and forwards member model preferences for an existing team", async () => {
		const deps = dependencies();
		const document = createAgentTeamFixture();
		const team = document.teams[0]!;
		const memberId = team.members[0]!.id;
		deps.store.read = vi.fn(async () => document);
		registerAgentTeamsIpc(deps);
		const list = ipc.handlers.get("astravia:agent-teams:list-member-models");
		const set = ipc.handlers.get("astravia:agent-teams:set-member-model");
		if (!list || !set) throw new Error("member model handlers were not registered");
		await list({}, team.id);
		expect(deps.memberModels?.list).toHaveBeenCalledWith(team);
		await set({}, team.id, memberId, { modelKey: "provider/model", reasoning: "high" });
		expect(deps.memberModels?.set).toHaveBeenCalledWith(team, memberId, {
			modelKey: "provider/model",
			reasoning: "high",
		});
		expect(ipc.sent).toEqual(["astravia:agent-teams:member-models-changed"]);
		expect(ipc.payloads.at(-1)).toEqual([team.id]);
		ipc.sent.length = 0;
		await set({}, team.id, memberId, null);
		expect(ipc.sent).toEqual(["astravia:agent-teams:member-models-changed"]);
		expect(ipc.payloads.at(-1)).toEqual([team.id]);
		ipc.sent.length = 0;
		expect(deps.memberModels?.set).toHaveBeenLastCalledWith(team, memberId, null);
		await expect(set({}, team.id, memberId, { modelKey: "invalid" })).rejects.toThrow();
		await expect(set({}, "missing", memberId, null)).rejects.toThrow("Team not found");
		expect(ipc.sent).toEqual([]);
	});

	it("validates and forwards the Team-scoped execution mode", async () => {
		const deps = dependencies();
		registerAgentTeamsIpc(deps);
		const setExecutionMode = ipc.handlers.get("astravia:agent-teams:set-execution-mode");
		if (!setExecutionMode) throw new Error("set-execution-mode handler was not registered");

		await setExecutionMode({}, "session", "sandbox");
		expect(deps.sessions.setExecutionMode).toHaveBeenCalledWith("session", "sandbox");
		await expect(setExecutionMode({}, "session", "invalid")).rejects.toThrow("Invalid executionMode");
	});

	it("bridges stream subscriptions and abort requests", async () => {
		const deps = dependencies();
		const streamHandler = vi.fn();
		const unsubscribe = vi.fn();
		deps.sessions.subscribe = vi.fn((_id, handler) => {
			streamHandler.mockImplementation(handler);
			return {
				unsubscribe,
				snapshot: {
					type: "session-snapshot" as const,
					teamSessionId: "session",
					snapshot: {
						session: {
							schemaVersion: 1 as const,
							revision: 0,
							id: "session",
							teamId: "team",
							name: "Team",
							cwd: "C:/workspace",
							leaderMemberId: "leader",
							memberHandles: { leader: "astravia" },
							createdAt: 1,
							updatedAt: 1,
							events: [],
							memberRuntime: {},
						},
						conversationRevision: 0,
						messages: [],
						activities: [],
					},
					activeMessageEvents: [],
				},
			};
		});
		registerAgentTeamsIpc(deps);
		const sender = {
			isDestroyed: () => false,
			send: vi.fn(),
			once: vi.fn(),
			removeListener: vi.fn(),
		};
		const subscribe = ipc.handlers.get("astravia:agent-teams:subscribe");
		if (!subscribe) throw new Error("subscribe handler was not registered");
		const result = (await subscribe({ sender }, "session")) as {
			subscriptionId: string;
			initial: { type: string };
		};
		expect(result.initial.type).toBe("session-snapshot");
		streamHandler({
			type: "conversation.agent-message-discard",
			conversationId: "session",
			messageId: "message",
			turnId: "request",
			author: { kind: "agent", id: "m" },
			sequence: 1,
			reason: "completed",
			timestamp: 1,
		});
		await new Promise<void>((resolve) => queueMicrotask(resolve));
		expect(sender.send).toHaveBeenCalledWith(
			"astravia:agent-teams:stream-event",
			result.subscriptionId,
			expect.objectContaining({ type: "conversation.agent-message-discard", reason: "completed" }),
		);
		const onDestroyed = sender.once.mock.calls[0]?.[1] as (() => void) | undefined;
		onDestroyed?.();
		expect(unsubscribe).toHaveBeenCalledOnce();

		const abort = ipc.handlers.get("astravia:agent-teams:abort");
		if (!abort) throw new Error("abort handler was not registered");
		await abort({}, "session");
		expect(deps.sessions.abort).toHaveBeenCalledWith("session");
	});
});
