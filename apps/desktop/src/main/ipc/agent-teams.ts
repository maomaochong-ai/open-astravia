import { randomUUID } from "node:crypto";
import type { CreateTeamSessionRecordOptions, TeamSessionReference, TeamSessionSnapshot } from "@astravia/agent-team";
import {
	parseCreateAgentProfileInput,
	parseCreateTeamInput,
	parseDeleteAgentProfileInput,
	parseDeleteTeamInput,
	parseSendTeamMessageInput,
	parseUpdateAgentProfileInput,
	parseUpdateTeamInput,
	parseUpdateTeamSessionModelSettingsInput,
} from "@astravia/agent-team";
import type { SessionExecutionMode } from "@astravia/runtime-core";
import { dialog, ipcMain, webContents } from "electron";
import type {
	DesktopTeamSessionSnapshot,
	DesktopTeamSessionStreamEvent,
} from "../../preload/api-types/team-conversation-display.js";
import { storeAgentAvatarFile } from "../agent-teams/agent-avatar-store.js";
import { agentTeamStore } from "../agent-teams/agent-team-store.js";
import { initPluginAgentPresetSync } from "../agent-teams/plugin-agent-preset-sync.js";
import {
	memoizeTeamDisplayProjection,
	type TeamDisplayProjection,
} from "../agent-teams/team-display-projection-cache.js";
import {
	parseTeamMemberModelSelection,
	teamMemberModelPreferences,
} from "../agent-teams/team-member-model-preferences.js";
import { agentTeamSessionService } from "../agent-teams/team-session-service.js";
import { resolveTeamSessionWorkspace } from "../agent-teams/team-workspace.js";
import { slimAssistantEventForIpc } from "../conversations/slim-session-event-for-ipc.js";
import { listTeamSidebarConversations } from "../conversations/team-sidebar-conversation-projection.js";
import { getAppLogger } from "../logger.js";

const log = getAppLogger("agent-teams-ipc");

const CHANNELS = {
	LIST: "astravia:agent-teams:list",
	BLUEPRINTS: "astravia:agent-teams:list-blueprints",
	CREATE_AGENT: "astravia:agent-teams:create-agent",
	UPDATE_AGENT: "astravia:agent-teams:update-agent",
	DELETE_AGENT: "astravia:agent-teams:delete-agent",
	PREVIEW_AGENT: "astravia:agent-teams:preview-agent-update",
	PREVIEW_AGENT_DELETE: "astravia:agent-teams:preview-agent-delete",
	CREATE_TEAM: "astravia:agent-teams:create-team",
	UPDATE_TEAM: "astravia:agent-teams:update-team",
	DELETE_TEAM: "astravia:agent-teams:delete-team",
	CREATE_SESSION: "astravia:agent-teams:create-session",
	CREATE_SESSION_RECORD: "astravia:agent-teams:create-session-record",
	LIST_SESSIONS: "astravia:agent-teams:list-sessions",
	LIST_SIDEBAR_CONVERSATIONS: "astravia:agent-teams:list-sidebar-conversations",
	RENAME_SESSION: "astravia:agent-teams:rename-session",
	DELETE_SESSION: "astravia:agent-teams:delete-session",
	UPDATE_MODEL_SETTINGS: "astravia:agent-teams:update-model-settings",
	LIST_MEMBER_MODELS: "astravia:agent-teams:list-member-models",
	SET_MEMBER_MODEL: "astravia:agent-teams:set-member-model",
	SET_EXECUTION_MODE: "astravia:agent-teams:set-execution-mode",
	GET_SESSION: "astravia:agent-teams:get-session",
	SEND_MESSAGE: "astravia:agent-teams:send-message",
	SUBSCRIBE: "astravia:agent-teams:subscribe",
	UNSUBSCRIBE: "astravia:agent-teams:unsubscribe",
	ABORT: "astravia:agent-teams:abort",
	UPLOAD_AVATAR: "astravia:agent-teams:upload-avatar",
} as const;

/** 主进程推给渲染进程的「配置已变」：插件装卸与热重载会在用户没动手的情况下改动配置。 */
const CHANGED_EVENT = "astravia:agent-teams:changed";

function requiredString(value: unknown, field: string): string {
	if (typeof value !== "string" || value.trim().length === 0) throw new Error(`${field} must be a non-empty string`);
	return value;
}

function errorMessage(error: unknown): string {
	if (error instanceof Error) return error.message;
	if (typeof error === "object" && error !== null && "message" in error) {
		const message = (error as { message?: unknown }).message;
		if (typeof message === "string" && message.length > 0) return message;
	}
	return String(error);
}

function teamSessionReference(value: unknown): { readonly id: string; readonly coordinationSessionPath?: string } {
	if (typeof value === "string") return { id: requiredString(value, "sessionId") };
	if (
		typeof value !== "object" ||
		value === null ||
		Object.keys(value).some((key) => key !== "id" && key !== "coordinationSessionPath") ||
		!("id" in value) ||
		!("coordinationSessionPath" in value)
	) {
		throw new Error("Invalid Team session reference");
	}
	const reference = value as TeamSessionReference;
	return {
		id: requiredString(reference.id, "sessionId"),
		coordinationSessionPath: requiredString(reference.coordinationSessionPath, "coordinationSessionPath"),
	};
}

export interface AgentTeamsIpcDependencies {
	readonly listSidebarConversations?: typeof listTeamSidebarConversations;
	readonly memberModels?: Pick<typeof teamMemberModelPreferences, "list" | "set">;
	readonly store: Pick<
		typeof agentTeamStore,
		| "onPluginPresetsApplied"
		| "read"
		| "listBlueprints"
		| "createAgent"
		| "updateAgent"
		| "deleteAgent"
		| "previewAgentUpdate"
		| "previewAgentDelete"
		| "createTeam"
		| "updateTeam"
		| "deleteTeam"
	>;
	readonly sessions: Pick<
		typeof agentTeamSessionService,
		| "create"
		| "listSessions"
		| "updateModelSettings"
		| "setExecutionMode"
		| "renameSession"
		| "deleteSession"
		| "readSnapshot"
		| "send"
		| "snapshot"
		| "subscribe"
		| "abort"
	> &
		Partial<Pick<typeof agentTeamSessionService, "displayProjection" | "createRecord">>;
}

function teamSessionMutationReference(value: unknown): TeamSessionReference {
	const reference = teamSessionReference(value);
	if (!reference.coordinationSessionPath) throw new Error("coordinationSessionPath must be a non-empty string");
	return { id: reference.id, coordinationSessionPath: reference.coordinationSessionPath };
}

async function withDisplayProjection(
	snapshot: TeamSessionSnapshot,
	displayProjection?: TeamDisplayProjection,
): Promise<DesktopTeamSessionSnapshot> {
	return {
		...snapshot,
		display: displayProjection ? await displayProjection(snapshot.session) : { memberConversations: [] },
	};
}

async function enrichTeamEvent(
	event: Parameters<AgentTeamsIpcDependencies["sessions"]["subscribe"]>[1] extends (payload: infer P) => void
		? P
		: never,
	displayProjection?: TeamDisplayProjection,
): Promise<DesktopTeamSessionStreamEvent> {
	if (event.type === "session-snapshot" || event.type === "session-updated") {
		return { ...event, snapshot: await withDisplayProjection(event.snapshot, displayProjection) };
	}
	// 成员流每个 token 都带着完整 partial 发给界面；渲染端归约只读 delta 与正在流式的工具调用块。
	if (event.type === "conversation.agent-message-event") {
		return { ...event, event: slimAssistantEventForIpc(event.event) } as DesktopTeamSessionStreamEvent;
	}
	return event as DesktopTeamSessionStreamEvent;
}

export function registerAgentTeamsIpc(
	dependencies: AgentTeamsIpcDependencies = { store: agentTeamStore, sessions: agentTeamSessionService },
): () => void {
	const { store, sessions } = dependencies;
	const memberModels = dependencies.memberModels ?? teamMemberModelPreferences;
	// 必须先于任何一次读配置：回填要按当前可用的插件 blueprint 决定铺哪些档案。
	initPluginAgentPresetSync();
	// `displayProjection` is invoked later by IPC callbacks. Bind it once here so
	// the service keeps its runtime/repository context when passed as a callback.
	const displayProjection = sessions.displayProjection
		? memoizeTeamDisplayProjection(sessions.displayProjection.bind(sessions))
		: undefined;
	const subscriptions = new Map<string, () => void>();
	// 插件重铺预设后必须推给渲染进程：那一份文档是它自己缓存的，没有这条广播，侧边栏要等到下次
	// 重启 App 才跟上新的专家与团队。
	const broadcastChanged = (channel: string, teamId?: string): void => {
		for (const contents of webContents.getAllWebContents()) {
			if (contents.isDestroyed()) continue;
			try {
				if (teamId) contents.send(channel, teamId);
				else contents.send(channel);
			} catch {
				// ignore gone frames
			}
		}
	};
	const unsubscribePresets = store.onPluginPresetsApplied(() => broadcastChanged(CHANGED_EVENT));
	ipcMain.handle(CHANNELS.LIST, () => store.read());
	// 让用户挑一张本地图片当头像：主进程复制进头像目录，只把渲染进程能加载的 URL 交回去。
	ipcMain.handle(CHANNELS.UPLOAD_AVATAR, async () => {
		const result = await dialog.showOpenDialog({
			properties: ["openFile"],
			filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "gif"] }],
		});
		const source = result.canceled ? undefined : result.filePaths[0];
		if (!source) return undefined;
		const stored = await storeAgentAvatarFile(source);
		return stored.url;
	});
	ipcMain.handle(CHANNELS.BLUEPRINTS, () => store.listBlueprints());
	ipcMain.handle(CHANNELS.CREATE_AGENT, (_event, input: unknown) =>
		store.createAgent(parseCreateAgentProfileInput(input)),
	);
	ipcMain.handle(CHANNELS.UPDATE_AGENT, (_event, agentProfileId: unknown, input: unknown) =>
		store.updateAgent(requiredString(agentProfileId, "agentProfileId"), parseUpdateAgentProfileInput(input)),
	);
	ipcMain.handle(CHANNELS.DELETE_AGENT, (_event, agentProfileId: unknown, input: unknown) =>
		store.deleteAgent(requiredString(agentProfileId, "agentProfileId"), parseDeleteAgentProfileInput(input)),
	);
	ipcMain.handle(CHANNELS.PREVIEW_AGENT, (_event, agentProfileId: unknown) =>
		store.previewAgentUpdate(requiredString(agentProfileId, "agentProfileId")),
	);
	ipcMain.handle(CHANNELS.PREVIEW_AGENT_DELETE, (_event, agentProfileId: unknown) =>
		store.previewAgentDelete(requiredString(agentProfileId, "agentProfileId")),
	);
	ipcMain.handle(CHANNELS.CREATE_TEAM, (_event, input: unknown) => store.createTeam(parseCreateTeamInput(input)));
	ipcMain.handle(CHANNELS.UPDATE_TEAM, (_event, teamId: unknown, input: unknown) =>
		store.updateTeam(requiredString(teamId, "teamId"), parseUpdateTeamInput(input)),
	);
	ipcMain.handle(CHANNELS.DELETE_TEAM, (_event, teamId: unknown, input: unknown) =>
		store.deleteTeam(requiredString(teamId, "teamId"), parseDeleteTeamInput(input)),
	);
	ipcMain.handle(CHANNELS.LIST_MEMBER_MODELS, async (_event, teamId: unknown) => {
		const id = requiredString(teamId, "teamId");
		const team = (await store.read()).teams.find((candidate) => candidate.id === id);
		if (!team) throw new Error("Team not found");
		return memberModels.list(team);
	});
	ipcMain.handle(CHANNELS.SET_MEMBER_MODEL, async (_event, teamId: unknown, memberId: unknown, value: unknown) => {
		const id = requiredString(teamId, "teamId");
		const team = (await store.read()).teams.find((candidate) => candidate.id === id);
		if (!team) throw new Error("Team not found");
		const models = await memberModels.set(
			team,
			requiredString(memberId, "memberId"),
			parseTeamMemberModelSelection(value),
		);
		broadcastChanged("astravia:agent-teams:member-models-changed", id);
		return models;
	});
	ipcMain.handle(CHANNELS.CREATE_SESSION, async (_event, teamId: unknown) => {
		const document = await store.read();
		const parsedTeamId = requiredString(teamId, "teamId");
		const team = document.teams.find((candidate) => candidate.id === parsedTeamId);
		if (!team) throw new Error("Team not found");
		const sessionId = randomUUID();
		const workspace = await resolveTeamSessionWorkspace(parsedTeamId, sessionId);
		return await withDisplayProjection(
			sessions.snapshot(await sessions.create(team, document, workspace, { sessionId })),
			displayProjection,
		);
	});
	ipcMain.handle(CHANNELS.CREATE_SESSION_RECORD, async (_event, teamId: unknown, options: unknown) => {
		const startedAt = Date.now();
		const document = await store.read();
		const parsedTeamId = requiredString(teamId, "teamId");
		const team = document.teams.find((candidate) => candidate.id === parsedTeamId);
		if (!team) throw new Error("Team not found");
		const parsedOptions = parseCreateSessionRecordOptions(options);
		const sessionId = parsedOptions?.sessionId ?? randomUUID();
		const workspace = await resolveTeamSessionWorkspace(parsedTeamId, sessionId, parsedOptions?.workspace);
		const workspaceReadyMs = Date.now() - startedAt;
		const sessionOptions = {
			sessionId,
			...(parsedOptions?.executionMode ? { executionMode: parsedOptions.executionMode } : {}),
		};
		const projected = await withDisplayProjection(
			sessions.snapshot(
				await (sessions.createRecord
					? sessions.createRecord(team, document, workspace, sessionOptions)
					: sessions.create(team, document, workspace, sessionOptions)),
			),
			displayProjection,
		);
		log.info("team create-session-record completed", {
			teamSessionId: sessionId,
			workspaceReadyMs,
			elapsedMs: Date.now() - startedAt,
		});
		return projected;
	});
	ipcMain.handle(CHANNELS.LIST_SESSIONS, async (_event, teamId: unknown) => {
		const startedAt = Date.now();
		const parsedTeamId = requiredString(teamId, "teamId");
		const listed = await sessions.listSessions(parsedTeamId);
		log.info("team list-sessions completed", {
			teamId: parsedTeamId,
			elapsedMs: Date.now() - startedAt,
			sessionCount: listed.length,
		});
		return listed;
	});
	ipcMain.handle(CHANNELS.LIST_SIDEBAR_CONVERSATIONS, () =>
		(dependencies.listSidebarConversations ?? listTeamSidebarConversations)(),
	);
	ipcMain.handle(CHANNELS.RENAME_SESSION, async (_event, reference: unknown, name: unknown) => {
		if (typeof name !== "string" || name.trim().length === 0) throw new Error("name must be a non-empty string");
		return await withDisplayProjection(
			sessions.snapshot(await sessions.renameSession(teamSessionMutationReference(reference), name)),
			displayProjection,
		);
	});
	ipcMain.handle(CHANNELS.DELETE_SESSION, async (_event, reference: unknown) => {
		return await sessions.deleteSession(teamSessionMutationReference(reference));
	});
	ipcMain.handle(
		CHANNELS.UPDATE_MODEL_SETTINGS,
		async (_event, id: unknown, input: unknown) =>
			await withDisplayProjection(
				sessions.snapshot(
					await sessions.updateModelSettings(
						requiredString(id, "sessionId"),
						parseUpdateTeamSessionModelSettingsInput(input),
					),
				),
				displayProjection,
			),
	);
	ipcMain.handle(CHANNELS.SET_EXECUTION_MODE, async (_event, id: unknown, mode: unknown) => {
		if (mode !== "sandbox" && mode !== "full-access") throw new Error("Invalid executionMode");
		return await withDisplayProjection(
			sessions.snapshot(
				await sessions.setExecutionMode(requiredString(id, "sessionId"), mode as SessionExecutionMode),
			),
			displayProjection,
		);
	});
	ipcMain.handle(CHANNELS.GET_SESSION, async (_event, value: unknown) => {
		const reference = teamSessionReference(value);
		const startedAt = Date.now();
		log.info("team get-session started", {
			teamSessionId: reference.id,
			hasCoordinationSessionPath: Boolean(reference.coordinationSessionPath),
		});
		try {
			const snapshot = await sessions.readSnapshot(reference.id, reference.coordinationSessionPath);
			const projected = await withDisplayProjection(snapshot, displayProjection);
			log.info("team get-session completed", {
				teamSessionId: reference.id,
				elapsedMs: Date.now() - startedAt,
			});
			return projected;
		} catch (error) {
			log.error("team get-session failed", {
				teamSessionId: reference.id,
				elapsedMs: Date.now() - startedAt,
				error: error instanceof Error ? error.message : String(error),
			});
			throw error;
		}
	});
	ipcMain.handle(CHANNELS.SEND_MESSAGE, async (_event, id: unknown, input: unknown) => {
		const sessionId = requiredString(id, "sessionId");
		const startedAt = Date.now();
		let parsed: ReturnType<typeof parseSendTeamMessageInput>;
		try {
			parsed = parseSendTeamMessageInput(input);
		} catch (error) {
			log.error("team send-message input rejected", {
				teamSessionId: sessionId,
				elapsedMs: Date.now() - startedAt,
				error: error instanceof Error ? error.message : String(error),
			});
			throw error;
		}
		log.info("team send-message entered", {
			teamSessionId: sessionId,
			requestId: parsed.requestId,
			textLength: parsed.text.length,
			targetMemberCount: parsed.targetMemberIds?.length ?? 0,
			attachmentCount: parsed.attachments?.length ?? 0,
			modelKey: parsed.modelKey,
			reasoning: parsed.reasoning,
		});
		try {
			const next = await sessions.send(sessionId, parsed);
			const projected = await withDisplayProjection(sessions.snapshot(next), displayProjection);
			log.info("team send-message completed", {
				teamSessionId: sessionId,
				requestId: parsed.requestId,
				elapsedMs: Date.now() - startedAt,
			});
			return projected;
		} catch (error) {
			const message = errorMessage(error);
			log.error("team send-message failed", {
				teamSessionId: sessionId,
				requestId: parsed.requestId,
				elapsedMs: Date.now() - startedAt,
				error: message,
			});
			throw error instanceof Error ? error : new Error(message, { cause: error });
		}
	});
	ipcMain.handle(CHANNELS.ABORT, (_event, id: unknown) => sessions.abort(requiredString(id, "sessionId")));
	ipcMain.handle(CHANNELS.SUBSCRIBE, async (event, id: unknown) => {
		const sessionId = requiredString(id, "sessionId");
		const subscriptionId = `${sessionId}:${randomUUID()}`;
		log.info("team stream subscription started", { teamSessionId: sessionId, subscriptionId });
		let sendQueue = Promise.resolve();
		const subscription = sessions.subscribe(sessionId, (payload) => {
			if (payload.type === "desktop.team-model-request-started") {
				log.info("team model request started", {
					teamSessionId: sessionId,
					requestId: payload.requestId,
					memberId: payload.memberId,
					ipcQueueDelayMs: Date.now() - payload.timestamp,
				});
			}
			sendQueue = sendQueue
				.then(async () => {
					if (event.sender.isDestroyed()) return;
					event.sender.send(
						"astravia:agent-teams:stream-event",
						subscriptionId,
						await enrichTeamEvent(payload, displayProjection),
					);
				})
				.catch((error: unknown) => {
					log.error("team stream event delivery failed", {
						teamSessionId: sessionId,
						subscriptionId,
						eventType: payload.type,
						error: error instanceof Error ? error.message : String(error),
					});
				});
		});
		const cleanup = () => {
			event.sender.removeListener("destroyed", cleanup);
			subscription.unsubscribe();
			subscriptions.delete(subscriptionId);
			log.info("team stream subscription cleaned up", { teamSessionId: sessionId, subscriptionId });
		};
		event.sender.once("destroyed", cleanup);
		subscriptions.set(subscriptionId, cleanup);
		const response = {
			subscriptionId,
			...(subscription.snapshot ? { initial: await enrichTeamEvent(subscription.snapshot, displayProjection) } : {}),
		};
		log.info("team stream subscription ready", {
			teamSessionId: sessionId,
			subscriptionId,
			hasInitialSnapshot: Boolean(subscription.snapshot),
		});
		return response;
	});
	ipcMain.handle(CHANNELS.UNSUBSCRIBE, (_event, subscriptionId: unknown) => {
		const key = requiredString(subscriptionId, "subscriptionId");
		subscriptions.get(key)?.();
	});
	return () => {
		unsubscribePresets();
		for (const unsubscribe of subscriptions.values()) unsubscribe();
		subscriptions.clear();
		for (const channel of Object.values(CHANNELS)) ipcMain.removeHandler(channel);
	};
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function parseCreateSessionRecordOptions(value: unknown): CreateTeamSessionRecordOptions | undefined {
	if (value === undefined) return undefined;
	if (
		typeof value !== "object" ||
		value === null ||
		Object.keys(value).some((key) => key !== "sessionId" && key !== "executionMode" && key !== "workspace")
	) {
		throw new Error("Invalid Team session options");
	}
	const candidate = value as {
		readonly sessionId?: unknown;
		readonly executionMode?: unknown;
		readonly workspace?: unknown;
	};
	const sessionId = candidate.sessionId;
	if (sessionId !== undefined && (typeof sessionId !== "string" || !UUID_PATTERN.test(sessionId))) {
		throw new Error("Invalid sessionId");
	}
	const executionMode = candidate.executionMode;
	if (executionMode !== undefined && executionMode !== "sandbox" && executionMode !== "full-access") {
		throw new Error("Invalid executionMode");
	}
	const workspace = candidate.workspace;
	let parsedWorkspace: CreateTeamSessionRecordOptions["workspace"];
	if (workspace !== undefined) {
		if (typeof workspace !== "object" || workspace === null) {
			throw new Error("Invalid Team session workspace");
		}
		const record = workspace as Record<string, unknown>;
		if (
			Object.keys(record).some((key) => key !== "kind" && key !== "path") ||
			record.kind !== "project" ||
			typeof record.path !== "string" ||
			record.path.trim().length === 0 ||
			record.path.length > 4_096
		) {
			throw new Error("Invalid Team session workspace");
		}
		parsedWorkspace = { kind: "project", path: record.path };
	}
	return {
		...(sessionId ? { sessionId } : {}),
		...(executionMode ? { executionMode } : {}),
		...(parsedWorkspace ? { workspace: parsedWorkspace } : {}),
	};
}
