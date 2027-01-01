import { type Static, Type } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import type { SwarmSessionDocument, SwarmSessionStateRecord } from "./contracts.js";
import { AGENT_SWARM_SCHEMA_VERSION, SWARM_SESSION_STATE_CUSTOM_TYPE } from "./contracts.js";

const id = Type.String({ minLength: 1, maxLength: 256, pattern: "^\\S(?:[^\\r\\n]*\\S)?$" });
const text = Type.String({ maxLength: 64_000 });
const timestamp = Type.Number({ minimum: 0 });

const coordinator = Type.Object(
	{ id, sessionId: Type.String({ minLength: 1, maxLength: 256 }) },
	{ additionalProperties: false },
);
const treeSnapshot = Type.Object({ files: Type.Record(Type.String(), Type.String()) }, { additionalProperties: false });
/** 旧版超大内联快照在读取时会被替换为 null，避免解析出上 GB 的对象图。 */
const storedTreeSnapshot = Type.Union([treeSnapshot, Type.Null()]);
const worker = Type.Object(
	{
		id,
		handle: id,
		sessionId: Type.String({ maxLength: 256 }),
		sessionPath: Type.Optional(Type.String({ minLength: 1, maxLength: 4_096 })),
		workingCopyPath: Type.Optional(Type.String({ minLength: 1, maxLength: 4_096 })),
		workingCopyKind: Type.Optional(Type.Union([Type.Literal("worktree"), Type.Literal("clone")])),
		baseSnapshot: Type.Optional(storedTreeSnapshot),
		baseSnapshotRef: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
		kind: Type.Optional(Type.Union([Type.Literal("general"), Type.Literal("readonly"), Type.Literal("verifier")])),
		model: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
		title: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
		paths: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 4_096 }), { maxItems: 256 })),
		todos: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 512 }), { maxItems: 64 })),
		todosProgress: Type.Optional(
			Type.Array(
				Type.Object(
					{
						content: Type.String({ minLength: 1, maxLength: 2_000 }),
						status: Type.Union([Type.Literal("pending"), Type.Literal("in_progress"), Type.Literal("done")]),
					},
					{ additionalProperties: false },
				),
				{ maxItems: 128 },
			),
		),
		unlandedFiles: Type.Optional(Type.Integer({ minimum: 0 })),
		copyChangedAt: Type.Optional(timestamp),
		copyFingerprint: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
		blockedReason: Type.Optional(Type.Literal("sync-conflict")),
		blockedFiles: Type.Optional(Type.Integer({ minimum: 0 })),
		waitingFor: Type.Optional(
			Type.Object(
				{ what: Type.String({ minLength: 1, maxLength: 1_000 }), since: timestamp },
				{ additionalProperties: false },
			),
		),
		unfinishedTurn: Type.Optional(Type.Boolean()),
		state: Type.Union([
			Type.Literal("idle"),
			Type.Literal("running"),
			Type.Literal("paused"),
			Type.Literal("completed"),
			Type.Literal("failed"),
			Type.Literal("retired"),
		]),
	},
	{ additionalProperties: false },
);
const task = Type.Object(
	{
		id,
		title: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
		objective: text,
		assignedWorkerId: Type.Optional(id),
		state: Type.Union([
			Type.Literal("queued"),
			Type.Literal("running"),
			Type.Literal("completed"),
			Type.Literal("failed"),
			Type.Literal("cancelled"),
		]),
		createdAt: timestamp,
		updatedAt: timestamp,
	},
	{ additionalProperties: false },
);
const boardDelivery = Type.Object(
	{
		recipientId: id,
		recipient: id,
		intent: Type.Union([Type.Literal("inform"), Type.Literal("question")]),
		status: Type.Union([Type.Literal("pending"), Type.Literal("delivered")]),
		echoCut: Type.Optional(Type.Boolean()),
	},
	{ additionalProperties: false },
);
const boardPost = Type.Object(
	{
		id,
		seq: Type.Optional(Type.Integer({ minimum: 1 })),
		authorWorkerId: id,
		// 留言板保存回复全文（只有进入蜂后上下文的投递才截断到 4K），正文不设长度上限。
		text: Type.String({ minLength: 1 }),
		intent: Type.Union([Type.Literal("inform"), Type.Literal("question")]),
		to: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 64 }), { maxItems: 10_000 })),
		deliveries: Type.Optional(Type.Array(boardDelivery, { maxItems: 10_000 })),
		source: Type.Optional(
			Type.Union([
				Type.Literal("model"),
				Type.Literal("auto-return"),
				Type.Literal("system"),
				Type.Literal("user-directive"),
			]),
		),
		system: Type.Optional(
			Type.Union([
				Type.Object(
					{
						kind: Type.Literal("landed"),
						worker: id,
						files: Type.Integer({ minimum: 0 }),
						verdict: Type.Union([Type.Literal("verified"), Type.Literal("outdated"), Type.Literal("none")]),
					},
					{ additionalProperties: false },
				),
				Type.Object({ kind: Type.Literal("discarded"), worker: id }, { additionalProperties: false }),
				Type.Object({ kind: Type.Literal("retired"), worker: id }, { additionalProperties: false }),
				Type.Object(
					{ kind: Type.Literal("conflict"), worker: id, files: Type.Integer({ minimum: 0 }) },
					{ additionalProperties: false },
				),
				Type.Object(
					{ kind: Type.Literal("directive"), worker: id, excerpt: Type.String({ minLength: 1, maxLength: 512 }) },
					{ additionalProperties: false },
				),
			]),
		),
		timestamp,
	},
	{ additionalProperties: false },
);

export const SwarmSessionDocumentSchema = Type.Object(
	{
		schemaVersion: Type.Literal(AGENT_SWARM_SCHEMA_VERSION),
		id,
		title: Type.Optional(Type.String({ minLength: 1, maxLength: 128, pattern: "\\S" })),
		name: Type.String({ minLength: 1, maxLength: 128, pattern: "\\S" }),
		goal: Type.Optional(Type.String({ minLength: 1, maxLength: 16_000 })),
		summary: Type.Optional(Type.String({ minLength: 1, maxLength: 16_000 })),
		cwd: Type.String({ minLength: 1, maxLength: 4_096 }),
		workspaceMode: Type.Union([Type.Literal("copy"), Type.Literal("shared")]),
		status: Type.Union([
			Type.Literal("running"),
			Type.Literal("paused"),
			Type.Literal("ending"),
			Type.Literal("completed"),
			Type.Literal("failed"),
			Type.Literal("cancelled"),
		]),
		pauseReason: Type.Optional(Type.Union([Type.Literal("user-stop"), Type.Literal("app-restart")])),
		pausedAt: Type.Optional(timestamp),
		coordinator,
		workers: Type.Array(worker, { minItems: 1, maxItems: 1_000_000 }),
		tasks: Type.Array(task, { maxItems: 1_024 }),
		board: Type.Array(boardPost, { maxItems: 100_000 }),
		landings: Type.Optional(
			Type.Array(
				Type.Object(
					{
						id,
						rev: Type.Optional(Type.Integer({ minimum: 1 })),
						workerId: id,
						files: Type.Array(Type.String({ minLength: 1, maxLength: 4_096 }), { maxItems: 100_000 }),
						kind: Type.Optional(Type.Union([Type.Literal("landed"), Type.Literal("discarded")])),
						status: Type.Union([
							Type.Literal("landed"),
							Type.Literal("undone"),
							Type.Literal("discarded"),
							Type.Literal("restored"),
						]),
						undoSnapshot: Type.Optional(storedTreeSnapshot),
						undoSnapshotRef: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
						discardSnapshot: Type.Optional(storedTreeSnapshot),
						discardSnapshotRef: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
						verified: Type.Optional(Type.Boolean()),
						verdictOutdated: Type.Optional(Type.Boolean()),
						at: timestamp,
					},
					{ additionalProperties: false },
				),
				{ maxItems: 10_000 },
			),
		),
		createdAt: timestamp,
		updatedAt: timestamp,
	},
	{ additionalProperties: false },
);
type ParsedSwarmSessionDocument = Static<typeof SwarmSessionDocumentSchema>;

export function parseSwarmSessionDocument(value: unknown): SwarmSessionDocument {
	const normalized = normalizeLegacySessionDocument(value);
	if (!Value.Check(SwarmSessionDocumentSchema, normalized)) throw new Error("Invalid swarm session document");
	const session: ParsedSwarmSessionDocument = normalized;
	assertSwarmSessionInvariants(session as unknown as SwarmSessionDocument);
	// 读取时剥掉旧版内联快照的 null 占位，恢复成可选字段缺省的文档形状。
	for (const worker of session.workers) {
		if ((worker as { baseSnapshot?: unknown }).baseSnapshot === null) {
			delete (worker as { baseSnapshot?: unknown }).baseSnapshot;
		}
	}
	for (const landing of session.landings ?? []) {
		if ((landing as { undoSnapshot?: unknown }).undoSnapshot === null) {
			delete (landing as { undoSnapshot?: unknown }).undoSnapshot;
		}
		if ((landing as { discardSnapshot?: unknown }).discardSnapshot === null) {
			delete (landing as { discardSnapshot?: unknown }).discardSnapshot;
		}
	}
	return session as unknown as SwarmSessionDocument;
}

/**
 * 兼容旧版蜂巢记录里缺省或已改名的字段：这些字段当时未写入，不代表记录损坏。
 * 只补齐能确定语义的缺省值，其余仍交给 Schema 拒绝。
 */
function normalizeLegacySessionDocument(value: unknown): unknown {
	if (!isRecord(value)) return value;
	let changed = false;
	const next: Record<string, unknown> = { ...value };
	if (Array.isArray(next.workers)) {
		let workersChanged = false;
		const workers = next.workers.map((worker) => {
			if (!isRecord(worker) || worker.sessionId !== undefined) return worker;
			workersChanged = true;
			return { ...worker, sessionId: "" };
		});
		if (workersChanged) {
			next.workers = workers;
			changed = true;
		}
	}
	if (Array.isArray(next.landings)) {
		let landingsChanged = false;
		const landings = next.landings.map((landing) => {
			const normalized = normalizeLegacyLanding(landing);
			if (normalized.changed) landingsChanged = true;
			return normalized.value;
		});
		if (landingsChanged) {
			next.landings = landings;
			changed = true;
		}
	}
	return changed ? next : value;
}

function normalizeLegacyLanding(value: unknown): { readonly value: unknown; readonly changed: boolean } {
	if (!isRecord(value)) return { value, changed: false };
	let changed = false;
	const next: Record<string, unknown> = { ...value };
	// 旧记录可能只保存了工蜂 handle（worker/member），读取时按 workerId 交给下游按 id/handle 匹配。
	// 只有字符串别名才是旧格式；其它类型继续交给 Schema 拒绝，不能借剥离别名掩盖非法记录。
	let legacyWorker: string | undefined;
	if (typeof next.worker === "string") {
		legacyWorker = next.worker;
		delete next.worker;
		changed = true;
	}
	if (typeof next.member === "string") {
		legacyWorker ??= next.member;
		delete next.member;
		changed = true;
	}
	if (next.workerId === undefined && legacyWorker) {
		next.workerId = legacyWorker;
		changed = true;
	}
	if (next.files === undefined) {
		next.files = [];
		changed = true;
	}
	if (next.status === "applied") {
		next.status = "landed";
		changed = true;
	}
	if (next.status === undefined) {
		next.status = next.kind === "discarded" ? "discarded" : "landed";
		changed = true;
	}
	return { value: changed ? next : value, changed };
}

export function isSwarmSessionStateRecord(value: unknown): value is SwarmSessionStateRecord {
	return (
		typeof value === "object" &&
		value !== null &&
		"customType" in value &&
		value.customType === SWARM_SESSION_STATE_CUSTOM_TYPE &&
		"session" in value &&
		isRecord(value.session)
	);
}

function assertSwarmSessionInvariants(session: SwarmSessionDocument): void {
	const workerIds = new Set<string>();
	const handles = new Set<string>();
	for (const worker of session.workers) {
		if (workerIds.has(worker.id)) throw new Error(`Duplicate swarm worker id: ${worker.id}`);
		workerIds.add(worker.id);
		if (worker.id === session.coordinator.id) throw new Error("The coordinator must not also be a worker");
		if (handles.has(worker.handle)) throw new Error(`Duplicate swarm worker handle: ${worker.handle}`);
		handles.add(worker.handle);
	}

	const taskIds = new Set<string>();
	for (const task of session.tasks) {
		if (taskIds.has(task.id)) throw new Error(`Duplicate swarm task id: ${task.id}`);
		taskIds.add(task.id);
		if (task.assignedWorkerId !== undefined && !workerIds.has(task.assignedWorkerId)) {
			throw new Error(`Swarm task references an unknown worker: ${task.id}`);
		}
	}

	for (const post of session.board) {
		if (post.authorWorkerId !== session.coordinator.id && !workerIds.has(post.authorWorkerId)) {
			throw new Error(`Swarm board post references an unknown participant: ${post.id}`);
		}
	}

	const landingIds = new Set<string>();
	for (const landing of session.landings ?? []) {
		if (landingIds.has(landing.id)) throw new Error(`Duplicate swarm landing id: ${landing.id}`);
		landingIds.add(landing.id);
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
