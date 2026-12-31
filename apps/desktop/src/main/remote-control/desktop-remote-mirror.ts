import { randomUUID } from "node:crypto";
import type { SwarmSessionDocument } from "@astravia/agent-swarm";
import { type Api, getModelReasoningPreset, type Message, type Model } from "@astravia/ai";
import type { CodingAgentQuestionFunctionRequest } from "@astravia/coding-agent/function-extensions";
import type {
	RemoteDeviceStatus,
	RemoteDiagnosticsSnapshot,
	RemoteEventName,
	RemoteMessageEvent,
	RemoteModelOption,
	RemoteProjectCreateResult,
	RemoteProjectSummary,
	RemoteRequest,
	RemoteSessionState,
	RemoteSessionSummary,
	RemoteSessionWorktree,
	RemoteSkillOption,
	RemoteSpace,
	RemoteSwarmView,
	RemoteToolEvent,
	RemoteTranscriptEntry,
	RemoteUploadKind,
} from "@astravia/remote-control";
import { REMOTE_MAX_UPLOAD_BYTES } from "@astravia/remote-control";
import type {
	HistoryEntry,
	PromptAttachmentRef,
	PromptRequest,
	RuntimeHost,
	SessionEvent,
	SessionStateSnapshot,
	SettingsPatch,
} from "@astravia/runtime-core";
import { prepareInputPrompt } from "../../renderer/shared/lib/input-tokens/prepare.js";
import type { DesktopSessionHistoryInfo } from "../../shared/session-access.js";
import type { SharedSpaceData } from "../../shared/spaces-ipc.js";
import { stopSessionBackgroundWork } from "../agent-runtime/stop-session-work.js";
import type {
	DesktopConversationService,
	DesktopConversationSession,
} from "../conversations/desktop-conversation-service.js";
import type { DesktopSessionCommands } from "../conversations/desktop-session-commands.js";
import type { DesktopUserQuestionBroker } from "../conversations/user-question-broker.js";
import { getAppLogger } from "../logger.js";
import type { ProjectCreateNewResult } from "../projects/project-service.js";
import { type RemoteActionHost, runRemoteAction } from "./remote-actions.js";
import { RemoteOperationError } from "./remote-error-mapping.js";
import type { RemoteFiles } from "./remote-files.js";
import type { RemotePluginViewsHost } from "./remote-plugin-views.js";
import { toRemoteSwarm, toRemoteSwarmDetail } from "./remote-swarm.js";
import {
	earlierSwarmsOf,
	type RemoteSwarmHost,
	readEarlierSwarm,
	readSessionHistoryFile,
	readSwarmBoard,
	readSwarmRecord,
	runSwarmAction,
} from "./remote-swarm-requests.js";
import {
	describe,
	findToolCall,
	findToolResult,
	keyForPath,
	lastUserTimestamp,
	modelLabel,
	pageTranscript,
	preview,
	previousUserTimestamp,
	readQuestionResult,
	safeErrorMessage,
	textOf,
	toRemoteQuestion,
	toTranscript,
} from "./remote-transcript.js";

export interface RemoteMirrorRuntime {
	getState(sessionId: string): SessionStateSnapshot;
	subscribe(sessionId: string, handler: (event: SessionEvent) => void): () => void;
	getMessages(sessionId: string): Message[];
	getFullHistory(sessionId: string): HistoryEntry[];
	readSessionHistoryFromFile(path: string): { history: HistoryEntry[] } | Promise<{ history: HistoryEntry[] }>;
	readSessionHistoryFromFileAsync?(path: string): Promise<{ history: HistoryEntry[] }>;
	getRunningSessionPaths(): string[];
	onRunningChanged(handler: (sessionPath: string, running: boolean, sessionId?: string) => void): () => void;
	onSessionDisposed(handler: (sessionId: string) => void): () => void;
	getSessionPath(sessionId: string): string | undefined;
	abort(sessionId: string): Promise<void>;
	readSessionAvailableModels(sessionId: string): readonly Model<Api>[];
	updateSettings(sessionId: string, patch: SettingsPatch): Promise<void>;
}

/** Writes an attachment the phone uploaded and returns its absolute path. */
export type RemoteUploadWriter = (
	sessionKey: string,
	upload: { kind: RemoteUploadKind; name: string; mimeType: string; bytes: Buffer },
) => Promise<string>;

export type RemoteMirrorConversations = Pick<
	DesktopConversationService,
	"listSessions" | "openSession" | "createSession" | "promptInteractiveSession"
>;

export type RemoteMirrorQuestions = Pick<
	DesktopUserQuestionBroker,
	"listPendingQuestions" | "answer" | "onQuestionAsked" | "onQuestionResolved"
>;

/** The desktop's session pins (sidebar 置顶), shared with the phone. */
export interface RemoteMirrorPins {
	list(): ReadonlyMap<string, number>;
	set(sessionPath: string, pinned: boolean): void;
	onChanged(listener: () => void): () => void;
}

/** The desktop's session archives (sidebar 归档); archived sessions stay hidden from the default list. */
export interface RemoteMirrorArchives {
	list(): ReadonlyMap<string, unknown>;
	onChanged(listener: () => void): () => void;
}

/** How much of a swarm a phone draws: the card, or the whole panel. */
type SwarmReach = "card" | "panel";

export interface RemoteMirrorProject {
	readonly cwd: string;
	readonly name: string;
}

export interface DesktopRemoteMirrorOptions {
	readonly runtime: RemoteMirrorRuntime;
	readonly conversations: RemoteMirrorConversations;
	readonly questions: RemoteMirrorQuestions;
	readonly listProjects: () => Promise<readonly RemoteMirrorProject[]>;
	/** Makes a project in the desktop's workspace directory, never taking over a folder that is there. */
	readonly createProject: (name: string) => Promise<ProjectCreateNewResult>;
	/** Skills for the composer's picker; `cwd` is a known project, or undefined for global ones. */
	readonly listSkills: (cwd: string | undefined) => Promise<readonly RemoteSkillOption[]>;
	readonly conversationCwd: string;
	readonly conversationLabel: string;
	readonly isConversationCwd: (cwd: string) => boolean;
	readonly emit: (name: RemoteEventName, payload?: unknown, sessionId?: string) => Promise<void>;
	/** Sends one event to one phone; its journal records it for that phone only. */
	readonly emitTo: (
		deviceId: string,
		name: RemoteEventName,
		payload?: unknown,
		sessionId?: string,
	) => Promise<unknown>;
	readonly deviceStatus: () => RemoteDeviceStatus;
	readonly saveUpload: RemoteUploadWriter;
	/** Lists and reads files for the phone, relative to a session's working directory (ADR-0139). */
	readonly files: Pick<RemoteFiles, "list" | "stat" | "read">;
	/** Rename and delete exactly as the sidebar does, cleanup included. */
	readonly sessionCommands: Pick<DesktopSessionCommands, "rename" | "delete">;
	readonly pins: RemoteMirrorPins;
	/** Sessions were created, renamed or deleted on the desktop. */
	readonly onCatalogChanged?: (listener: () => void) => () => void;
	/** Desktop workspaces (ADR-0155); absent where the phone should see none. */
	readonly spaces?: RemoteMirrorSpaces;
	/** Desktop archived sessions; absent where there are none. */
	readonly archives?: RemoteMirrorArchives;
	/** Which sessions run in a Git worktree; absent where there are none. */
	readonly worktrees?: RemoteMirrorWorktrees;
	readonly hardware?: () => { cpu?: string; ram?: string };
	/** Plugin actions offered to phones (`action.run`); absent where the App Action system is not up. */
	readonly actions?: RemoteActionHost;
	/** Plugin tool-call views for phones (ADR-0173); absent where the plugin runtime is not up. */
	readonly pluginViews?: Pick<RemotePluginViewsHost, "snapshot" | "asset" | "call" | "onChanged">;
	/** Desktop swarm backend; absent where the session runs no swarm. */
	readonly swarm?: RemoteSwarmHost;
	/** Streamed text is batched at this interval so a long answer costs tens of frames, not thousands. */
	readonly coalesceMs?: number;
	/** A swarm's view is pushed at most once per this window; each push is the whole view. */
	readonly swarmCoalesceMs?: number;
	readonly listRefreshMs?: number;
	readonly now?: () => number;
}

export interface RemoteMirrorWorktrees {
	/** Undefined for a session that runs in its project directory. */
	readonly label: (sessionCwd: string) => RemoteSessionWorktree | undefined;
	/** A worktree was created, removed or had its branch renamed. */
	readonly onChanged?: (listener: () => void) => () => void;
}

export interface RemoteMirrorSpaces {
	readonly read: () => Promise<SharedSpaceData>;
	/** Files a new conversation session under a custom workspace, as the desktop sidebar does. */
	readonly assignConversation: (sessionPath: string, spaceId: string) => Promise<void>;
	readonly assignProject: (projectPath: string, spaceId: string) => Promise<void>;
	readonly onChanged?: (listener: () => void) => () => void;
}

/** Custom workspaces as phones see them, with memberships keyed the way the desktop stores them. */
interface SpaceCatalog {
	readonly spaces: readonly RemoteSpace[];
	readonly projects: Readonly<Record<string, string>>;
	readonly conversations: Readonly<Record<string, string>>;
}

const NO_SPACES: SpaceCatalog = { spaces: [], projects: {}, conversations: {} };

interface SessionHandle {
	readonly key: string;
	path: string;
	cwd: string;
	projectCwd: string;
	projectName: string;
	sessionId?: string;
}

interface TrackedSession {
	readonly handle: SessionHandle;
	sessionId: string;
	unsubscribe: () => void;
	assistantBuffer: string;
	thinkingBuffer: string;
	pendingToolUpdates: Map<string, RemoteToolEvent>;
	flushTimer?: ReturnType<typeof setTimeout>;
	/** Text already delivered for the current turn; the assistant `done` event only sends the remainder. */
	observedText: string;
	/** Prompt text this mirror sent itself, so `agent_start` does not echo it a second time. */
	pendingUserText?: string;
	lastUserTimestamp: number;
	/** Keep tracking after the turn ends because a phone explicitly opened it. */
	pinned: boolean;
	/** The latest swarm document not yet pushed, held while a burst of changes settles. */
	pendingSwarm?: { readonly session: SwarmSessionDocument | null };
	swarmTimer?: ReturnType<typeof setTimeout>;
	/** The last swarm view pushed to each kind of phone, serialized, so a change it cannot see is not sent. */
	pushedSwarm: Partial<Record<SwarmReach, string>>;
	/** Swarm whose updates the phone is watching, and the subscription that receives them. */
	swarmWatchedId?: string;
	unsubscribeSwarm?: () => void;
}

interface PendingUpload {
	readonly sessionKey: string;
	readonly ref: PromptAttachmentRef;
	readonly at: number;
}

const log = getAppLogger("remote-mirror");
const MAX_LIST = 80;
const MAIN_SPACE = "main";
/** An upload the phone never referenced in a prompt is forgotten after this long. */
const UPLOAD_TTL_MS = 30 * 60 * 1000;
const MAX_PENDING_UPLOADS = 32;
const MAX_TITLE_LENGTH = 200;

/**
 * Presents the desktop's conversations to paired phones as a live mirror:
 * the same runtime sessions the desktop window shows, every project's
 * history, turns started from either side, and questions either side may
 * answer. It exists only while at least one phone is online; `stop()`
 * unhooks everything so an idle desktop pays nothing for it.
 */
export class DesktopRemoteMirror {
	private readonly handles = new Map<string, SessionHandle>();
	private readonly handlesByPath = new Map<string, SessionHandle>();
	private readonly tracked = new Map<string, TrackedSession>();
	private readonly uploads = new Map<string, PendingUpload>();
	private readonly unsubscribes: Array<() => void> = [];
	/** Phones that asked for `plugin.views`; released apps never do and do not know the event. */
	private readonly pluginViewDevices = new Set<string>();
	/** Phones that asked for `session.swarm`; released apps never do and do not know the event. */
	private readonly swarmDevices = new Map<string, SwarmReach>();
	private listTimer: ReturnType<typeof setTimeout> | undefined;
	private summariesCache: { at: number; sessions: RemoteSessionSummary[] } | undefined;
	private readonly coalesceMs: number;
	private readonly swarmCoalesceMs: number;
	private readonly listRefreshMs: number;
	private readonly now: () => number;
	private started = false;

	constructor(private readonly options: DesktopRemoteMirrorOptions) {
		this.coalesceMs = options.coalesceMs ?? 80;
		this.swarmCoalesceMs = options.swarmCoalesceMs ?? 400;
		this.listRefreshMs = options.listRefreshMs ?? 750;
		this.now = options.now ?? Date.now;
	}

	async start(): Promise<void> {
		if (this.started) return;
		this.started = true;
		this.unsubscribes.push(
			this.options.runtime.onRunningChanged((sessionPath, running, sessionId) => {
				void this.handleRunningChanged(sessionPath, running, sessionId);
			}),
			this.options.runtime.onSessionDisposed((sessionId) => this.releaseSession(sessionId)),
			this.options.questions.onQuestionAsked((request) => void this.handleQuestionAsked(request)),
			this.options.questions.onQuestionResolved(({ requestId, sessionId }) => {
				void this.handleQuestionResolved(requestId, sessionId);
			}),
			// Pins, archives, renames and deletes made on the desktop reach the phone's list too.
			this.options.pins.onChanged(() => this.scheduleListRefresh()),
			this.options.archives?.onChanged(() => this.scheduleListRefresh()) ?? (() => undefined),
			this.options.onCatalogChanged?.(() => this.scheduleListRefresh()) ?? (() => undefined),
			this.options.spaces?.onChanged?.(() => this.scheduleListRefresh()) ?? (() => undefined),
			this.options.worktrees?.onChanged?.(() => this.scheduleListRefresh()) ?? (() => undefined),
			this.options.pluginViews?.onChanged(() => void this.emitPluginViews()) ?? (() => undefined),
		);
		// Turns already in flight when the first phone arrives must be visible
		// too: open them (the runtime dedupes by path) and subscribe.
		for (const path of this.options.runtime.getRunningSessionPaths()) {
			try {
				const handle = await this.handleForPath(path);
				if (handle) await this.ensureOpen(handle, false);
			} catch (error) {
				log.debug("remote mirror could not attach to a running session", { error: describe(error) });
			}
		}
	}

	stop(): void {
		if (!this.started) return;
		this.started = false;
		for (const unsubscribe of this.unsubscribes.splice(0)) unsubscribe();
		for (const tracked of this.tracked.values()) this.untrack(tracked, false);
		this.tracked.clear();
		if (this.listTimer) clearTimeout(this.listTimer);
		this.listTimer = undefined;
		this.summariesCache = undefined;
		this.pluginViewDevices.clear();
		this.swarmDevices.clear();
	}

	/** A phone went offline; it asks for the plugin views and swarms again when it comes back. */
	forgetDevice(deviceId: string): void {
		this.pluginViewDevices.delete(deviceId);
		this.swarmDevices.delete(deviceId);
	}

	async handleRequest(request: RemoteRequest, deviceId?: string): Promise<unknown> {
		switch (request.method) {
			case "project.list":
				return await this.listProjects();
			case "project.create": {
				const payload = asRecord(request.payload);
				if (typeof payload.name !== "string") {
					throw new RemoteOperationError("invalid_frame", "project name is required");
				}
				return await this.createProject(
					payload.name,
					typeof payload.spaceId === "string" ? payload.spaceId : undefined,
				);
			}
			case "session.list": {
				const payload = asRecord(request.payload);
				const projectCwd = typeof payload.projectCwd === "string" ? payload.projectCwd : undefined;
				const limit = typeof payload.limit === "number" ? Math.max(1, Math.min(MAX_LIST, payload.limit)) : MAX_LIST;
				const sessions = await this.listSessions();
				return { sessions: sessions.filter((s) => !projectCwd || s.projectCwd === projectCwd).slice(0, limit) };
			}
			case "session.create": {
				const payload = asRecord(request.payload);
				const projectCwd =
					typeof payload.projectCwd === "string" && payload.projectCwd ? payload.projectCwd : undefined;
				const spaceId = typeof payload.spaceId === "string" ? payload.spaceId : undefined;
				return { session: await this.createSession(projectCwd, spaceId) };
			}
			case "session.open": {
				const handle = this.requireHandle(request.sessionId);
				await this.ensureOpen(handle, true);
				return { session: await this.summaryFor(handle), state: this.stateFor(handle) };
			}
			case "session.history": {
				const handle = this.requireHandle(request.sessionId);
				const page = pageTranscript(await this.historyFor(handle), asRecord(request.payload));
				return { entries: page.entries, hasMore: page.hasMore, state: this.stateFor(handle) };
			}
			case "session.prompt": {
				const handle = this.requireHandle(request.sessionId);
				const payload = asRecord(request.payload);
				const text = typeof payload.text === "string" ? payload.text : "";
				if (!text.trim()) throw new RemoteOperationError("invalid_frame", "prompt text is required");
				const prepared = prepareRemotePrompt(text);
				await this.prompt(handle, text, prepared, payload.attachments);
				return { accepted: true };
			}
			case "session.upload": {
				const handle = this.requireHandle(request.sessionId);
				return { uploadId: await this.upload(handle, asRecord(request.payload)) };
			}
			case "model.list": {
				const handle = this.requireHandle(request.sessionId);
				const tracked = await this.ensureOpen(handle, false);
				return { models: this.modelOptions(tracked.sessionId) };
			}
			case "skill.list":
				return { skills: await this.options.listSkills(await this.skillScope(request.payload)) };
			case "session.configure": {
				const handle = this.requireHandle(request.sessionId);
				const tracked = await this.ensureOpen(handle, true);
				await this.configure(tracked.sessionId, asRecord(request.payload));
				const state = this.stateFor(handle);
				await this.emitState(handle.key, state);
				return { state };
			}
			case "session.rename": {
				const handle = this.requireHandle(request.sessionId);
				const payload = asRecord(request.payload);
				const title = typeof payload.title === "string" ? payload.title.trim().slice(0, MAX_TITLE_LENGTH) : "";
				if (!title) throw new RemoteOperationError("invalid_frame", "title is required");
				await this.options.sessionCommands.rename(handle.path, title);
				return { session: await this.summaryFor(handle) };
			}
			case "session.pin": {
				const handle = this.requireHandle(request.sessionId);
				this.options.pins.set(handle.path, asRecord(request.payload).pinned === true);
				return { session: await this.summaryFor(handle) };
			}
			case "session.delete": {
				const handle = this.requireHandle(request.sessionId);
				if (this.isRunning(handle)) {
					throw new RemoteOperationError("busy", "Finish or stop the current turn before deleting", true);
				}
				await this.options.sessionCommands.delete(handle.path);
				this.forget(handle);
				this.scheduleListRefresh();
				return { deleted: true };
			}
			case "session.respond": {
				this.requireHandle(request.sessionId);
				const payload = asRecord(request.payload);
				const requestId = typeof payload.requestId === "string" ? payload.requestId : "";
				if (!requestId) throw new RemoteOperationError("invalid_frame", "question requestId is required");
				const result = readQuestionResult(payload);
				if (!this.options.questions.answer(requestId, result)) {
					throw new RemoteOperationError("not_found", "Question request is no longer pending");
				}
				return { responded: true };
			}
			case "session.abort": {
				const handle = this.requireHandle(request.sessionId);
				const sessionId = handle.sessionId;
				// The same stop as the desktop's button: subagents, workflows and a swarm stop with the turn.
				if (sessionId) {
					await Promise.allSettled([
						this.options.runtime.abort(sessionId),
						stopSessionBackgroundWork(this.options.runtime as unknown as RuntimeHost, sessionId),
						this.options.swarm?.pauseIfRunningForCoordinator?.(sessionId) ?? Promise.resolve(),
					]);
				}
				return { aborted: true };
			}
			case "session.resume":
				return { resumed: true };
			case "diagnostics.snapshot":
				return this.diagnostics();
			case "file.list":
				return await this.options.files.list(this.requireHandle(request.sessionId).cwd, request.payload);
			case "file.stat":
				return await this.options.files.stat(this.requireHandle(request.sessionId).cwd, request.payload);
			case "file.read":
				return await this.options.files.read(this.requireHandle(request.sessionId).cwd, request.payload);
			case "tool.result": {
				const handle = this.requireHandle(request.sessionId);
				const toolCallId = asRecord(request.payload).toolCallId;
				if (typeof toolCallId !== "string" || !toolCallId) {
					throw new RemoteOperationError("invalid_frame", "toolCallId is required");
				}
				return findToolResult(await this.readHistory(handle), toolCallId);
			}
			case "action.run":
				if (!this.options.actions) throw new RemoteOperationError("not_found", "Action is not offered to phones");
				return runRemoteAction(this.options.actions, request.payload);
			case "plugin.views": {
				const snapshot = await this.requirePluginViews().snapshot();
				if (deviceId) this.pluginViewDevices.add(deviceId);
				return snapshot;
			}
			case "plugin.asset":
				return await this.requirePluginViews().asset(request.payload);
			case "plugin.call":
				return await this.requirePluginViews().call(request.payload);
			case "session.swarm": {
				const handle = this.requireHandle(request.sessionId);
				const tracked = await this.ensureOpen(handle, true);
				const reach: SwarmReach = asRecord(request.payload).detail === true ? "panel" : "card";
				if (deviceId) this.swarmDevices.set(deviceId, reach);
				const session = this.bindSwarm(tracked, false);
				return { swarm: this.swarmViewFor(tracked, session, reach) };
			}
			case "swarm.board":
				return await readSwarmBoard(
					this.options.swarm,
					await this.openSessionId(request.sessionId),
					asRecord(request.payload),
				);
			case "swarm.earlier":
				return await readEarlierSwarm(
					this.options.swarm,
					await this.openSessionId(request.sessionId),
					asRecord(request.payload),
				);
			case "swarm.record":
				return await readSwarmRecord(
					this.options.swarm,
					this.options.runtime,
					await this.openSessionId(request.sessionId),
					asRecord(request.payload),
				);
			case "swarm.action":
				return await runSwarmAction(
					this.options.swarm,
					await this.openSessionId(request.sessionId),
					asRecord(request.payload),
				);
			case "tool.call": {
				const handle = this.requireHandle(request.sessionId);
				const toolCallId = asRecord(request.payload).toolCallId;
				if (typeof toolCallId !== "string" || !toolCallId) {
					throw new RemoteOperationError("invalid_frame", "toolCallId is required");
				}
				return findToolCall(await this.readHistory(handle), toolCallId);
			}
		}
	}

	private requirePluginViews(): NonNullable<DesktopRemoteMirrorOptions["pluginViews"]> {
		if (!this.options.pluginViews) throw new RemoteOperationError("not_found", "Plugin views are not available");
		return this.options.pluginViews;
	}

	/** The runtime session behind the phone's key, opened if it is not yet. */
	private async openSessionId(key: string | undefined): Promise<string> {
		return (await this.ensureOpen(this.requireHandle(key), true)).sessionId;
	}

	/** Finds the coordinator session's current swarm and keeps one subscription on its updates. */
	private bindSwarm(tracked: TrackedSession, announce: boolean): SwarmSessionDocument | undefined {
		const host = this.options.swarm;
		if (!host) return undefined;
		let session: SwarmSessionDocument | undefined;
		try {
			session = host.findByCoordinator(tracked.sessionId);
		} catch {
			session = undefined;
		}
		const watchedId = session?.id;
		if (watchedId !== tracked.swarmWatchedId) {
			tracked.unsubscribeSwarm?.();
			tracked.unsubscribeSwarm = undefined;
			tracked.swarmWatchedId = watchedId;
			if (watchedId) {
				try {
					tracked.unsubscribeSwarm = host.subscribe(watchedId, (next) => {
						if (tracked.swarmWatchedId === watchedId) this.queueSwarm(tracked, next);
					});
				} catch {
					tracked.unsubscribeSwarm = undefined;
				}
			}
			if (announce) this.queueSwarm(tracked, session ?? null);
		}
		return session;
	}

	private swarmViewFor(
		tracked: TrackedSession,
		session: SwarmSessionDocument | null | undefined,
		reach: SwarmReach,
	): RemoteSwarmView | null {
		if (!session) return null;
		if (reach === "card") return toRemoteSwarm(session);
		const host = this.options.swarm;
		return toRemoteSwarmDetail(session, host ? earlierSwarmsOf(host, tracked.sessionId, session) : []);
	}

	/** A swarm pushes its whole view on every change; the phone gets the latest one per window. */
	private queueSwarm(tracked: TrackedSession, session: SwarmSessionDocument | null): void {
		if (this.swarmDevices.size === 0) return;
		tracked.pendingSwarm = { session };
		if (tracked.swarmTimer) return;
		tracked.swarmTimer = setTimeout(() => {
			tracked.swarmTimer = undefined;
			const pending = tracked.pendingSwarm;
			tracked.pendingSwarm = undefined;
			if (pending) void this.pushSwarm(tracked, pending.session);
		}, this.swarmCoalesceMs);
	}

	private async pushSwarm(tracked: TrackedSession, session: SwarmSessionDocument | null): Promise<void> {
		const devices = [...this.swarmDevices];
		for (const reach of ["card", "panel"] as const) {
			const targets = devices.filter(([, wanted]) => wanted === reach);
			if (targets.length === 0) continue;
			const update = { swarm: this.swarmViewFor(tracked, session, reach) };
			const serialized = JSON.stringify(update);
			if (serialized === tracked.pushedSwarm[reach]) continue;
			tracked.pushedSwarm[reach] = serialized;
			for (const [deviceId] of targets) {
				try {
					await this.options.emitTo(deviceId, "session.swarm", update, tracked.handle.key);
				} catch (error) {
					log.debug("remote swarm push failed", { error: describe(error) });
				}
			}
		}
	}

	private async emitPluginViews(): Promise<void> {
		if (this.pluginViewDevices.size === 0) return;
		try {
			const snapshot = await this.requirePluginViews().snapshot();
			for (const deviceId of [...this.pluginViewDevices]) {
				await this.options.emitTo(deviceId, "plugin.views", snapshot);
			}
		} catch (error) {
			log.debug("remote plugin views push failed", { error: describe(error) });
		}
	}

	diagnostics(): RemoteDiagnosticsSnapshot {
		return {
			...this.options.deviceStatus(),
			liveSessionCount: this.tracked.size,
			...(this.options.hardware?.() ?? {}),
		};
	}

	// ---- catalog ----

	/**
	 * The phone names a project by its cwd. Only the desktop's own projects may
	 * scope the lookup, so a phone cannot make the desktop scan arbitrary paths;
	 * anything else, the conversation root included, gets global skills.
	 */
	private async skillScope(payload: unknown): Promise<string | undefined> {
		const cwd = asRecord(payload).cwd;
		if (typeof cwd !== "string" || !cwd.trim()) return undefined;
		const projects = await this.options.listProjects();
		return projects.some((project) => project.cwd === cwd) ? cwd : undefined;
	}

	/** Never throws: a broken workspace file must not take the project list down with it. */
	private async loadSpaces(): Promise<SpaceCatalog> {
		if (!this.options.spaces) return NO_SPACES;
		try {
			const data = await this.options.spaces.read();
			const spaces = data.spaces.flatMap((space): RemoteSpace[] =>
				(space.icon.kind === "solar" || space.icon.kind === "emoji") && space.id !== MAIN_SPACE
					? [{ id: space.id, name: space.name, icon: { kind: space.icon.kind, value: space.icon.value } }]
					: [],
			);
			return spaces.length === 0
				? NO_SPACES
				: { spaces, projects: data.projects, conversations: data.conversations };
		} catch (error) {
			log.debug("remote mirror could not read workspaces", { error: describe(error) });
			return NO_SPACES;
		}
	}

	/** The custom workspace a membership names, or undefined for main and for ids that no longer exist. */
	private spaceIdOf(catalog: SpaceCatalog, membership: string | undefined): string | undefined {
		return membership !== undefined && catalog.spaces.some((space) => space.id === membership)
			? membership
			: undefined;
	}

	/** A conversation's own membership, or its project's. */
	private spaceIdFor(catalog: SpaceCatalog, handle: SessionHandle): string | undefined {
		const membership =
			handle.projectCwd === this.options.conversationCwd
				? catalog.conversations[handle.path]
				: catalog.projects[handle.projectCwd];
		return this.spaceIdOf(catalog, membership);
	}

	private async listProjects(): Promise<{ projects: RemoteProjectSummary[]; spaces?: RemoteSpace[] }> {
		const projects = await this.options.listProjects();
		const sessions = await this.listSessions();
		const catalog = await this.loadSpaces();
		const count = (cwd: string): number => sessions.filter((session) => session.projectCwd === cwd).length;
		const rows: RemoteProjectSummary[] = [
			{
				cwd: this.options.conversationCwd,
				name: this.options.conversationLabel,
				kind: "conversation",
				sessionCount: count(this.options.conversationCwd),
			},
			...projects.map((project) => {
				const spaceId = this.spaceIdOf(catalog, catalog.projects[project.cwd]);
				return {
					cwd: project.cwd,
					name: project.name,
					kind: "project" as const,
					sessionCount: count(project.cwd),
					...(spaceId ? { spaceId } : {}),
				};
			}),
		];
		return catalog.spaces.length > 0 ? { projects: rows, spaces: [...catalog.spaces] } : { projects: rows };
	}

	private async listSessions(): Promise<RemoteSessionSummary[]> {
		const cached = this.summariesCache;
		if (cached && this.now() - cached.at < 1_500) return cached.sessions;
		const projects = await this.options.listProjects();
		const roots: RemoteMirrorProject[] = [
			{ cwd: this.options.conversationCwd, name: this.options.conversationLabel },
			...projects,
		];
		const running = new Set(this.options.runtime.getRunningSessionPaths());
		const waiting = this.pendingQuestionPaths();
		const pins = this.options.pins.list();
		const archives = this.options.archives?.list();
		const catalog = await this.loadSpaces();
		const summaries: RemoteSessionSummary[] = [];
		for (const root of roots) {
			let entries: DesktopSessionHistoryInfo[];
			try {
				entries = await this.options.conversations.listSessions(root.cwd);
			} catch (error) {
				log.debug("remote mirror could not list a project", { error: describe(error) });
				continue;
			}
			for (const entry of entries) {
				if (!entry.access.readHistory) continue;
				if (archives?.has(entry.path)) continue;
				const handle = this.registerHandle(entry.path, entry.cwd, root);
				summaries.push(
					this.summarize(handle, entry, running, waiting, pins.get(entry.path), this.spaceIdFor(catalog, handle)),
				);
			}
		}
		summaries.sort((a, b) => b.updatedAt - a.updatedAt);
		// Pinned sessions stay listed however old they are; the phone keeps them on top.
		const sessions = summaries.filter((session, index) => index < MAX_LIST || session.pinnedAt !== undefined);
		this.summariesCache = { at: this.now(), sessions };
		return sessions;
	}

	private summarize(
		handle: SessionHandle,
		entry: DesktopSessionHistoryInfo,
		running: Set<string>,
		waiting: Set<string>,
		pinnedAt: number | undefined,
		spaceId: string | undefined,
	): RemoteSessionSummary {
		const tracked = handle.sessionId ? this.tracked.get(handle.sessionId) : undefined;
		const worktree = this.options.worktrees?.label(handle.cwd);
		return {
			id: handle.key,
			projectCwd: handle.projectCwd,
			projectName: handle.projectName,
			title: (entry.name ?? entry.firstMessage ?? "").trim(),
			preview: entry.lastMessagePreview,
			updatedAt: entry.modifiedAt,
			status: waiting.has(handle.path) ? "waiting_input" : running.has(handle.path) ? "running" : "idle",
			live: tracked !== undefined || running.has(handle.path),
			...(pinnedAt === undefined ? {} : { pinnedAt }),
			...(spaceId ? { spaceId } : {}),
			...(worktree ? { worktree } : {}),
		};
	}

	private async summaryFor(handle: SessionHandle): Promise<RemoteSessionSummary> {
		this.summariesCache = undefined;
		const sessions = await this.listSessions();
		const found = sessions.find((session) => session.id === handle.key);
		if (found) return found;
		const state = this.stateFor(handle);
		const spaceId = this.spaceIdFor(await this.loadSpaces(), handle);
		const worktree = this.options.worktrees?.label(handle.cwd);
		return {
			id: handle.key,
			projectCwd: handle.projectCwd,
			projectName: handle.projectName,
			title: "",
			updatedAt: this.now(),
			status: state.status,
			live: handle.sessionId !== undefined,
			...(spaceId ? { spaceId } : {}),
			...(worktree ? { worktree } : {}),
		};
	}

	private registerHandle(path: string, cwd: string, root: RemoteMirrorProject): SessionHandle {
		const existing = this.handlesByPath.get(path);
		if (existing) {
			existing.cwd = cwd;
			existing.projectCwd = root.cwd;
			existing.projectName = root.name;
			return existing;
		}
		const handle: SessionHandle = {
			key: keyForPath(path),
			path,
			cwd,
			projectCwd: root.cwd,
			projectName: root.name,
		};
		this.handles.set(handle.key, handle);
		this.handlesByPath.set(path, handle);
		return handle;
	}

	private async handleForPath(path: string): Promise<SessionHandle | undefined> {
		const known = this.handlesByPath.get(path);
		if (known) return known;
		this.summariesCache = undefined;
		await this.listSessions();
		return this.handlesByPath.get(path);
	}

	private isRunning(handle: SessionHandle): boolean {
		if (this.options.runtime.getRunningSessionPaths().includes(handle.path)) return true;
		return handle.sessionId !== undefined && this.options.runtime.getState(handle.sessionId).isStreaming;
	}

	/** Drops everything the mirror kept for a session that no longer exists. */
	private forget(handle: SessionHandle): void {
		const tracked = handle.sessionId ? this.tracked.get(handle.sessionId) : undefined;
		if (tracked) this.untrack(tracked, true);
		this.handles.delete(handle.key);
		this.handlesByPath.delete(handle.path);
		for (const [id, upload] of this.uploads) if (upload.sessionKey === handle.key) this.uploads.delete(id);
		this.summariesCache = undefined;
	}

	private requireHandle(key: string | undefined): SessionHandle {
		const handle = key ? this.handles.get(key) : undefined;
		if (!handle) throw new RemoteOperationError("not_found", "Desktop session was not found");
		return handle;
	}

	// ---- live sessions ----

	private async createSession(
		projectCwd: string | undefined,
		spaceId: string | undefined,
	): Promise<RemoteSessionSummary> {
		const cwd = projectCwd ?? this.options.conversationCwd;
		const projects = await this.options.listProjects();
		const root =
			cwd === this.options.conversationCwd || this.options.isConversationCwd(cwd)
				? { cwd: this.options.conversationCwd, name: this.options.conversationLabel }
				: projects.find((project) => project.cwd === cwd);
		if (!root) throw new RemoteOperationError("not_found", "Project is not open on the desktop");
		const session = await this.options.conversations.createSession(
			{ cwd },
			root.cwd === this.options.conversationCwd ? "conversation" : "other",
			"interactive",
		);
		if (root.cwd === this.options.conversationCwd) {
			await this.assignToSpace(spaceId, (spaces, id) => spaces.assignConversation(session.sessionPath, id));
		}
		const handle = this.registerHandle(session.sessionPath, session.cwd, root);
		this.adopt(handle, session, true);
		this.scheduleListRefresh();
		return await this.summaryFor(handle);
	}

	private async createProject(name: string, spaceId: string | undefined): Promise<RemoteProjectCreateResult> {
		const result = await this.options.createProject(name);
		if (result.status !== "created") return { status: result.status };
		const { path, name: projectName } = result.project;
		const assigned = await this.assignToSpace(spaceId, (spaces, id) => spaces.assignProject(path, id));
		this.scheduleListRefresh();
		return {
			status: "created",
			project: {
				cwd: path,
				name: projectName?.trim() || name.trim(),
				kind: "project",
				sessionCount: 0,
				...(assigned ? { spaceId: assigned } : {}),
			},
		};
	}

	/**
	 * Files what a phone created under the workspace it chose and returns that workspace; unknown
	 * ids and main are ignored. A failure leaves it in main rather than failing what was created.
	 */
	private async assignToSpace(
		spaceId: string | undefined,
		assign: (spaces: RemoteMirrorSpaces, spaceId: string) => Promise<void>,
	): Promise<string | undefined> {
		if (!spaceId || spaceId === MAIN_SPACE || !this.options.spaces) return undefined;
		const catalog = await this.loadSpaces();
		if (!this.spaceIdOf(catalog, spaceId)) return undefined;
		try {
			await assign(this.options.spaces, spaceId);
			return spaceId;
		} catch (error) {
			log.warn("remote mirror could not file a new item under its workspace", { error: describe(error) });
			return undefined;
		}
	}

	private async ensureOpen(handle: SessionHandle, pinned: boolean): Promise<TrackedSession> {
		const current = handle.sessionId ? this.tracked.get(handle.sessionId) : undefined;
		if (current) {
			if (pinned) current.pinned = true;
			return current;
		}
		const session = await this.options.conversations.openSession(handle.path, undefined, "interactive");
		return this.adopt(handle, session, pinned);
	}

	private adopt(handle: SessionHandle, session: DesktopConversationSession, pinned: boolean): TrackedSession {
		handle.sessionId = session.sessionId;
		const existing = this.tracked.get(session.sessionId);
		if (existing) {
			if (pinned) existing.pinned = true;
			return existing;
		}
		const tracked: TrackedSession = {
			handle,
			sessionId: session.sessionId,
			unsubscribe: () => undefined,
			assistantBuffer: "",
			thinkingBuffer: "",
			pendingToolUpdates: new Map(),
			pushedSwarm: {},
			observedText: "",
			lastUserTimestamp: lastUserTimestamp(this.options.runtime.getMessages(session.sessionId)),
			pinned,
		};
		tracked.unsubscribe = this.options.runtime.subscribe(session.sessionId, (event) =>
			this.handleRuntimeEvent(tracked, event),
		);
		this.tracked.set(session.sessionId, tracked);
		return tracked;
	}

	/** The desktop closed an idle session; the phone keeps its key, and its next request opens the file again. */
	private releaseSession(sessionId: string): void {
		const tracked = this.tracked.get(sessionId);
		if (tracked) this.untrack(tracked, true);
		for (const handle of this.handles.values()) {
			if (handle.sessionId === sessionId) handle.sessionId = undefined;
		}
	}

	private untrack(tracked: TrackedSession, forget: boolean): void {
		if (tracked.flushTimer) clearTimeout(tracked.flushTimer);
		tracked.flushTimer = undefined;
		if (tracked.swarmTimer) clearTimeout(tracked.swarmTimer);
		tracked.swarmTimer = undefined;
		tracked.pendingSwarm = undefined;
		tracked.unsubscribeSwarm?.();
		tracked.unsubscribeSwarm = undefined;
		tracked.pendingToolUpdates.clear();
		tracked.unsubscribe();
		if (forget) this.tracked.delete(tracked.sessionId);
	}

	// ---- uploads & settings ----

	private async upload(handle: SessionHandle, payload: Record<string, unknown>): Promise<string> {
		const kind = payload.kind === "image" || payload.kind === "file" ? payload.kind : undefined;
		const name = typeof payload.name === "string" ? payload.name : "";
		const mimeType = typeof payload.mimeType === "string" ? payload.mimeType : "application/octet-stream";
		const data = typeof payload.data === "string" ? payload.data : "";
		if (!kind || !data) throw new RemoteOperationError("invalid_frame", "upload kind and data are required");
		const bytes = Buffer.from(data, "base64");
		if (bytes.byteLength === 0 || bytes.byteLength > REMOTE_MAX_UPLOAD_BYTES) {
			throw new RemoteOperationError("invalid_frame", "upload is empty or too large");
		}
		const path = await this.options.saveUpload(handle.key, { kind, name, mimeType, bytes });
		this.dropStaleUploads();
		const uploadId = randomUUID();
		this.uploads.set(uploadId, { sessionKey: handle.key, ref: { kind, path }, at: this.now() });
		return uploadId;
	}

	/** Resolves a prompt's upload ids; each id is used once and only for the session it was uploaded to. */
	private takeUploads(handle: SessionHandle, value: unknown): PromptAttachmentRef[] {
		if (value === undefined) return [];
		if (!Array.isArray(value)) throw new RemoteOperationError("invalid_frame", "attachments must be upload ids");
		const refs: PromptAttachmentRef[] = [];
		for (const id of value) {
			const upload = typeof id === "string" ? this.uploads.get(id) : undefined;
			if (!upload || upload.sessionKey !== handle.key) {
				throw new RemoteOperationError("not_found", "Attachment upload is unknown or expired");
			}
			refs.push(upload.ref);
		}
		for (const id of value) this.uploads.delete(id as string);
		return refs;
	}

	private dropStaleUploads(): void {
		const cutoff = this.now() - UPLOAD_TTL_MS;
		for (const [id, upload] of this.uploads) {
			if (upload.at < cutoff || this.uploads.size >= MAX_PENDING_UPLOADS) this.uploads.delete(id);
		}
	}

	private modelOptions(sessionId: string): RemoteModelOption[] {
		return this.options.runtime.readSessionAvailableModels(sessionId).map((model) => {
			const preset = getModelReasoningPreset(model);
			// Same menu as the desktop: "off" (or the model's own "none") comes first.
			const levels = preset
				? preset.levels.includes("none")
					? ["none", ...preset.levels.filter((level) => level !== "none" && level !== "off")]
					: ["off", ...preset.levels.filter((level) => level !== "off")]
				: [];
			return {
				key: `${model.provider}/${model.id}`,
				name: model.name || model.id,
				provider: model.provider,
				thinkingLevels: levels,
				defaultThinkingLevel: preset?.default,
				supportsImage: model.input.includes("image"),
			};
		});
	}

	private async configure(sessionId: string, payload: Record<string, unknown>): Promise<void> {
		const patch: SettingsPatch = {};
		if (typeof payload.modelKey === "string" && payload.modelKey) {
			const known = this.modelOptions(sessionId).some((model) => model.key === payload.modelKey);
			if (!known) throw new RemoteOperationError("not_found", "Model is not available on the desktop");
			patch.modelKey = payload.modelKey;
		}
		if (typeof payload.thinkingLevel === "string" && payload.thinkingLevel) {
			patch.thinkingLevel = payload.thinkingLevel;
		}
		if (!patch.modelKey && !patch.thinkingLevel) {
			throw new RemoteOperationError("invalid_frame", "modelKey or thinkingLevel is required");
		}
		if (this.options.runtime.getState(sessionId).isStreaming) {
			throw new RemoteOperationError("busy", "Finish or stop the current turn before switching", true);
		}
		await this.options.runtime.updateSettings(sessionId, patch);
	}

	/**
	 * `text` is what the phone typed and is echoed as is; the runtime gets `prepared`.
	 */
	private async prompt(
		handle: SessionHandle,
		text: string,
		prepared: PromptRequest,
		uploadIds: unknown,
	): Promise<void> {
		const tracked = await this.ensureOpen(handle, true);
		if (this.options.runtime.getState(tracked.sessionId).isStreaming) {
			throw new RemoteOperationError("busy", "Desktop session is already processing a turn", true);
		}
		// Only now: a prompt refused above must leave its uploads for the retry.
		const attachments = this.takeUploads(handle, uploadIds);
		tracked.pendingUserText = prepared.text;
		const at = this.now();
		await this.emitMessage(handle.key, { kind: "user", text, at });
		await this.emitState(handle.key, { status: "running" });
		void this.options.conversations
			.promptInteractiveSession(
				tracked.sessionId,
				attachments.length > 0 ? { ...prepared, attachments } : prepared,
				handle.cwd,
			)
			.catch(async (error: unknown) => {
				log.warn("remote prompt failed", { error: describe(error) });
				await this.emitState(handle.key, {
					status: "error",
					error: { code: "turn_failed", message: safeErrorMessage(error) },
				});
			});
	}

	private async handleRunningChanged(sessionPath: string, running: boolean, sessionId?: string): Promise<void> {
		if (!this.started) return;
		this.scheduleListRefresh();
		if (!running) {
			const tracked = sessionId ? this.tracked.get(sessionId) : undefined;
			if (!tracked || tracked.pinned) return;
			// The runtime announces this just before it hands out the turn's last event; letting go
			// now would keep the end, and any text still buffered, from the phone.
			await Promise.resolve();
			// A phone may have opened the session, or another turn begun, in between.
			if (tracked.pinned || this.tracked.get(tracked.sessionId) !== tracked) return;
			if (this.options.runtime.getRunningSessionPaths().includes(sessionPath)) return;
			this.untrack(tracked, true);
			return;
		}
		try {
			const handle = await this.handleForPath(sessionPath);
			if (!handle) return;
			if (sessionId && !this.tracked.has(sessionId)) {
				handle.sessionId = sessionId;
				const tracked = this.adopt(
					handle,
					{ sessionId, sessionPath, cwd: handle.cwd, listCwd: handle.projectCwd, source: "interactive" },
					false,
				);
				// "Running" is reported once the turn has begun, so the user's message
				// is already in history and `agent_start` may have fired before we
				// subscribed. Announce the turn now instead of waiting for it.
				tracked.lastUserTimestamp = previousUserTimestamp(this.options.runtime.getMessages(sessionId));
				this.emitDesktopUserMessage(tracked);
				void this.emitState(handle.key, { status: "running", ...this.modelFor(sessionId) });
			} else if (!sessionId) {
				await this.ensureOpen(handle, false);
			}
		} catch (error) {
			log.debug("remote mirror could not follow a running session", { error: describe(error) });
		}
	}

	private handleRuntimeEvent(tracked: TrackedSession, event: SessionEvent): void {
		const key = tracked.handle.key;
		// A swarm is created during a coordinator turn; its first event lets the mirror pick up and watch it.
		if (this.swarmDevices.size > 0 && event.channel !== "assistant" && isSwarmCheckEvent(event)) {
			this.bindSwarm(tracked, true);
		}
		if (event.channel === "assistant") {
			if (event.type === "text_delta") {
				this.bufferDelta(tracked, "assistant", event.delta);
				return;
			}
			if (event.type === "thinking_delta") {
				this.bufferDelta(tracked, "thinking", event.delta);
				return;
			}
			if (event.type === "toolcall_start" || event.type === "toolcall_delta" || event.type === "toolcall_end") {
				const call = event.partial.content[event.contentIndex];
				if (call?.type !== "toolCall") return;
				const toolEvent: RemoteToolEvent = {
					toolCallId: call.id,
					toolName: call.name,
					phase: "generating",
					...(event.type === "toolcall_start" ? {} : { args: preview(call.arguments) }),
				};
				if (event.type === "toolcall_delta") {
					this.bufferToolUpdate(tracked, toolEvent);
					return;
				}
				if (event.type === "toolcall_end") {
					tracked.pendingToolUpdates.delete(toolUpdateKey(call.id, "generating"));
				}
				this.flush(tracked);
				void this.emitTool(key, toolEvent);
				return;
			}
			if (event.type === "done" || event.type === "error") {
				const message = event.type === "done" ? event.message : event.error;
				const text = textOf(message.content);
				const missing =
					tracked.observedText && text.startsWith(tracked.observedText)
						? text.slice(tracked.observedText.length)
						: text;
				if (missing) this.bufferDelta(tracked, "assistant", missing);
				this.flush(tracked);
			}
			return;
		}
		switch (event.type) {
			case "tool.start":
				this.flush(tracked);
				void this.emitTool(key, {
					toolCallId: event.toolCallId,
					toolName: event.toolName,
					phase: "started",
					args: preview(event.args),
				});
				return;
			case "tool.update":
				this.bufferToolUpdate(tracked, {
					toolCallId: event.toolCallId,
					toolName: event.toolName,
					phase: "updated",
					result: preview(event.partialResult),
				});
				return;
			case "tool.phase":
				this.flush(tracked);
				void this.emitTool(key, {
					toolCallId: event.toolCallId,
					toolName: event.toolName,
					phase: "phase",
					label: event.label,
				});
				return;
			case "tool.end":
				tracked.pendingToolUpdates.delete(toolUpdateKey(event.toolCallId, "updated"));
				this.flush(tracked);
				void this.emitTool(key, {
					toolCallId: event.toolCallId,
					toolName: event.toolName,
					phase: event.isError ? "failed" : "completed",
					result: preview(event.result),
					durationMs: event.durationMs,
				});
				return;
			case "retry.start":
				void this.emitState(key, {
					status: "running",
					detail: event.maxAttempts < 0 ? `retry ${event.attempt}` : `retry ${event.attempt}/${event.maxAttempts}`,
				});
				return;
			case "retry.end":
			case "compaction.end":
				void this.emitState(key, { status: "running" });
				return;
			case "compaction.start":
				this.flush(tracked);
				void this.emitState(key, { status: "running", detail: "compacting" });
				return;
			case "usage.update":
				if (typeof event.contextPercent === "number") {
					void this.emitState(key, { status: "running", contextPercent: event.contextPercent });
				}
				return;
			case "error":
				this.flush(tracked);
				void this.emitState(key, {
					status: "error",
					error: { code: String(event.error.code ?? "turn_failed"), message: safeErrorMessage(event.error) },
				});
				return;
			case "session.lifecycle":
				this.handleLifecycle(tracked, event.phase);
				return;
			case "session.path_changed":
				if (event.path && event.path !== tracked.handle.path) {
					this.handlesByPath.delete(tracked.handle.path);
					tracked.handle.path = event.path;
					this.handlesByPath.set(event.path, tracked.handle);
				}
				return;
			default:
				return;
		}
	}

	private handleLifecycle(tracked: TrackedSession, phase: string): void {
		const key = tracked.handle.key;
		switch (phase) {
			case "agent_start": {
				tracked.observedText = "";
				this.emitDesktopUserMessage(tracked);
				void this.emitState(key, { status: "running", ...this.modelFor(tracked.sessionId) });
				return;
			}
			case "turn_start":
				tracked.observedText = "";
				return;
			case "turn_end":
				this.flush(tracked);
				return;
			case "agent_end": {
				this.flush(tracked);
				void this.emitMessage(key, { kind: "turn_end", at: this.now() });
				void this.emitState(key, { status: "completed" });
				this.scheduleListRefresh();
				return;
			}
			case "aborted":
				this.flush(tracked);
				void this.emitMessage(key, { kind: "turn_end", at: this.now() });
				void this.emitState(key, { status: "aborted" });
				return;
			default:
				return;
		}
	}

	/** A turn started on the desktop carries a user message the phone never saw; replay it from history. */
	private emitDesktopUserMessage(tracked: TrackedSession): void {
		const messages = this.options.runtime.getMessages(tracked.sessionId);
		for (let index = messages.length - 1; index >= 0; index -= 1) {
			const message = messages[index];
			if (message?.role !== "user") continue;
			if (message.timestamp <= tracked.lastUserTimestamp) return;
			tracked.lastUserTimestamp = message.timestamp;
			const text = textOf(message.content);
			if (tracked.pendingUserText !== undefined && tracked.pendingUserText === text) {
				tracked.pendingUserText = undefined;
				return;
			}
			tracked.pendingUserText = undefined;
			void this.emitMessage(tracked.handle.key, { kind: "user", text, at: message.timestamp });
			return;
		}
	}

	private bufferDelta(tracked: TrackedSession, channel: "assistant" | "thinking", delta: string): void {
		if (!delta) return;
		if (channel === "assistant") {
			tracked.assistantBuffer += delta;
			tracked.observedText += delta;
		} else tracked.thinkingBuffer += delta;
		if (tracked.flushTimer) return;
		// The first delta after a quiet spell goes out at once so the phone shows the reply
		// starting without delay; the rest of the window is batched.
		this.flush(tracked);
		this.holdFlushWindow(tracked);
	}

	private bufferToolUpdate(tracked: TrackedSession, event: RemoteToolEvent): void {
		tracked.pendingToolUpdates.set(toolUpdateKey(event.toolCallId, event.phase), event);
		if (tracked.flushTimer) return;
		this.flush(tracked);
		this.holdFlushWindow(tracked);
	}

	private holdFlushWindow(tracked: TrackedSession): void {
		tracked.flushTimer = setTimeout(() => {
			tracked.flushTimer = undefined;
			if (!tracked.assistantBuffer && !tracked.thinkingBuffer && tracked.pendingToolUpdates.size === 0) return;
			this.flush(tracked);
			this.holdFlushWindow(tracked);
		}, this.coalesceMs);
	}

	private flush(tracked: TrackedSession): void {
		if (tracked.flushTimer) {
			clearTimeout(tracked.flushTimer);
			tracked.flushTimer = undefined;
		}
		const key = tracked.handle.key;
		if (tracked.thinkingBuffer) {
			const text = tracked.thinkingBuffer;
			tracked.thinkingBuffer = "";
			void this.emitMessage(key, { kind: "thinking_delta", text });
		}
		if (tracked.assistantBuffer) {
			const text = tracked.assistantBuffer;
			tracked.assistantBuffer = "";
			void this.emitMessage(key, { kind: "assistant_delta", text });
		}
		if (tracked.pendingToolUpdates.size > 0) {
			const updates = [...tracked.pendingToolUpdates.values()];
			tracked.pendingToolUpdates.clear();
			for (const update of updates) {
				void this.emitTool(key, update);
			}
		}
	}

	private scheduleListRefresh(): void {
		if (!this.started || this.listTimer) return;
		this.listTimer = setTimeout(() => {
			this.listTimer = undefined;
			this.summariesCache = undefined;
			void this.listSessions()
				.then((sessions) => this.options.emit("session.list", { sessions }))
				.catch((error: unknown) => log.debug("remote list refresh failed", { error: describe(error) }));
		}, this.listRefreshMs);
		this.listTimer.unref?.();
	}

	// ---- questions ----

	private async handleQuestionAsked(request: CodingAgentQuestionFunctionRequest): Promise<void> {
		const handle = await this.handleForSessionId(request.sessionId);
		if (!handle) return;
		const question = toRemoteQuestion(request);
		await this.options.emit("session.input", { kind: "question", request: question }, handle.key);
		await this.emitState(handle.key, { status: "waiting_input", pendingQuestion: question });
	}

	private async handleQuestionResolved(requestId: string, sessionId: string): Promise<void> {
		const handle = await this.handleForSessionId(sessionId);
		if (!handle) return;
		await this.options.emit("session.input", { kind: "resolved", requestId }, handle.key);
		const streaming = handle.sessionId ? this.options.runtime.getState(handle.sessionId).isStreaming : false;
		await this.emitState(handle.key, { status: streaming ? "running" : "idle" });
	}

	private async handleForSessionId(sessionId: string): Promise<SessionHandle | undefined> {
		const tracked = this.tracked.get(sessionId);
		if (tracked) return tracked.handle;
		const path = this.options.runtime.getSessionPath(sessionId);
		if (!path) return undefined;
		const handle = await this.handleForPath(path);
		if (handle) handle.sessionId = sessionId;
		return handle;
	}

	private pendingQuestionPaths(): Set<string> {
		const paths = new Set<string>();
		for (const request of this.options.questions.listPendingQuestions()) {
			const path = this.options.runtime.getSessionPath(request.sessionId);
			if (path) paths.add(path);
		}
		return paths;
	}

	// ---- state & history ----

	private stateFor(handle: SessionHandle): RemoteSessionState {
		const pending = this.options.questions
			.listPendingQuestions()
			.find((request) => request.sessionId === handle.sessionId);
		if (pending)
			return {
				status: "waiting_input",
				pendingQuestion: toRemoteQuestion(pending),
				...this.modelFor(handle.sessionId),
			};
		if (!handle.sessionId) {
			return { status: this.options.runtime.getRunningSessionPaths().includes(handle.path) ? "running" : "idle" };
		}
		let snapshot: SessionStateSnapshot | undefined;
		try {
			snapshot = this.options.runtime.getState(handle.sessionId);
		} catch {
			snapshot = undefined;
		}
		return {
			status: snapshot?.isStreaming ? "running" : "idle",
			...modelState(snapshot),
			contextPercent: snapshot?.contextPercent ?? undefined,
		};
	}

	private modelFor(sessionId: string | undefined): Pick<RemoteSessionState, "model" | "modelKey" | "thinkingLevel"> {
		if (!sessionId) return {};
		try {
			return modelState(this.options.runtime.getState(sessionId));
		} catch {
			return {};
		}
	}

	private async historyFor(handle: SessionHandle): Promise<RemoteTranscriptEntry[]> {
		return toTranscript(await this.readHistory(handle));
	}

	private async readHistory(handle: SessionHandle): Promise<HistoryEntry[]> {
		try {
			return handle.sessionId
				? this.options.runtime.getFullHistory(handle.sessionId)
				: (await readSessionHistoryFile(this.options.runtime, handle.path)).history;
		} catch (error) {
			log.debug("remote history read failed", { error: describe(error) });
			return (await readSessionHistoryFile(this.options.runtime, handle.path)).history;
		}
	}

	private async emitMessage(key: string, payload: RemoteMessageEvent): Promise<void> {
		await this.options.emit("session.message", payload, key);
	}

	private async emitTool(key: string, payload: RemoteToolEvent): Promise<void> {
		await this.options.emit("session.tool", payload, key);
	}

	private async emitState(key: string, payload: RemoteSessionState): Promise<void> {
		await this.options.emit("session.state", this.withPendingQuestion(key, payload), key);
	}

	/**
	 * The turn keeps producing events (usage, retries) while it waits on an
	 * AskUserQuestion; a plain "running" would tell the phone the question is
	 * gone. As long as it is pending, the session is waiting on the user.
	 */
	private withPendingQuestion(key: string, payload: RemoteSessionState): RemoteSessionState {
		if (payload.status !== "running" && payload.status !== "thinking") return payload;
		const pending = this.options.questions.listPendingQuestions().find((request) => {
			const path = this.options.runtime.getSessionPath(request.sessionId);
			return path !== undefined && keyForPath(path) === key;
		});
		return pending ? { ...payload, status: "waiting_input", pendingQuestion: toRemoteQuestion(pending) } : payload;
	}
}

function modelState(
	snapshot: SessionStateSnapshot | undefined,
): Pick<RemoteSessionState, "model" | "modelKey" | "thinkingLevel"> {
	if (!snapshot) return {};
	const model = snapshot.model;
	return {
		model: modelLabel(model),
		modelKey: model?.provider && model.id ? `${model.provider}/${model.id}` : undefined,
		thinkingLevel: snapshot.thinkingLevel,
	};
}

/** Skills stay as `@skill:` text. */
function prepareRemotePrompt(text: string): PromptRequest {
	return { text: prepareInputPrompt(text).text };
}

function asRecord(value: unknown): Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};
}

function toolUpdateKey(toolCallId: string, phase: RemoteToolEvent["phase"]): string {
	return `${toolCallId}\0${phase}`;
}

function isSwarmCheckEvent(event: SessionEvent): boolean {
	if (event.type === "tool.start" || event.type === "tool.end") return true;
	return event.type === "session.lifecycle" && (event.phase === "agent_start" || event.phase === "agent_end");
}
