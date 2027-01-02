import { Value } from "@sinclair/typebox/value";
import { describe, expect, it } from "vitest";
import type { SwarmBoardPost, SwarmSessionDocument } from "../src/contracts.js";
import {
	createBoardPostTool,
	createBoardReadTool,
	createSwarmSpawnTool,
	createSwarmTasksTool,
	SwarmBoardReadInputSchema,
	SwarmClaimInputSchema,
	SwarmEndInputSchema,
	SwarmLandInputSchema,
	SwarmPostBoardInputSchema,
	SwarmRemoveInputSchema,
	type SwarmRuntimePort,
	SwarmSpawnInputSchema,
	SwarmTasksInputSchema,
	SwarmUndoLandInputSchema,
	summarizeBoardPostsForModel,
	summarizeRosterForModel,
	summarizeTasksForModel,
} from "../src/runtime-tools.js";

const session = (overrides: Partial<SwarmSessionDocument> = {}): SwarmSessionDocument => ({
	schemaVersion: 1,
	id: "swarm-1",
	name: "Swarm",
	goal: "ship it",
	cwd: "/work",
	workspaceMode: "copy",
	status: "running",
	coordinator: { id: "coordinator", sessionId: "q" },
	workers: [
		{ id: "w1", handle: "builder", sessionId: "w1", state: "running" },
		{ id: "w2", handle: "researcher", sessionId: "w2", kind: "readonly", state: "idle" },
	],
	tasks: [
		{ id: "t1", objective: "build the module", assignedWorkerId: "w1", state: "running", createdAt: 0, updatedAt: 0 },
		{ id: "t2", objective: "gather facts", state: "queued", createdAt: 0, updatedAt: 0 },
	],
	board: [],
	createdAt: 0,
	updatedAt: 0,
	...overrides,
});

describe("swarm tool input schemas", () => {
	it("accepts a valid spawn with kinds, model and paths and rejects invalid names", () => {
		expect(
			Value.Check(SwarmSpawnInputSchema, {
				goal: "ship the feature",
				workers: [
					{ name: "builder", brief: "build", kind: "general", title: "构建", model: "provider/model" },
					{ name: "reviewer", brief: "check", kind: "verifier" },
				],
			}),
		).toBe(true);
		expect(
			Value.Check(SwarmSpawnInputSchema, {
				goal: "ship",
				workspace: "shared",
				tasks: [{ title: "build the module", worker: "builder" }],
				workers: [
					{
						name: "builder",
						brief: "build",
						kind: "general",
						paths: ["src"],
						todos: ["read the schema", "write the handler"],
					},
				],
			}),
		).toBe(true);
		expect(Value.Check(SwarmSpawnInputSchema, { goal: "g", workers: [] })).toBe(false);
		expect(Value.Check(SwarmSpawnInputSchema, { goal: "g", workers: [{ name: "builder" }] })).toBe(false);
		expect(Value.Check(SwarmSpawnInputSchema, { goal: "g", workers: [{ name: "builder", brief: "b" }] })).toBe(false);
		expect(
			Value.Check(SwarmSpawnInputSchema, { goal: "g", workers: [{ name: "builder", brief: "b", kind: "general" }] }),
		).toBe(true);
		expect(Value.Check(SwarmSpawnInputSchema, { goal: "g", workers: [{ name: "Bad Name", brief: "b" }] })).toBe(
			false,
		);
		expect(Value.Check(SwarmSpawnInputSchema, { goal: "g", workers: [{ name: "coordinator", brief: "b" }] })).toBe(
			false,
		);
		expect(Value.Check(SwarmSpawnInputSchema, { goal: "g", workers: [{ name: "all", brief: "b" }] })).toBe(false);
		expect(Value.Check(SwarmSpawnInputSchema, { goal: "g", workers: [{ name: "user", brief: "b" }] })).toBe(false);
		expect(
			Value.Check(SwarmSpawnInputSchema, { goal: "g", workers: [{ name: "builder", brief: "b", kind: "boss" }] }),
		).toBe(false);
	});

	it("rejects unknown root or task fields while keeping the historical empty optional spawn fields", () => {
		expect(
			Value.Check(SwarmSpawnInputSchema, {
				goal: "ship",
				notes: "unknown top-level field",
				workers: [{ name: "builder", brief: "build", kind: "general" }],
			}),
		).toBe(false);
		expect(
			Value.Check(SwarmSpawnInputSchema, {
				goal: "ship",
				tasks: [{ title: "build", worker: "builder", id: "task:1", status: "pending" }],
				workers: [{ name: "builder", brief: "build", kind: "general" }],
			}),
		).toBe(false);
		// d0ec73c5c1「修复空可选字段校验」：模型传空字符串/空数组时仍须可用。
		expect(
			Value.Check(SwarmSpawnInputSchema, {
				goal: "ship",
				workers: [
					{
						name: "builder",
						brief: "build",
						kind: "general",
						title: "",
						model: "",
						paths: [],
						todos: [],
					},
				],
			}),
		).toBe(true);
		expect(
			Value.Check(SwarmSpawnInputSchema, {
				goal: "ship",
				workers: [
					{
						name: "builder",
						brief: "build",
						kind: "general",
						title: "构建",
						model: "provider/model",
						paths: ["src"],
						todos: [],
					},
				],
			}),
		).toBe(true);
		expect(
			Value.Check(SwarmSpawnInputSchema, {
				goal: "ship",
				workers: [{ name: "builder", brief: "build", kind: "general", agentProfile: "builder" }],
			}),
		).toBe(false);
	});

	it("validates task edits", () => {
		expect(Value.Check(SwarmTasksInputSchema, { tasks: [] })).toBe(true);
		expect(
			Value.Check(SwarmTasksInputSchema, {
				tasks: [
					{ id: "task:1", status: "done" },
					{ title: "new", worker: "builder" },
				],
			}),
		).toBe(true);
		expect(Value.Check(SwarmTasksInputSchema, { tasks: [{ status: "weird" }] })).toBe(false);
	});

	it("keeps land, undo, remove, end and claim schemas closed", () => {
		expect(Value.Check(SwarmLandInputSchema, {})).toBe(false);
		expect(Value.Check(SwarmLandInputSchema, { worker: "builder" })).toBe(true);
		expect(Value.Check(SwarmUndoLandInputSchema, { landingId: "l1" })).toBe(true);
		expect(Value.Check(SwarmRemoveInputSchema, { worker: "builder", changes: "discard" })).toBe(true);
		expect(Value.Check(SwarmRemoveInputSchema, { worker: "builder", changes: "keep" })).toBe(false);
		expect(Value.Check(SwarmEndInputSchema, { summary: "done" })).toBe(true);
		expect(Value.Check(SwarmEndInputSchema, { summary: "done", unfinished: [2] })).toBe(true);
		expect(Value.Check(SwarmEndInputSchema, { summary: "done", unfinished: ["unfinished"] })).toBe(false);
		expect(Value.Check(SwarmEndInputSchema, { summary: "" })).toBe(false);
		expect(Value.Check(SwarmClaimInputSchema, { paths: ["src"] })).toBe(true);
		expect(Value.Check(SwarmClaimInputSchema, { paths: [] })).toBe(false);
	});

	it("validates board post and board read schemas", () => {
		expect(Value.Check(SwarmPostBoardInputSchema, { intent: "inform", text: "done" })).toBe(false);
		expect(Value.Check(SwarmPostBoardInputSchema, { intent: "inform", text: "done", to: ["coordinator"] })).toBe(
			true,
		);
		expect(Value.Check(SwarmPostBoardInputSchema, { intent: "question", text: "need input", to: ["builder"] })).toBe(
			true,
		);
		expect(Value.Check(SwarmPostBoardInputSchema, { intent: "question", text: "x", to: [] })).toBe(false);
		expect(Value.Check(SwarmPostBoardInputSchema, { intent: "spam", text: "x" })).toBe(false);
		// 与参考实现一致：帖子正文不在工具层截断，超长内容也能发。
		expect(
			Value.Check(SwarmPostBoardInputSchema, {
				intent: "inform",
				text: "x".repeat(20_000),
				to: ["coordinator"],
			}),
		).toBe(true);
		expect(Value.Check(SwarmBoardReadInputSchema, {})).toBe(true);
		expect(
			Value.Check(SwarmBoardReadInputSchema, {
				from: "builder",
				mentions: "coordinator",
				afterSeq: 3,
				query: "done",
				limit: 50,
			}),
		).toBe(true);
		expect(Value.Check(SwarmBoardReadInputSchema, { limit: 101 })).toBe(false);
		expect(Value.Check(SwarmBoardReadInputSchema, { afterSeq: -1 })).toBe(false);
	});
});

describe("summarizeRosterForModel", () => {
	it("maps active tasks to workers, includes kinds and omits retired workers", () => {
		const roster = summarizeRosterForModel(
			session({
				workers: [
					{ id: "w1", handle: "builder", sessionId: "w1", kind: "general", state: "running" },
					{ id: "w2", handle: "researcher", sessionId: "w2", kind: "readonly", state: "retired" },
				],
				tasks: [
					{ id: "t1", objective: "a", assignedWorkerId: "w1", state: "running", createdAt: 0, updatedAt: 0 },
					{ id: "t2", objective: "b", assignedWorkerId: "w2", state: "cancelled", createdAt: 0, updatedAt: 0 },
				],
			}),
		);
		expect(roster.coordinator).toBe("coordinator");
		expect(roster.goal).toBe("ship it");
		expect(roster.status).toBe("running");
		expect(roster.workers).toEqual([{ handle: "builder", kind: "general", state: "running", taskId: "t1" }]);
	});
});

describe("model-facing task and board summaries", () => {
	it("strips long objectives, timestamps and delivery metadata", () => {
		const current = session({
			workers: [{ id: "w1", handle: "builder", sessionId: "w1", state: "running" }],
			tasks: [
				{
					id: "t1",
					title: "Build API",
					objective: "x".repeat(2_000),
					assignedWorkerId: "w1",
					state: "running",
					createdAt: 1,
					updatedAt: 2,
				},
			],
		});
		expect(summarizeTasksForModel(current)).toEqual([
			{ number: 1, id: "t1", title: "Build API", status: "running", worker: "builder" },
		]);
		const posts: SwarmBoardPost[] = [
			{
				id: "post-1",
				seq: 3,
				authorWorkerId: "w1",
				text: "done",
				intent: "question",
				to: ["coordinator"],
				deliveries: [
					{ recipientId: "coordinator", recipient: "coordinator", intent: "question", status: "pending" },
				],
				source: "auto-return",
				timestamp: 123,
			},
		];
		expect(summarizeBoardPostsForModel(posts, current)).toEqual([
			{ seq: 3, from: "builder", intent: "question", to: ["coordinator"], text: "done", source: "auto-return" },
		]);
	});

	it("keeps an echoCut flag on posts whose question was downgraded to inform", () => {
		const current = session({
			workers: [{ id: "w1", handle: "builder", sessionId: "w1", state: "running" }],
		});
		const posts: SwarmBoardPost[] = [
			{
				id: "post-2",
				seq: 4,
				authorWorkerId: "w1",
				text: "please confirm",
				intent: "question",
				to: ["coordinator"],
				deliveries: [
					{
						recipientId: "coordinator",
						recipient: "coordinator",
						intent: "inform",
						status: "pending",
						echoCut: true,
					},
				],
				source: "model",
				timestamp: 124,
			},
		];
		expect(summarizeBoardPostsForModel(posts, current)).toEqual([
			{
				seq: 4,
				from: "builder",
				intent: "question",
				to: ["coordinator"],
				text: "please confirm",
				echoCut: true,
				notWoken: ["coordinator"],
			},
		]);
	});

	it("names the recipients a board_post did not wake when the question was echo-cut", async () => {
		const post: SwarmBoardPost = {
			id: "post-3",
			seq: 5,
			authorWorkerId: "w1",
			text: "please confirm",
			intent: "question",
			to: ["coordinator", "researcher"],
			deliveries: [
				{
					recipientId: "coordinator",
					recipient: "coordinator",
					intent: "inform",
					status: "pending",
					echoCut: true,
				},
				{
					recipientId: "w2",
					recipient: "researcher",
					intent: "question",
					status: "pending",
				},
			],
			source: "model",
			timestamp: 125,
		};
		const tool = createBoardPostTool({
			postBoard: async () => ({ post }),
		} as unknown as SwarmRuntimePort);
		const result = await tool.execute({
			sessionId: "w1-session",
			turnId: "turn-1",
			toolCallId: "call-1",
			input: { intent: "question", text: "please confirm", to: ["coordinator", "researcher"] },
			signal: new AbortController().signal,
		});
		const part = result.content[0] as { type: string; text: string };
		expect(JSON.parse(part.text)).toEqual({ postId: "post-3", seq: 5, echoCut: true, notWoken: ["coordinator"] });
	});
});

describe("swarm tool result details", () => {
	it("stores only a compact summary instead of the full hive document", async () => {
		const snapshot = { files: { "big.txt": "x".repeat(1_000) } };
		const current = session({
			workers: [
				{
					id: "w1",
					handle: "builder",
					sessionId: "w1",
					state: "running",
					baseSnapshot: snapshot,
					baseSnapshotRef: "ref-base",
				},
			],
			landings: [
				{
					id: "landing-1",
					workerId: "w1",
					files: ["a.txt"],
					status: "landed",
					undoSnapshot: snapshot,
					undoSnapshotRef: "ref-undo",
					discardSnapshot: snapshot,
					discardSnapshotRef: "ref-discard",
					at: 1,
				},
			],
		});
		const port = {
			spawn: async () => ({ workerIds: ["worker-1"], session: current }),
			updateTasks: async () => ({ session: current }),
		} as unknown as SwarmRuntimePort;
		const context = {
			sessionId: "coordinator-session",
			turnId: "turn-1",
			toolCallId: "call-1",
			signal: new AbortController().signal,
		};
		const spawn = await createSwarmSpawnTool(port).execute({
			...context,
			input: { goal: "ship", workers: [{ name: "builder", brief: "build" }] },
		});
		const tasks = await createSwarmTasksTool(port).execute({ ...context, input: { tasks: [] } });
		for (const result of [spawn, tasks]) {
			const details = result.details as {
				id: string;
				roster: { coordinator: string; status: string; workers: unknown[] };
				taskCount: number;
				boardCount: number;
			};
			expect(details).toEqual({
				id: "swarm-1",
				name: "Swarm",
				roster: {
					coordinator: "coordinator",
					goal: "ship it",
					status: "running",
					workers: [{ handle: "builder", kind: "general", state: "running", taskId: "t1" }],
				},
				taskCount: 2,
				boardCount: 0,
			});
			const persisted = JSON.stringify(details);
			expect(persisted).not.toContain("big.txt");
			expect(persisted).not.toContain("baseSnapshot");
			expect(persisted).not.toContain("undoSnapshot");
			expect(persisted).not.toContain("discardSnapshot");
			expect(persisted).not.toContain("landing-1");
		}
		// 运行期合并仍然需要原始会话上的快照，不能被就地删掉。
		expect(current.workers[0]?.baseSnapshot).toEqual(snapshot);
	});
});

describe("swarm board tool results", () => {
	it("board_read keeps full post text in both model content and details", async () => {
		const longText = "完整留言内容".repeat(2000);
		const post: SwarmBoardPost = {
			id: "post-1",
			seq: 7,
			authorWorkerId: "w1",
			text: longText,
			intent: "inform",
			to: ["coordinator"],
			source: "model",
			timestamp: 100,
		};
		const tool = createBoardReadTool({
			readBoard: async () => ({ posts: [post], session: session() }),
		} as unknown as SwarmRuntimePort);
		const result = await tool.execute({
			sessionId: "coordinator-session",
			turnId: "turn-1",
			toolCallId: "call-1",
			input: {},
			signal: new AbortController().signal,
		});
		const part = result.content[0] as { type: string; text: string };
		const payload = JSON.parse(part.text) as { posts: Array<{ text: string; from: string }> };
		expect(payload.posts[0]).toMatchObject({ from: "builder", text: longText });
		expect((result.details as { posts: SwarmBoardPost[] }).posts[0]?.text).toBe(longText);
	});
});
