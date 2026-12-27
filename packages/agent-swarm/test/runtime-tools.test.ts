import { Value } from "@sinclair/typebox/value";
import { describe, expect, it } from "vitest";
import type { SwarmBoardPost, SwarmSessionDocument } from "../src/contracts.js";
import {
	SwarmBoardReadInputSchema,
	SwarmClaimInputSchema,
	SwarmEndInputSchema,
	SwarmLandInputSchema,
	SwarmPostBoardInputSchema,
	SwarmRemoveInputSchema,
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
			},
		]);
	});
});
