import { randomUUID } from "node:crypto";
import type { SendSwarmMessageInput, SwarmEndChoice, SwarmSessionDocument } from "@astravia/agent-swarm";
import type { SessionExecutionMode } from "@astravia/runtime-core";
import { ipcMain } from "electron";
import { swarmSessionService } from "../agent-swarm/swarm-session-service-instance.js";
import { listSwarmSidebarConversations } from "../conversations/swarm-sidebar-conversation-projection.js";
import { getAppLogger } from "../logger.js";

const log = getAppLogger("agent-swarm-ipc");

const CHANNELS = {
	CREATE: "astravia:agent-swarm:create",
	LIST: "astravia:agent-swarm:list",
	FIND_BY_COORDINATOR: "astravia:agent-swarm:find-by-coordinator",
	LIST_SIDEBAR: "astravia:agent-swarm:list-sidebar",
	GET: "astravia:agent-swarm:get",
	SEND: "astravia:agent-swarm:send",
	DELETE: "astravia:agent-swarm:delete",
	ABORT: "astravia:agent-swarm:abort",
	PAUSE: "astravia:agent-swarm:pause",
	RESUME: "astravia:agent-swarm:resume",
	LAND: "astravia:agent-swarm:land",
	UNDO_LAND: "astravia:agent-swarm:undo-land",
	RESTORE_DISCARD: "astravia:agent-swarm:restore-discard",
	REMOVE_WORKER: "astravia:agent-swarm:remove-worker",
	MESSAGE_WORKER: "astravia:agent-swarm:message-worker",
	END: "astravia:agent-swarm:end",
	RESUME_AFTER_RESTART: "astravia:agent-swarm:resume-after-restart",
	LIST_EARLIER: "astravia:agent-swarm:list-earlier",
	POST_BOARD: "astravia:agent-swarm:post-board",
	RESOLVE_WORKER_RECORD: "astravia:agent-swarm:resolve-worker-record",
	AVAILABLE: "astravia:agent-swarm:available",
	SUBSCRIBE: "astravia:agent-swarm:subscribe",
	UNSUBSCRIBE: "astravia:agent-swarm:unsubscribe",
} as const;

const SESSION_UPDATED_EVENT = "astravia:agent-swarm:session-updated";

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

function parseCreateInput(value: unknown): {
	readonly cwd: string;
	readonly workspaceMode: "copy" | "shared";
	readonly workerCount: number;
	readonly sessionId?: string;
	readonly executionMode?: SessionExecutionMode;
} {
	if (typeof value !== "object" || value === null) throw new Error("Invalid swarm create input");
	const record = value as Record<string, unknown>;
	const cwd = requiredString(record.cwd, "cwd");
	if (record.workspaceMode !== "copy" && record.workspaceMode !== "shared") {
		throw new Error("workspaceMode must be copy or shared");
	}
	if (typeof record.workerCount !== "number" || !Number.isInteger(record.workerCount) || record.workerCount < 1) {
		throw new Error("workerCount must be a positive integer");
	}
	if (record.sessionId !== undefined && (typeof record.sessionId !== "string" || !record.sessionId.trim())) {
		throw new Error("sessionId must be a non-empty string when provided");
	}
	if (
		record.executionMode !== undefined &&
		record.executionMode !== "sandbox" &&
		record.executionMode !== "full-access"
	) {
		throw new Error("executionMode must be sandbox or full-access");
	}
	return {
		cwd,
		workspaceMode: record.workspaceMode,
		workerCount: record.workerCount,
		...(typeof record.sessionId === "string" ? { sessionId: record.sessionId.trim() } : {}),
		...(record.executionMode === "sandbox" || record.executionMode === "full-access"
			? { executionMode: record.executionMode }
			: {}),
	};
}

function parseEndChoice(value: unknown): SwarmEndChoice | undefined {
	if (value === undefined || value === null) return undefined;
	if (typeof value !== "object") throw new Error("Invalid swarm end choice");
	const record = value as Record<string, unknown>;
	if (record.kind === "land-all" || record.kind === "discard-all" || record.kind === "continue") {
		return { kind: record.kind };
	}
	if (record.kind === "decisions") {
		if (typeof record.decisions !== "object" || record.decisions === null || Array.isArray(record.decisions)) {
			throw new Error("Invalid swarm end choice decisions");
		}
		const decisions: Record<string, "land" | "discard"> = {};
		for (const [worker, decision] of Object.entries(record.decisions as Record<string, unknown>)) {
			if (!worker.trim()) throw new Error("Invalid swarm end choice worker");
			if (decision !== "land" && decision !== "discard") {
				throw new Error("decisions must be land or discard");
			}
			decisions[worker] = decision;
		}
		return { kind: "decisions", decisions };
	}
	throw new Error("Invalid swarm end choice");
}

function parseSendInput(value: unknown): SendSwarmMessageInput {
	if (typeof value !== "object" || value === null) throw new Error("Invalid swarm message input");
	const record = value as Record<string, unknown>;
	const requestId = requiredString(record.requestId, "requestId");
	const text = requiredString(record.text, "text");
	return { requestId, text };
}

export function registerAgentSwarmIpc(): () => void {
	ipcMain.handle(CHANNELS.CREATE, async (_event, input: unknown) => {
		const startedAt = Date.now();
		try {
			const session = await swarmSessionService.create(parseCreateInput(input));
			log.info("swarm create completed", { swarmSessionId: session.id, elapsedMs: Date.now() - startedAt });
			return session;
		} catch (error) {
			log.error("swarm create failed", { elapsedMs: Date.now() - startedAt, error: errorMessage(error) });
			throw error;
		}
	});
	ipcMain.handle(CHANNELS.LIST, () => swarmSessionService.listSessions());
	ipcMain.handle(
		CHANNELS.FIND_BY_COORDINATOR,
		(_event, sessionId: unknown) =>
			swarmSessionService.findByCoordinator(requiredString(sessionId, "sessionId")) ?? null,
	);
	ipcMain.handle(CHANNELS.LIST_SIDEBAR, () => listSwarmSidebarConversations());
	ipcMain.handle(CHANNELS.AVAILABLE, (_event, sessionId: unknown) =>
		swarmSessionService.isSwarmAvailable(requiredString(sessionId, "sessionId")),
	);
	ipcMain.handle(CHANNELS.GET, (_event, id: unknown) =>
		swarmSessionService.readSession(requiredString(id, "sessionId")),
	);
	ipcMain.handle(CHANNELS.SEND, async (_event, id: unknown, input: unknown) => {
		const sessionId = requiredString(id, "sessionId");
		const parsed = parseSendInput(input);
		const startedAt = Date.now();
		try {
			const next: SwarmSessionDocument = await swarmSessionService.send(sessionId, parsed);
			log.info("swarm send completed", { swarmSessionId: sessionId, elapsedMs: Date.now() - startedAt });
			return next;
		} catch (error) {
			log.error("swarm send failed", {
				swarmSessionId: sessionId,
				elapsedMs: Date.now() - startedAt,
				error: errorMessage(error),
			});
			throw error instanceof Error ? error : new Error(errorMessage(error), { cause: error });
		}
	});
	ipcMain.handle(CHANNELS.DELETE, (_event, id: unknown) =>
		swarmSessionService.deleteSession(requiredString(id, "sessionId")),
	);
	ipcMain.handle(CHANNELS.ABORT, (_event, id: unknown) => swarmSessionService.abort(requiredString(id, "sessionId")));
	ipcMain.handle(CHANNELS.PAUSE, (_event, id: unknown) => swarmSessionService.pause(requiredString(id, "sessionId")));
	ipcMain.handle(CHANNELS.RESUME, (_event, id: unknown) =>
		swarmSessionService.resume(requiredString(id, "sessionId")),
	);
	ipcMain.handle(CHANNELS.LAND, (_event, id: unknown, worker: unknown) => {
		if (worker !== undefined && (typeof worker !== "string" || worker.trim().length === 0)) {
			throw new Error("worker must be a non-empty string when provided");
		}
		return swarmSessionService.land(
			requiredString(id, "sessionId"),
			typeof worker === "string" ? worker.trim() : undefined,
		);
	});
	ipcMain.handle(CHANNELS.UNDO_LAND, (_event, id: unknown, landingId: unknown) =>
		swarmSessionService.undoLand(requiredString(id, "sessionId"), requiredString(landingId, "landingId")),
	);
	ipcMain.handle(CHANNELS.RESTORE_DISCARD, (_event, id: unknown, landingId: unknown) =>
		swarmSessionService.restoreDiscard(requiredString(id, "sessionId"), requiredString(landingId, "landingId")),
	);
	ipcMain.handle(CHANNELS.REMOVE_WORKER, (_event, id: unknown, worker: unknown, changes: unknown) => {
		if (changes !== undefined && changes !== "land" && changes !== "discard") {
			throw new Error("changes must be land or discard");
		}
		return swarmSessionService.removeWorker(
			requiredString(id, "sessionId"),
			requiredString(worker, "worker"),
			changes,
		);
	});
	ipcMain.handle(CHANNELS.MESSAGE_WORKER, (_event, id: unknown, worker: unknown, text: unknown) =>
		swarmSessionService.messageWorker(
			requiredString(id, "sessionId"),
			requiredString(worker, "worker"),
			requiredString(text, "text"),
		),
	);
	ipcMain.handle(CHANNELS.POST_BOARD, (_event, id: unknown, input: unknown) => {
		if (typeof input !== "object" || input === null) throw new Error("Invalid board post input");
		const record = input as Record<string, unknown>;
		const text = requiredString(record.text, "text");
		if (record.intent !== "question" && record.intent !== "inform") {
			throw new Error("intent must be question or inform");
		}
		let to: string[] | undefined;
		if (record.to !== undefined) {
			if (
				!Array.isArray(record.to) ||
				record.to.some((item) => typeof item !== "string" || item.trim().length === 0)
			) {
				throw new Error("to must be an array of non-empty worker names");
			}
			to = record.to.map((item) => item.trim());
		}
		return swarmSessionService.postBoard(requiredString(id, "sessionId"), {
			intent: record.intent,
			text,
			...(to?.length ? { to } : {}),
		});
	});
	ipcMain.handle(CHANNELS.RESOLVE_WORKER_RECORD, (_event, id: unknown, worker: unknown) =>
		swarmSessionService.resolveWorkerRecordPath(requiredString(id, "sessionId"), requiredString(worker, "worker")),
	);
	ipcMain.handle(CHANNELS.END, (_event, id: unknown, summary: unknown, choice: unknown) =>
		swarmSessionService.endSwarm(
			requiredString(id, "sessionId"),
			typeof summary === "string" && summary.trim() ? summary.trim() : undefined,
			parseEndChoice(choice),
		),
	);
	ipcMain.handle(CHANNELS.RESUME_AFTER_RESTART, (_event, id: unknown, decision: unknown) => {
		if (decision !== "continue" && decision !== "end") throw new Error("decision must be continue or end");
		return swarmSessionService.resumeAfterRestart(requiredString(id, "sessionId"), decision);
	});
	ipcMain.handle(CHANNELS.LIST_EARLIER, (_event, coordinatorSessionId: unknown, excludeSwarmId: unknown) => {
		if (excludeSwarmId !== undefined && (typeof excludeSwarmId !== "string" || !excludeSwarmId.trim())) {
			throw new Error("excludeSwarmId must be a non-empty string when provided");
		}
		return swarmSessionService.listEarlierSwarms(
			requiredString(coordinatorSessionId, "coordinatorSessionId"),
			typeof excludeSwarmId === "string" ? excludeSwarmId.trim() : undefined,
		);
	});
	const subscriptions = new Map<string, () => void>();
	ipcMain.handle(CHANNELS.SUBSCRIBE, (event, id: unknown) => {
		const sessionId = requiredString(id, "sessionId");
		const subscriptionId = `${sessionId}:${randomUUID()}`;
		const unsubscribe = swarmSessionService.subscribe(sessionId, (session) => {
			if (event.sender.isDestroyed()) return;
			event.sender.send(SESSION_UPDATED_EVENT, subscriptionId, session);
		});
		const cleanup = () => {
			event.sender.removeListener("destroyed", cleanup);
			unsubscribe();
			subscriptions.delete(subscriptionId);
		};
		event.sender.once("destroyed", cleanup);
		subscriptions.set(subscriptionId, cleanup);
		return subscriptionId;
	});
	ipcMain.handle(CHANNELS.UNSUBSCRIBE, (_event, subscriptionId: unknown) => {
		subscriptions.get(requiredString(subscriptionId, "subscriptionId"))?.();
	});
	return () => {
		for (const cleanup of subscriptions.values()) cleanup();
		subscriptions.clear();
		for (const channel of Object.values(CHANNELS)) ipcMain.removeHandler(channel);
	};
}
