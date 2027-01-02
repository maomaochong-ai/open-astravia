import type { RuntimeToolDefinition } from "@astravia/runtime-core/kernel";
import { type Static, Type } from "@sinclair/typebox";
import type { SwarmBoardQuery } from "./board.js";
import type { SwarmBoardPost, SwarmEndChoice, SwarmSessionDocument, SwarmTask, SwarmWorkerKind } from "./contracts.js";
import { taskTitleFromBrief } from "./task-title.js";

/** 模型看到的落地冲突：只留冲突路径、类型与各方最终状态。 */
export interface SwarmConflictForModel {
	readonly path: string;
	readonly kind: string;
	readonly contenders: readonly { readonly handle: string; readonly deleted: boolean }[];
}

/** 模型看到的蜂巢名册：只留「现在该找谁、谁在干什么」的决策字段。 */
export interface SwarmRosterForModel {
	readonly coordinator: string;
	readonly goal?: string;
	readonly status: string;
	readonly workers: readonly {
		readonly handle: string;
		readonly kind: SwarmWorkerKind;
		readonly state: string;
		readonly taskId?: string;
	}[];
}

export interface SwarmTaskEdit {
	readonly id?: string;
	/** 新增任务的标题；与 `objective` 同义。 */
	readonly title?: string;
	readonly objective?: string;
	/** 负责工蜂的名字（handle）。 */
	readonly worker?: string;
	readonly status?: "pending" | "in_progress" | "done" | "cancelled";
}

export interface SwarmLandResult {
	readonly worker: string;
	readonly status: "landed" | "conflicted" | "no-working-copy" | "worker-busy";
	readonly files: readonly string[];
	readonly conflicts: readonly SwarmConflictForModel[];
	readonly landingId?: string;
}

export interface SwarmRuntimePort {
	spawn(input: {
		readonly sourceRuntimeSessionId: string;
		readonly sourceTurnId: string;
		readonly toolCallId?: string;
		readonly signal?: AbortSignal;
		readonly goal: string;
		readonly workspace?: "copy" | "shared";
		readonly tasks?: readonly SwarmSpawnTaskInput[];
		readonly workers: readonly SwarmSpawnWorker[];
	}): Promise<{ readonly session: SwarmSessionDocument; readonly workerIds: readonly string[] }>;
	updateTasks(input: {
		readonly sourceRuntimeSessionId: string;
		readonly sourceTurnId: string;
		readonly toolCallId?: string;
		readonly signal?: AbortSignal;
		readonly tasks: readonly SwarmTaskEdit[];
	}): Promise<{ readonly session: SwarmSessionDocument; readonly tasks: readonly SwarmTask[] }>;
	land(input: {
		readonly sourceRuntimeSessionId: string;
		readonly sourceTurnId: string;
		readonly toolCallId?: string;
		readonly signal?: AbortSignal;
		readonly worker?: string;
	}): Promise<{ readonly session: SwarmSessionDocument; readonly results: readonly SwarmLandResult[] }>;
	undoLand(input: {
		readonly sourceRuntimeSessionId: string;
		readonly sourceTurnId: string;
		readonly toolCallId?: string;
		readonly signal?: AbortSignal;
		readonly landingId: string;
	}): Promise<{ readonly session: SwarmSessionDocument }>;
	restoreDiscard(input: {
		readonly sourceRuntimeSessionId: string;
		readonly sourceTurnId: string;
		readonly toolCallId?: string;
		readonly signal?: AbortSignal;
		readonly landingId: string;
	}): Promise<{ readonly session: SwarmSessionDocument }>;
	removeWorker(input: {
		readonly sourceRuntimeSessionId: string;
		readonly sourceTurnId: string;
		readonly toolCallId?: string;
		readonly signal?: AbortSignal;
		readonly worker: string;
		readonly changes?: "land" | "discard";
	}): Promise<{ readonly session: SwarmSessionDocument }>;
	endSwarm(input: {
		readonly sourceRuntimeSessionId: string;
		readonly sourceTurnId: string;
		readonly toolCallId?: string;
		readonly signal?: AbortSignal;
		readonly summary: string;
		/** 1-based task numbers left unfinished; every other open task is marked done. */
		readonly unfinished?: readonly number[];
		/** 用户在结束舞台上的选择；有未落地改动而缺省时进入 ending 等待选择。 */
		readonly choice?: SwarmEndChoice;
	}): Promise<{ readonly session: SwarmSessionDocument }>;
	claimPaths(input: {
		readonly sourceRuntimeSessionId: string;
		readonly sourceTurnId: string;
		readonly toolCallId?: string;
		readonly signal?: AbortSignal;
		readonly paths: readonly string[];
		readonly release?: boolean;
	}): Promise<{ readonly session: SwarmSessionDocument; readonly paths: readonly string[] }>;
	readBoard(input: {
		readonly sourceRuntimeSessionId: string;
		readonly sourceTurnId: string;
		readonly toolCallId?: string;
		readonly signal?: AbortSignal;
		readonly filter?: SwarmBoardQuery;
	}): Promise<{ readonly posts: readonly SwarmBoardPost[]; readonly session?: SwarmSessionDocument }>;
	postBoard(input: {
		readonly sourceRuntimeSessionId: string;
		readonly sourceTurnId: string;
		readonly toolCallId?: string;
		readonly signal?: AbortSignal;
		readonly intent: SwarmBoardPost["intent"];
		readonly text: string;
		readonly to?: readonly string[];
	}): Promise<{ readonly post: SwarmBoardPost }>;
}

export interface SwarmSpawnTaskInput {
	readonly title: string;
	readonly worker?: string;
}

export interface SwarmSpawnWorker {
	readonly name: string;
	readonly brief: string;
	readonly kind: SwarmWorkerKind;
	readonly title?: string;
	readonly model?: string;
	readonly paths?: readonly string[];
	readonly todos?: readonly string[];
}

const workerNameSchema = Type.String({
	minLength: 1,
	maxLength: 32,
	pattern: "^(?!(?:coordinator|all|user)$)[a-z][a-z0-9_-]*$",
	description: "Unique worker name inside the swarm; coordinator, all and user are reserved.",
});

export const SwarmSpawnInputSchema = Type.Object(
	{
		goal: Type.String({ minLength: 1, maxLength: 16_000 }),
		tasks: Type.Optional(
			Type.Array(
				Type.Object(
					{
						title: Type.String({
							minLength: 1,
							maxLength: 16_000,
							description: "Short one-line task title, in the user's language.",
						}),
						worker: Type.Optional(workerNameSchema),
					},
					{ additionalProperties: false },
				),
				{
					maxItems: 128,
					description:
						"Tasks that make up the goal, appended to the task table. Optional worker names this or an earlier worker.",
				},
			),
		),
		workspace: Type.Optional(Type.Union([Type.Literal("copy"), Type.Literal("shared")])),
		workers: Type.Array(
			Type.Object(
				{
					name: workerNameSchema,
					brief: Type.String({ minLength: 1, maxLength: 16_000 }),
					kind: Type.Union([Type.Literal("general"), Type.Literal("readonly"), Type.Literal("verifier")], {
						description:
							"general writes files in a working copy; readonly only reads and reports; verifier checks another worker's result and runs checks.",
					}),
					// title/model/paths 保留 d0ec73c5c1 的刻意放宽：模型常把可选字段传成空字符串/空数组，
					// 这里不收紧 minLength/minItems，避免再次破坏该兼容行为。
					title: Type.Optional(Type.String({ maxLength: 256 })),
					model: Type.Optional(
						Type.String({
							maxLength: 256,
							description:
								"Model key provider/id. Defaults to the swarm worker default model, then the coordinator session model.",
						}),
					),
					paths: Type.Optional(
						Type.Array(Type.String({ minLength: 1, maxLength: 4_096 }), {
							maxItems: 256,
							description: "Files or directories owned by this general worker in shared workspace mode.",
						}),
					),
					todos: Type.Optional(
						Type.Array(Type.String({ minLength: 1, maxLength: 512 }), {
							maxItems: 64,
							description: "Optional todo items prefilled into the worker's own todo list.",
						}),
					),
				},
				// A field the tool does not know fails the call instead of being dropped, so a stale instruction
				// (such as the retired `agentProfile`) is noticed rather than silently ignored.
				{ additionalProperties: false },
			),
			{ minItems: 1, maxItems: 8 },
		),
	},
	{ additionalProperties: false },
);
export type SwarmSpawnInput = Static<typeof SwarmSpawnInputSchema>;

export const SwarmTasksInputSchema = Type.Object(
	{
		tasks: Type.Array(
			Type.Object(
				{
					id: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
					title: Type.Optional(
						Type.String({
							minLength: 1,
							maxLength: 16_000,
							description: "Short one-line task summary shown in the overview and cards.",
						}),
					),
					worker: Type.Optional(workerNameSchema),
					status: Type.Optional(
						Type.Union([
							Type.Literal("pending"),
							Type.Literal("in_progress"),
							Type.Literal("done"),
							Type.Literal("cancelled"),
						]),
					),
				},
				{ additionalProperties: false },
			),
			{ maxItems: 128 },
		),
	},
	{ additionalProperties: false },
);
export type SwarmTasksInput = Static<typeof SwarmTasksInputSchema>;

export const SwarmLandInputSchema = Type.Object(
	{
		worker: Type.String({
			minLength: 1,
			maxLength: 32,
			description: "Worker handle whose working copy should be landed.",
		}),
	},
	{ additionalProperties: false },
);
export type SwarmLandInput = Static<typeof SwarmLandInputSchema>;

export const SwarmUndoLandInputSchema = Type.Object(
	{ landingId: Type.String({ minLength: 1, maxLength: 256 }) },
	{ additionalProperties: false },
);
export type SwarmUndoLandInput = Static<typeof SwarmUndoLandInputSchema>;

export const SwarmRemoveInputSchema = Type.Object(
	{
		worker: Type.String({ minLength: 1, maxLength: 32 }),
		changes: Type.Optional(Type.Union([Type.Literal("land"), Type.Literal("discard")])),
	},
	{ additionalProperties: false },
);
export type SwarmRemoveInput = Static<typeof SwarmRemoveInputSchema>;

export const SwarmEndInputSchema = Type.Object(
	{
		summary: Type.String({ minLength: 1, maxLength: 16_000 }),
		unfinished: Type.Optional(
			Type.Array(Type.Integer({ minimum: 1 }), {
				maxItems: 1_024,
				description: "Task numbers left unfinished; every other open task is marked done.",
			}),
		),
	},
	{ additionalProperties: false },
);
export type SwarmEndInput = Static<typeof SwarmEndInputSchema>;

export const SwarmClaimInputSchema = Type.Object(
	{
		paths: Type.Array(Type.String({ minLength: 1, maxLength: 4_096 }), { minItems: 1, maxItems: 256 }),
		release: Type.Optional(Type.Boolean()),
	},
	{ additionalProperties: false },
);
export type SwarmClaimInput = Static<typeof SwarmClaimInputSchema>;

export const SwarmBoardReadInputSchema = Type.Object(
	{
		from: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
		mentions: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
		afterSeq: Type.Optional(Type.Integer({ minimum: 0 })),
		query: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
		limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
	},
	{ additionalProperties: false },
);
export type SwarmBoardReadInput = Static<typeof SwarmBoardReadInputSchema>;

export const SwarmPostBoardInputSchema = Type.Object(
	{
		to: Type.Array(Type.String({ minLength: 1, maxLength: 64 }), {
			minItems: 1,
			maxItems: 64,
			description:
				"Recipients: worker handles, 'coordinator', or 'all'. A question to the coordinator while answering a task is delivered as inform (echo cut).",
		}),
		intent: Type.Union([Type.Literal("inform"), Type.Literal("question")], {
			description:
				"Use inform for results, status or any message that needs no response. Use question only for genuinely missing information; a question wakes standby recipients.",
		}),
		text: Type.String({ minLength: 1 }),
	},
	{ additionalProperties: false },
);
export type SwarmPostBoardInput = Static<typeof SwarmPostBoardInputSchema>;

/** 模型看到的任务表：只留编号、标题、状态与负责人，不带完整简报与时间戳。 */
export function summarizeTasksForModel(session: SwarmSessionDocument): readonly {
	readonly number: number;
	readonly id: string;
	readonly title: string;
	readonly status: SwarmTask["state"];
	readonly worker?: string;
}[] {
	const handles = new Map(session.workers.map((worker) => [worker.id, worker.handle]));
	return session.tasks.map((task, index) => ({
		number: index + 1,
		id: task.id,
		title: task.title?.trim() || taskTitleFromBrief(undefined, task.objective),
		status: task.state,
		...(task.assignedWorkerId ? { worker: handles.get(task.assignedWorkerId) ?? task.assignedWorkerId } : {}),
	}));
}

/**
 * 模型看到的留言板：只留序号、作者、意图、收件人与正文，去掉投递状态等元数据。
 * 回声切断会把对蜂后的 `question` 降级成 `inform`，这里保留 `echoCut` 布尔信号，
 * 避免模型误以为自己的问题仍会唤醒蜂后。
 */
export function summarizeBoardPostsForModel(
	posts: readonly SwarmBoardPost[],
	session?: SwarmSessionDocument,
): readonly {
	readonly seq?: number;
	readonly from: string;
	readonly intent: SwarmBoardPost["intent"];
	readonly to?: readonly string[];
	readonly text: string;
	readonly source?: SwarmBoardPost["source"];
	readonly echoCut?: true;
	/** 问题被降级成 inform、实际没有唤醒的收件人。 */
	readonly notWoken?: readonly string[];
}[] {
	return posts.map((post) => {
		const author =
			post.authorWorkerId === session?.coordinator.id
				? "coordinator"
				: (session?.workers.find((worker) => worker.id === post.authorWorkerId)?.handle ?? post.authorWorkerId);
		const notWoken = (post.deliveries ?? [])
			.filter((delivery) => delivery.echoCut === true)
			.map((delivery) => delivery.recipient);
		return {
			...(post.seq === undefined ? {} : { seq: post.seq }),
			from: author,
			intent: post.intent,
			...(post.to?.length ? { to: post.to } : {}),
			text: post.text,
			...(post.source && post.source !== "model" ? { source: post.source } : {}),
			...(notWoken.length ? { echoCut: true as const, notWoken } : {}),
		};
	});
}

/**
 * 工具结果的 details 会随消息原样落进会话 JSONL。完整蜂巢文档（含工作树快照、
 * 不断增长的留言板与任务简报）每次调用都重复一份，会把历史越撑越大；这里只保留
 * 一份精简摘要，完整状态由会话 metadata 记录与实时 IPC 提供。
 */
function toolResultDetails(session: SwarmSessionDocument) {
	return {
		id: session.id,
		name: session.name,
		roster: summarizeRosterForModel(session),
		taskCount: session.tasks.length,
		boardCount: session.board.length,
	};
}

export function summarizeRosterForModel(session: SwarmSessionDocument): SwarmRosterForModel {
	const tasksByWorker = new Map<string, string>();
	for (const task of session.tasks) {
		if (task.assignedWorkerId !== undefined && task.state !== "completed" && task.state !== "failed") {
			tasksByWorker.set(task.assignedWorkerId, task.id);
		}
	}
	return {
		coordinator: session.coordinator.id,
		...(session.goal ? { goal: session.goal } : {}),
		status: session.status,
		workers: session.workers
			.filter((worker) => worker.state !== "retired")
			.map((worker) => ({
				handle: worker.handle,
				kind: worker.kind ?? "general",
				state: worker.state,
				...(tasksByWorker.has(worker.id) ? { taskId: tasksByWorker.get(worker.id) } : {}),
			})),
	};
}

export function createSwarmSpawnTool(port: SwarmRuntimePort): RuntimeToolDefinition<SwarmSpawnInput> {
	return {
		name: "swarm_spawn",
		label: "swarm_spawn",
		description:
			"Spawn workers to pursue a goal. The first call opens the swarm on this ordinary session: you become its read-only coordinator and hand file changes, side-effecting commands and MCP tools to workers. Each worker gets a self-contained brief, since workers do not see the coordinator's history. Keep workspace at the default copy for code (each worker edits its own working copy you land later); choose shared only when every file belongs to exactly one general worker and give each its paths. Use readonly for research and verifier to check another worker's result. You own the plan: step it with swarm_tasks and mark tasks done once you accept their results; worker replies reach you on their own. Only the coordinator may spawn; never create a worker for a subagent.",
		inputSchema: SwarmSpawnInputSchema,
		async execute({ sessionId, turnId, toolCallId, input, signal }) {
			const result = await port.spawn({
				sourceRuntimeSessionId: sessionId,
				sourceTurnId: turnId,
				toolCallId,
				signal,
				goal: input.goal,
				...(input.workspace ? { workspace: input.workspace } : {}),
				...(input.tasks ? { tasks: input.tasks } : {}),
				workers: input.workers,
			});
			const roster = summarizeRosterForModel(result.session);
			return {
				content: [{ type: "text", text: JSON.stringify({ workerIds: result.workerIds, roster }) }],
				details: toolResultDetails(result.session),
			};
		},
	};
}

export function createSwarmTasksTool(port: SwarmRuntimePort): RuntimeToolDefinition<SwarmTasksInput> {
	return {
		name: "swarm_tasks",
		label: "swarm_tasks",
		description:
			"Read and update the swarm task table. Each entry creates a task (with title) or edits an existing task by id; fields left out are kept. Status is pending, in_progress, done or cancelled. One invalid entry rejects the whole call. Only the coordinator may change tasks.",
		inputSchema: SwarmTasksInputSchema,
		async execute({ sessionId, turnId, toolCallId, input, signal }) {
			const result = await port.updateTasks({
				sourceRuntimeSessionId: sessionId,
				sourceTurnId: turnId,
				toolCallId,
				signal,
				tasks: input.tasks,
			});
			return {
				content: [
					{
						type: "text",
						text: JSON.stringify({
							tasks: summarizeTasksForModel(result.session),
							roster: summarizeRosterForModel(result.session),
						}),
					},
				],
				details: toolResultDetails(result.session),
			};
		},
	};
}

export function createSwarmLandTool(port: SwarmRuntimePort): RuntimeToolDefinition<SwarmLandInput> {
	return {
		name: "swarm_land",
		label: "swarm_land",
		description:
			"Land one worker's changes into the coordinator directory. It syncs coordinator changes into that worker's copy then three-way merges back. Conflicts stop that worker, keep its copy synced and ask it to resolve; land again afterwards. Only the coordinator may land.",
		inputSchema: SwarmLandInputSchema,
		async execute({ sessionId, turnId, toolCallId, input, signal }) {
			const result = await port.land({
				sourceRuntimeSessionId: sessionId,
				sourceTurnId: turnId,
				toolCallId,
				signal,
				worker: input.worker,
			});
			return {
				content: [{ type: "text", text: JSON.stringify({ results: result.results }) }],
				details: toolResultDetails(result.session),
			};
		},
	};
}

export function createSwarmUndoLandTool(port: SwarmRuntimePort): RuntimeToolDefinition<SwarmUndoLandInput> {
	return {
		name: "swarm_undo_land",
		label: "swarm_undo_land",
		description:
			"Undo one previous landing by its landing id, restoring the coordinator directory to the snapshot taken before that landing. Only the coordinator may undo a landing.",
		inputSchema: SwarmUndoLandInputSchema,
		async execute({ sessionId, turnId, toolCallId, input, signal }) {
			const result = await port.undoLand({
				sourceRuntimeSessionId: sessionId,
				sourceTurnId: turnId,
				toolCallId,
				signal,
				landingId: input.landingId,
			});
			return {
				content: [{ type: "text", text: JSON.stringify({ undone: input.landingId }) }],
				details: toolResultDetails(result.session),
			};
		},
	};
}

export function createSwarmRemoveTool(port: SwarmRuntimePort): RuntimeToolDefinition<SwarmRemoveInput> {
	return {
		name: "swarm_remove",
		label: "swarm_remove",
		description:
			"Retire a worker. With unlanded changes choose changes=land to land them first (conflicts keep the worker active) or changes=discard to drop them. Retired workers cannot be messaged or reused. Only the coordinator may remove a worker.",
		inputSchema: SwarmRemoveInputSchema,
		async execute({ sessionId, turnId, toolCallId, input, signal }) {
			const result = await port.removeWorker({
				sourceRuntimeSessionId: sessionId,
				sourceTurnId: turnId,
				toolCallId,
				signal,
				worker: input.worker,
				...(input.changes ? { changes: input.changes } : {}),
			});
			return {
				content: [{ type: "text", text: JSON.stringify({ session: summarizeRosterForModel(result.session) }) }],
				details: toolResultDetails(result.session),
			};
		},
	};
}

export function createSwarmEndTool(port: SwarmRuntimePort): RuntimeToolDefinition<SwarmEndInput> {
	return {
		name: "swarm_end",
		label: "swarm_end",
		description:
			"End the swarm with a short user-facing summary. Workers are retired, the task numbers listed in unfinished stay open and every other open task is marked done; the coordinator session becomes writable again. Only the coordinator may end the swarm.",
		inputSchema: SwarmEndInputSchema,
		async execute({ sessionId, turnId, toolCallId, input, signal }) {
			const result = await port.endSwarm({
				sourceRuntimeSessionId: sessionId,
				sourceTurnId: turnId,
				toolCallId,
				signal,
				summary: input.summary,
				...(input.unfinished ? { unfinished: input.unfinished } : {}),
			});
			const ending = result.session.status === "ending";
			return {
				content: [
					{
						type: "text",
						text: JSON.stringify(
							ending
								? {
										ended: false,
										awaitingUserChoice: true,
										summary: input.summary,
										unlanded: result.session.workers
											.filter((worker) => (worker.unlandedFiles ?? 0) > 0)
											.map((worker) => worker.handle),
									}
								: { ended: true, summary: input.summary },
						),
					},
				],
				details: toolResultDetails(result.session),
			};
		},
	};
}

export function createSwarmClaimTool(port: SwarmRuntimePort): RuntimeToolDefinition<SwarmClaimInput> {
	return {
		name: "swarm_claim",
		label: "swarm_claim",
		description:
			"Declare or release the files or directories (relative to the coordinator directory) this worker may write in shared workspace mode. Overlapping another worker's claim fails and lists the owner.",
		inputSchema: SwarmClaimInputSchema,
		async execute({ sessionId, turnId, toolCallId, input, signal }) {
			const result = await port.claimPaths({
				sourceRuntimeSessionId: sessionId,
				sourceTurnId: turnId,
				toolCallId,
				signal,
				paths: input.paths,
				...(input.release !== undefined ? { release: input.release } : {}),
			});
			return {
				content: [{ type: "text", text: JSON.stringify({ paths: result.paths }) }],
				details: toolResultDetails(result.session),
			};
		},
	};
}

export function createBoardReadTool(port: SwarmRuntimePort): RuntimeToolDefinition<SwarmBoardReadInput> {
	return {
		name: "board_read",
		label: "board_read",
		description:
			"Read the full swarm message board without truncation. Filter by author (from), recipient (mentions), sequence number (afterSeq) or keyword (query); defaults to the latest 20 posts, max 100. Read-only.",
		inputSchema: SwarmBoardReadInputSchema,
		async execute({ sessionId, turnId, toolCallId, input, signal }) {
			const { posts, session } = await port.readBoard({
				sourceRuntimeSessionId: sessionId,
				sourceTurnId: turnId,
				toolCallId,
				signal,
				filter: {
					...(input.from ? { from: input.from } : {}),
					...(input.mentions ? { mentions: input.mentions } : {}),
					...(input.afterSeq !== undefined ? { afterSeq: input.afterSeq } : {}),
					...(input.query ? { query: input.query } : {}),
					...(input.limit !== undefined ? { limit: input.limit } : {}),
				},
			});
			return {
				content: [{ type: "text", text: JSON.stringify({ posts: summarizeBoardPostsForModel(posts, session) }) }],
				details: { posts },
			};
		},
	};
}

export function createBoardPostTool(port: SwarmRuntimePort): RuntimeToolDefinition<SwarmPostBoardInput> {
	return {
		name: "board_post",
		label: "board_post",
		description:
			"Post a message to the swarm message board, visible to the coordinator and every worker. Use intent=inform for results and status; use intent=question only when you need a named member to respond (a question wakes standby recipients; a worker's question to the coordinator while answering a task is delivered as inform). Your final reply is returned automatically, so do not repost it.",
		inputSchema: SwarmPostBoardInputSchema,
		async execute({ sessionId, turnId, toolCallId, input, signal }) {
			const result = await port.postBoard({
				sourceRuntimeSessionId: sessionId,
				sourceTurnId: turnId,
				toolCallId,
				signal,
				intent: input.intent,
				text: input.text,
				to: input.to,
			});
			const notWoken = (result.post.deliveries ?? [])
				.filter((delivery) => delivery.echoCut === true)
				.map((delivery) => delivery.recipient);
			return {
				content: [
					{
						type: "text",
						text: JSON.stringify({
							postId: result.post.id,
							seq: result.post.seq,
							echoCut: notWoken.length > 0,
							...(notWoken.length > 0 ? { notWoken } : {}),
						}),
					},
				],
				details: result.post,
			};
		},
	};
}
