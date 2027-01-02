import { randomUUID } from "node:crypto";
import type {
	SendSwarmMessageInput,
	SwarmEndChoice,
	SwarmLandingRecord,
	SwarmSessionDocument,
	SwarmWorker,
} from "@astravia/agent-swarm";
import type { SessionExecutionMode } from "@astravia/runtime-core";
import { type IpcMainInvokeEvent, ipcMain } from "electron";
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
	SUBSCRIBE_COORDINATOR: "astravia:agent-swarm:subscribe-coordinator",
	UNSUBSCRIBE: "astravia:agent-swarm:unsubscribe",
} as const;

const SESSION_UPDATED_EVENT = "astravia:agent-swarm:session-updated";

function stripWorkerSnapshot(worker: SwarmWorker): SwarmWorker {
	if (!worker.baseSnapshot) return worker;
	const { baseSnapshot: _baseSnapshot, ...rest } = worker;
	return rest;
}

function stripLandingSnapshots(landing: SwarmLandingRecord): SwarmLandingRecord {
	let next = landing;
	if (next.undoSnapshot) {
		const { undoSnapshot: _undoSnapshot, ...rest } = next;
		next = rest;
	}
	if (next.discardSnapshot) {
		const { discardSnapshot: _discardSnapshot, ...rest } = next;
		next = rest;
	}
	return next;
}

/**
 * 会话文档里为了合并/撤销而保存的整棵工作树快照只属于主进程；送到渲染进程里
 * 既用不到，又可能是一份数百 MB 的目录快照，会让渲染进程直接 OOM。IPC 出口统一剥掉快照内容，
 * 只保留小体积引用（`baseSnapshotRef` / `undoSnapshotRef` / `discardSnapshotRef`）。
 */
function projectSessionResult(result: SwarmSessionDocument): SwarmSessionDocument;
function projectSessionResult(result: Promise<SwarmSessionDocument>): Promise<SwarmSessionDocument>;
function projectSessionResult(
	result: SwarmSessionDocument | Promise<SwarmSessionDocument> | undefined,
): SwarmSessionDocument | Promise<SwarmSessionDocument> | undefined {
	if (result === undefined) return undefined;
	if (typeof (result as PromiseLike<SwarmSessionDocument>).then === "function") {
		return Promise.resolve(result as Promise<SwarmSessionDocument>).then(forRenderer);
	}
	return forRenderer(result as SwarmSessionDocument);
}

/** 同一次状态更新会被多个订阅者/查询重复投影，按原始文档对象缓存结果。 */
const rendererProjectionCache = new WeakMap<SwarmSessionDocument, SwarmSessionDocument>();

function forRenderer(session: SwarmSessionDocument): SwarmSessionDocument {
	const cached = rendererProjectionCache.get(session);
	if (cached) return cached;
	const workers = session.workers.map(stripWorkerSnapshot);
	const landings = session.landings?.map(stripLandingSnapshots);
	const workersChanged = workers.some((worker, index) => worker !== session.workers[index]);
	const landingsChanged = landings?.some((landing, index) => landing !== session.landings?.[index]) ?? false;
	const projected =
		!workersChanged && !landingsChanged
			? session
			: { ...session, workers, ...(landings === undefined ? {} : { landings }) };
	rendererProjectionCache.set(session, projected);
	return projected;
}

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
			return forRenderer(session);
		} catch (error) {
			log.error("swarm create failed", { elapsedMs: Date.now() - startedAt, error: errorMessage(error) });
			throw error;
		}
	});
	ipcMain.handle(CHANNELS.LIST, () => swarmSessionService.listSessions().map(forRenderer));
	ipcMain.handle(CHANNELS.FIND_BY_COORDINATOR, (_event, sessionId: unknown) => {
		const session = swarmSessionService.findByCoordinator(requiredString(sessionId, "sessionId"));
		return session ? forRenderer(session) : null;
	});
	ipcMain.handle(CHANNELS.LIST_SIDEBAR, () => listSwarmSidebarConversations());
	ipcMain.handle(CHANNELS.AVAILABLE, (_event, sessionId: unknown) =>
		swarmSessionService.isSwarmAvailable(requiredString(sessionId, "sessionId")),
	);
	ipcMain.handle(CHANNELS.GET, (_event, id: unknown) =>
		projectSessionResult(swarmSessionService.readSession(requiredString(id, "sessionId"))),
	);
	ipcMain.handle(CHANNELS.SEND, async (_event, id: unknown, input: unknown) => {
		const sessionId = requiredString(id, "sessionId");
		const parsed = parseSendInput(input);
		const startedAt = Date.now();
		try {
			const next: SwarmSessionDocument = await swarmSessionService.send(sessionId, parsed);
			log.info("swarm send completed", { swarmSessionId: sessionId, elapsedMs: Date.now() - startedAt });
			return forRenderer(next);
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
	ipcMain.handle(CHANNELS.PAUSE, async (_event, id: unknown) => {
		const sessionId = requiredString(id, "sessionId");
		try {
			const next = await projectSessionResult(swarmSessionService.pause(sessionId));
			log.info("swarm pause completed", { swarmSessionId: sessionId, status: next.status });
			return next;
		} catch (error) {
			log.error("swarm pause failed", { swarmSessionId: sessionId, error: errorMessage(error) });
			throw error;
		}
	});
	ipcMain.handle(CHANNELS.RESUME, async (_event, id: unknown) => {
		const sessionId = requiredString(id, "sessionId");
		try {
			const next = await projectSessionResult(swarmSessionService.resume(sessionId));
			log.info("swarm resume completed", { swarmSessionId: sessionId, status: next.status });
			return next;
		} catch (error) {
			log.error("swarm resume failed", { swarmSessionId: sessionId, error: errorMessage(error) });
			throw error;
		}
	});
	ipcMain.handle(CHANNELS.LAND, (_event, id: unknown, worker: unknown) => {
		if (worker !== undefined && (typeof worker !== "string" || worker.trim().length === 0)) {
			throw new Error("worker must be a non-empty string when provided");
		}
		return projectSessionResult(
			swarmSessionService.land(
				requiredString(id, "sessionId"),
				typeof worker === "string" ? worker.trim() : undefined,
			),
		);
	});
	ipcMain.handle(CHANNELS.UNDO_LAND, (_event, id: unknown, landingId: unknown) =>
		projectSessionResult(
			swarmSessionService.undoLand(requiredString(id, "sessionId"), requiredString(landingId, "landingId")),
		),
	);
	ipcMain.handle(CHANNELS.RESTORE_DISCARD, (_event, id: unknown, landingId: unknown) =>
		projectSessionResult(
			swarmSessionService.restoreDiscard(requiredString(id, "sessionId"), requiredString(landingId, "landingId")),
		),
	);
	ipcMain.handle(CHANNELS.REMOVE_WORKER, (_event, id: unknown, worker: unknown, changes: unknown) => {
		if (changes !== undefined && changes !== "land" && changes !== "discard") {
			throw new Error("changes must be land or discard");
		}
		return projectSessionResult(
			swarmSessionService.removeWorker(requiredString(id, "sessionId"), requiredString(worker, "worker"), changes),
		);
	});
	ipcMain.handle(CHANNELS.MESSAGE_WORKER, (_event, id: unknown, worker: unknown, text: unknown) =>
		projectSessionResult(
			swarmSessionService.messageWorker(
				requiredString(id, "sessionId"),
				requiredString(worker, "worker"),
				requiredString(text, "text"),
			),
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
		return projectSessionResult(
			swarmSessionService.postBoard(requiredString(id, "sessionId"), {
				intent: record.intent,
				text,
				...(to?.length ? { to } : {}),
			}),
		);
	});
	ipcMain.handle(CHANNELS.RESOLVE_WORKER_RECORD, (_event, id: unknown, worker: unknown) =>
		swarmSessionService.resolveWorkerRecordPath(requiredString(id, "sessionId"), requiredString(worker, "worker")),
	);
	ipcMain.handle(CHANNELS.END, (_event, id: unknown, summary: unknown, choice: unknown) => {
		// 参数解析保持同步抛错：契约测试与调用方都依赖非法 choice 立刻失败。
		const sessionId = requiredString(id, "sessionId");
		const trimmedSummary = typeof summary === "string" && summary.trim() ? summary.trim() : undefined;
		const parsedChoice = parseEndChoice(choice);
		const choiceKind = parsedChoice?.kind ?? "none";
		return Promise.resolve(
			projectSessionResult(swarmSessionService.endSwarm(sessionId, trimmedSummary, parsedChoice)),
		).then(
			(next) => {
				log.info("swarm end completed", { swarmSessionId: sessionId, status: next.status, choice: choiceKind });
				return next;
			},
			(error: unknown) => {
				log.error("swarm end failed", {
					swarmSessionId: sessionId,
					choice: choiceKind,
					error: errorMessage(error),
				});
				throw error;
			},
		);
	});
	ipcMain.handle(CHANNELS.RESUME_AFTER_RESTART, (_event, id: unknown, decision: unknown) => {
		if (decision !== "continue" && decision !== "end") throw new Error("decision must be continue or end");
		const sessionId = requiredString(id, "sessionId");
		return Promise.resolve(projectSessionResult(swarmSessionService.resumeAfterRestart(sessionId, decision))).then(
			(next) => {
				log.info("swarm resume-after-restart completed", {
					swarmSessionId: sessionId,
					decision,
					status: next.status,
				});
				return next;
			},
			(error: unknown) => {
				log.error("swarm resume-after-restart failed", {
					swarmSessionId: sessionId,
					decision,
					error: errorMessage(error),
				});
				throw error;
			},
		);
	});
	ipcMain.handle(CHANNELS.LIST_EARLIER, (_event, coordinatorSessionId: unknown, excludeSwarmId: unknown) => {
		if (excludeSwarmId !== undefined && (typeof excludeSwarmId !== "string" || !excludeSwarmId.trim())) {
			throw new Error("excludeSwarmId must be a non-empty string when provided");
		}
		return swarmSessionService
			.listEarlierSwarms(
				requiredString(coordinatorSessionId, "coordinatorSessionId"),
				typeof excludeSwarmId === "string" ? excludeSwarmId.trim() : undefined,
			)
			.map(forRenderer);
	});
	const subscriptions = new Map<string, () => void>();
	const registerSubscription = (
		event: IpcMainInvokeEvent,
		subscriptionId: string,
		subscribe: (listener: (session: SwarmSessionDocument) => void) => () => void,
	): string => {
		const unsubscribe = subscribe((session) => {
			if (event.sender.isDestroyed()) return;
			event.sender.send(SESSION_UPDATED_EVENT, subscriptionId, forRenderer(session));
		});
		const cleanup = () => {
			event.sender.removeListener("destroyed", cleanup);
			unsubscribe();
			subscriptions.delete(subscriptionId);
		};
		event.sender.once("destroyed", cleanup);
		subscriptions.set(subscriptionId, cleanup);
		return subscriptionId;
	};
	ipcMain.handle(CHANNELS.SUBSCRIBE, (event, id: unknown) => {
		const sessionId = requiredString(id, "sessionId");
		return registerSubscription(event, `${sessionId}:${randomUUID()}`, (listener) =>
			swarmSessionService.subscribe(sessionId, listener),
		);
	});
	ipcMain.handle(CHANNELS.SUBSCRIBE_COORDINATOR, (event, id: unknown) => {
		const coordinatorSessionId = requiredString(id, "coordinatorSessionId");
		return registerSubscription(event, `coordinator:${coordinatorSessionId}:${randomUUID()}`, (listener) =>
			swarmSessionService.subscribeCoordinator(coordinatorSessionId, listener),
		);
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
