import type { SwarmBoardPost } from "@astravia/agent-swarm";
import type { HistoryEntry } from "@astravia/runtime-core";
import { describe, expect, it, vi } from "vitest";
import { toRemotePost, toRemoteSwarm, toRemoteSwarmDetail } from "./remote-swarm.js";
import {
	createSwarmHost,
	swarmDocument,
	swarmLanding,
	swarmPost,
	swarmTask,
	swarmWorker,
} from "./remote-swarm.testing.js";
import { readEarlierSwarm, readSwarmBoard, readSwarmRecord, runSwarmAction } from "./remote-swarm-requests.js";

const userEntry = (id: string, text: string) =>
	({ type: "message", entryId: id, message: { role: "user", content: text, timestamp: 1 } }) as HistoryEntry;

describe("toRemoteSwarm", () => {
	it("maps old worker states, todos, unlanded files and zero spend in dispatch order", () => {
		const session = swarmDocument(
			[
				swarmWorker("api", {
					state: "running",
					workingCopyPath: "/copy/api",
					todosProgress: [
						{ content: "build", status: "done" },
						{ content: "test", status: "in_progress" },
					],
					unlandedFiles: 2,
				}),
				swarmWorker("ui", { state: "running", waitingFor: { what: "npm test", since: 1_000 } }),
				swarmWorker("merge", { state: "idle", blockedReason: "sync-conflict", blockedFiles: 3 }),
				swarmWorker("fetch", { state: "failed" }),
				swarmWorker("done", { state: "completed" }),
				swarmWorker("old", { state: "retired" }),
			],
			{ status: "running" },
		);

		expect(toRemoteSwarm(session)).toEqual({
			phase: "running",
			costTotal: 0,
			mayExcludeExternalCost: false,
			unlandedFileCount: 2,
			members: [
				{
					name: "api",
					colorIndex: 0,
					state: { kind: "working" },
					todo: { done: 1, total: 2 },
					costTotal: 0,
				},
				{
					name: "ui",
					colorIndex: 1,
					state: { kind: "waiting", on: "command", label: "npm test", since: 1_000 },
					costTotal: 0,
				},
				{
					name: "merge",
					colorIndex: 2,
					state: { kind: "blocked", reason: "sync-conflict", files: 3 },
					costTotal: 0,
				},
				{ name: "fetch", colorIndex: 3, state: { kind: "blocked", reason: "request-failed" }, costTotal: 0 },
				{ name: "done", colorIndex: 4, state: { kind: "idle" }, costTotal: 0 },
				{ name: "old", colorIndex: 5, state: { kind: "retired" }, costTotal: 0 },
			],
		});
	});

	it("says why a swarm paused and shows every live member paused", () => {
		const session = swarmDocument(
			[swarmWorker("api", { state: "running" }), swarmWorker("old", { state: "retired" })],
			{
				status: "paused",
				pauseReason: "app-restart",
				pausedAt: 5,
			},
		);
		expect(toRemoteSwarm(session)).toMatchObject({
			phase: "paused",
			pauseReason: "app-restart",
			members: [
				{ name: "api", state: { kind: "paused" } },
				{ name: "old", state: { kind: "retired" } },
			],
		});
		expect(toRemoteSwarm(swarmDocument([], { status: "running" }))).not.toHaveProperty("pauseReason");
	});

	it("reports no swarm on the card once it ended, but keeps it for the panel", () => {
		for (const status of ["completed", "failed", "cancelled"] as const) {
			const ended = swarmDocument([swarmWorker("api", { state: "retired" })], { status });
			expect(toRemoteSwarm(ended)).toBeNull();
			expect(toRemoteSwarmDetail(ended)).toMatchObject({ phase: "ended", members: [{ name: "api" }] });
		}
		expect(toRemoteSwarm(null)).toBeNull();
		expect(toRemoteSwarmDetail(null)).toBeNull();
	});
});

describe("toRemoteSwarmDetail", () => {
	it("maps goal, tasks, queen, landings and earlier swarms, keeping private paths off the wire", () => {
		const session = swarmDocument(
			[
				swarmWorker("api", {
					title: "预订接口",
					todosProgress: [{ content: "建表", status: "done" }],
					unlandedFiles: 2,
					workingCopyPath: "/copy/api",
					paths: ["src/api"],
					sessionPath: "/private/sessions/api.jsonl",
					unfinishedTurn: true,
					kind: "general",
				}),
				swarmWorker("verify", { kind: "verifier" }),
			],
			{
				workspaceMode: "shared",
				status: "completed",
				goal: "在线预订",
				createdAt: 1_000,
				board: [swarmPost({ seq: 3 }), swarmPost({ seq: 7 })],
				tasks: [
					swarmTask("t1", { title: "做表单", assignedWorkerId: "worker-api", state: "completed" }),
					swarmTask("t2", { objective: "核实结果", state: "failed" }),
					swarmTask("t3", { objective: "等待", state: "queued" }),
					swarmTask("t4", { objective: "取消", state: "cancelled" }),
				],
				landings: [
					swarmLanding({
						id: "l2",
						at: 20,
						files: ["b.ts"],
						kind: "landed",
						status: "undone",
						verdictOutdated: true,
					}),
					swarmLanding({ id: "l1", at: 10, files: ["a.ts"], kind: "landed", status: "landed", verified: true }),
					swarmLanding({ id: "d1", at: 30, files: [], kind: "discarded", status: "discarded" }),
				],
			},
		);
		const earlier = swarmDocument([swarmWorker("docs", { state: "retired" })], {
			id: "swarm-0",
			createdAt: 100,
			updatedAt: 200,
			status: "completed",
		});

		const remote = toRemoteSwarmDetail(session, [earlier]);
		expect(remote).toMatchObject({
			phase: "ended",
			members: [
				{
					name: "api",
					detail: {
						kind: "general",
						title: "预订接口",
						todos: [{ content: "建表", status: "done" }],
						unlandedFiles: 2,
						sharedPaths: ["src/api"],
						hasRecord: true,
						unfinished: true,
					},
				},
				{ name: "verify", detail: { kind: "verifier", hasRecord: false, unfinished: false } },
			],
			detail: {
				swarmId: "swarm-1",
				startedAt: 1_000,
				goal: "在线预订",
				queen: "standby",
				lastPostSeq: 7,
				tasks: [
					{ id: 1, title: "做表单", worker: "api", status: "done" },
					{ id: 2, title: "核实结果", worker: null, status: "cancelled" },
					{ id: 3, title: "等待", worker: null, status: "pending" },
					{ id: 4, title: "取消", worker: null, status: "cancelled" },
				],
				landings: [
					{
						id: "l1",
						worker: "api",
						kind: "landed",
						verdict: "verified",
						reverted: false,
						files: ["a.ts"],
						fileCount: 1,
					},
					{
						id: "l2",
						worker: "api",
						kind: "landed",
						verdict: "outdated",
						reverted: true,
						files: ["b.ts"],
						fileCount: 1,
					},
					{
						id: "d1",
						worker: "api",
						kind: "discarded",
						verdict: "none",
						reverted: false,
						files: [],
						fileCount: 0,
					},
				],
				earlier: [{ swarmId: "swarm-0", startedAt: 100, endedAt: 200 }],
			},
		});
		const wire = JSON.stringify(remote);
		expect(wire).not.toContain("/private/");
		expect(wire).not.toContain("undoSnapshot");
	});

	it("keeps the newest landings' files when there are too many to send on every change", () => {
		const files = (count: number) => Array.from({ length: count }, (_, index) => `f${index}.ts`);
		const session = swarmDocument([], {
			landings: [
				swarmLanding({ id: "old", at: 1, files: files(500) }),
				swarmLanding({ id: "new", at: 2, files: files(400) }),
			],
		});
		const landings = toRemoteSwarmDetail(session)?.detail?.landings ?? [];
		expect(landings.map((landing) => [landing.id, landing.files.length, landing.fileCount])).toEqual([
			["old", 200, 500],
			["new", 400, 400],
		]);
	});
});

describe("toRemotePost", () => {
	it("maps messages, legacy auto-return replies, directives and system events", () => {
		const session = swarmDocument([swarmWorker("api")]);
		const map = (post: Partial<SwarmBoardPost>) => toRemotePost(session, swarmPost(post), post.seq ?? 1);

		expect(map({ seq: 4, authorWorkerId: "worker-api", to: ["all"], intent: "question", text: "?" })).toEqual({
			seq: 4,
			at: 10,
			kind: "message",
			from: "api",
			to: ["all"],
			intent: "question",
			text: "?",
		});
		expect(
			map({ source: "auto-return", authorWorkerId: "worker-api", to: ["coordinator"], text: "ok" }),
		).toMatchObject({
			kind: "message",
			intent: "reply",
		});
		expect(
			map({
				source: "system",
				system: { kind: "directive", worker: "api", excerpt: "快点" },
				to: undefined,
				deliveries: [],
			}),
		).toMatchObject({ kind: "event", event: "directive", worker: "api", excerpt: "快点" });
		const system = (event: NonNullable<SwarmBoardPost["system"]>) =>
			map({ source: "system", system: event, to: undefined, deliveries: [] });
		expect(system({ kind: "landed", worker: "api", files: 2, verdict: "verified" })).toMatchObject({
			event: "landed",
			worker: "api",
			files: 2,
			verdict: "verified",
		});
		expect(system({ kind: "discarded", worker: "api" })).toMatchObject({ event: "discarded" });
		expect(system({ kind: "retired", worker: "api" })).toMatchObject({ event: "retired" });
		expect(system({ kind: "conflict", worker: "api", files: 1 })).toMatchObject({ event: "conflict", files: 1 });
		// Old records without seq get their order as sequence.
		expect(toRemotePost(session, swarmPost({ seq: undefined }), 9)).toMatchObject({ seq: 9 });
	});
});

describe("remote swarm requests", () => {
	it("pages the old board newest-first, older-first by beforeSeq, and keeps range over hidden posts", async () => {
		const session = swarmDocument([swarmWorker("api")], {
			board: [
				swarmPost({ seq: 1, authorWorkerId: "worker-api", to: ["coordinator"], text: "first" }),
				swarmPost({ seq: 2, authorWorkerId: "worker-api", to: ["coordinator"], text: "second" }),
				swarmPost({ seq: 3, authorWorkerId: "worker-api", to: ["coordinator"], text: "third" }),
			],
		});
		const { host } = createSwarmHost({ current: session });

		expect(await readSwarmBoard(host, "rt-work", { limit: 1 })).toMatchObject({
			posts: [{ seq: 3, text: "third" }],
			range: { first: 3, last: 3 },
			hasMore: true,
		});
		expect(await readSwarmBoard(host, "rt-work", { beforeSeq: 3, limit: 2 })).toMatchObject({
			posts: [{ seq: 1 }, { seq: 2 }],
			range: { first: 1, last: 2 },
			hasMore: false,
		});
		expect(await readSwarmBoard(host, "rt-work", { afterSeq: 0, limit: 1 })).toMatchObject({
			posts: [{ seq: 1 }],
			range: { first: 1, last: 1 },
			hasMore: true,
		});
		expect(await readSwarmBoard(host, "rt-work", { afterSeq: 3 })).toEqual({
			posts: [],
			range: null,
			hasMore: false,
		});
	});

	it("cuts an oversized board page to one frame and validates paging fields", async () => {
		const session = swarmDocument([swarmWorker("api")], {
			board: [
				swarmPost({ seq: 1, authorWorkerId: "worker-api", text: "长".repeat(30_000) }),
				swarmPost({ seq: 2, authorWorkerId: "worker-api", text: "长".repeat(30_000) }),
			],
		});
		const { host } = createSwarmHost({ current: session });
		expect(await readSwarmBoard(host, "rt-work", {})).toMatchObject({
			range: { first: 2, last: 2 },
			hasMore: true,
		});
		expect(await readSwarmBoard(host, "rt-work", { afterSeq: 0 })).toMatchObject({
			range: { first: 1, last: 1 },
			hasMore: true,
		});
		await expect(readSwarmBoard(host, "rt-work", { limit: -1 })).rejects.toMatchObject({ code: "invalid_frame" });
	});

	it("reads an earlier swarm's view, board and worker record by id", async () => {
		const earlier = swarmDocument([swarmWorker("docs", { sessionPath: "/sessions/docs.jsonl" })], {
			id: "swarm-0",
			createdAt: 100,
			updatedAt: 200,
			status: "completed",
			board: [
				swarmPost({ seq: 1, authorWorkerId: "coordinator:swarm-1", to: ["docs"], text: "上一次任务" }),
				swarmPost({ seq: 2, authorWorkerId: "worker-docs", to: ["coordinator"], text: "已完成" }),
			],
		});
		const current = swarmDocument([swarmWorker("api")], { id: "swarm-1", createdAt: 1_000 });
		const { host, historyFiles } = createSwarmHost({ current, earlier: [earlier] });
		historyFiles.set("/sessions/docs.jsonl", [userEntry("u1", "上次"), userEntry("u2", "继续")]);

		expect(await readEarlierSwarm(host, "rt-work", { swarmId: "swarm-0" })).toMatchObject({
			swarm: { phase: "ended", members: [{ name: "docs" }], detail: { swarmId: "swarm-0" } },
		});
		expect(await readSwarmBoard(host, "rt-work", { swarmId: "swarm-0" })).toMatchObject({
			posts: [
				{ seq: 1, text: "上一次任务" },
				{ seq: 2, text: "已完成" },
			],
		});
		const runtime = {
			readSessionHistoryFromFile: vi.fn(() => ({ history: historyFiles.get("/sessions/docs.jsonl") ?? [] })),
		};
		expect(await readSwarmRecord(host, runtime, "rt-work", { swarmId: "swarm-0", worker: "docs", limit: 1 })).toEqual(
			{
				brief: "上一次任务",
				entries: [expect.objectContaining({ id: "u2", kind: "user", text: "继续" })],
				hasMore: true,
			},
		);
		expect(
			await readSwarmRecord(host, runtime, "rt-work", {
				swarmId: "swarm-0",
				worker: "docs",
				limit: 1,
				before: "u2",
			}),
		).toMatchObject({ entries: [{ id: "u1" }], hasMore: false });
		await expect(readEarlierSwarm(host, "rt-work", { swarmId: "nope" })).rejects.toMatchObject({ code: "not_found" });
		await expect(readSwarmRecord(host, runtime, "rt-work", { worker: "docs" })).rejects.toMatchObject({
			code: "not_found",
		});
		await expect(readSwarmRecord(host, runtime, "rt-work", { worker: "../secret" })).rejects.toMatchObject({
			code: "not_found",
		});
	});

	it("reads a worker record through the async history reader and falls back to the resolved record path", async () => {
		const worker = swarmWorker("api", { sessionPath: undefined });
		const session = swarmDocument([worker], {
			board: [swarmPost({ seq: 1, authorWorkerId: "coordinator:swarm-1", to: ["api"], text: "做表单" })],
		});
		const resolveWorkerRecordPath = vi.fn(async () => "/resolved/api.jsonl");
		const { host } = createSwarmHost({ current: session }, { resolveWorkerRecordPath });
		const asyncReader = vi.fn(async () => ({ history: [userEntry("u1", "先做表单")] }));

		expect(
			await readSwarmRecord(
				host,
				{ readSessionHistoryFromFile: vi.fn(), readSessionHistoryFromFileAsync: asyncReader },
				"rt-work",
				{
					worker: "api",
				},
			),
		).toEqual({
			brief: "做表单",
			entries: [expect.objectContaining({ id: "u1", text: "先做表单" })],
			hasMore: false,
		});
		expect(resolveWorkerRecordPath).toHaveBeenCalledWith("swarm-1", "worker-api");
		expect(asyncReader).toHaveBeenCalledWith("/resolved/api.jsonl");
	});

	it("runs continue, end with choice, undo and restore actions and maps refusals", async () => {
		const paused = swarmDocument([swarmWorker("api", { state: "paused", unlandedFiles: 1 })], {
			status: "paused",
			pauseReason: "app-restart",
			pausedAt: 5,
		});
		const restart = createSwarmHost({ current: paused });
		expect(await runSwarmAction(restart.host, "rt-work", { kind: "continue" })).toEqual({ outcome: "done" });
		expect(restart.calls).toContainEqual({ method: "resumeAfterRestart", args: ["continue"] });

		const stopped = createSwarmHost({
			current: swarmDocument([], { status: "paused", pauseReason: "user-stop", pausedAt: 5 }),
		});
		expect(await runSwarmAction(stopped.host, "rt-work", { kind: "continue" })).toEqual({ outcome: "done" });
		expect(stopped.calls).toContainEqual({ method: "resume", args: [] });

		const ending = createSwarmHost({
			current: swarmDocument([swarmWorker("api", { unlandedFiles: 2, workingCopyPath: "/copy" })], {
				status: "running",
			}),
		});
		expect(await runSwarmAction(ending.host, "rt-work", { kind: "end" })).toEqual({ outcome: "needs_choice" });
		expect(ending.current()?.status).toBe("ending");
		expect(await runSwarmAction(ending.host, "rt-work", { kind: "end", unlanded: "land" })).toEqual({
			outcome: "done",
		});
		expect(ending.calls).toContainEqual({ method: "endSwarm", args: [{ kind: "land-all" }] });

		const discard = createSwarmHost({ current: swarmDocument([], { status: "running" }) });
		expect(await runSwarmAction(discard.host, "rt-work", { kind: "end", unlanded: "discard" })).toEqual({
			outcome: "done",
		});
		expect(discard.calls).toContainEqual({ method: "endSwarm", args: [{ kind: "discard-all" }] });
		expect(await runSwarmAction(discard.host, "rt-work", { kind: "end" })).toEqual({ outcome: "refused" });

		const calls = createSwarmHost({ current: swarmDocument([], { status: "running" }) });
		expect(await runSwarmAction(calls.host, "rt-work", { kind: "undo_landing", landingId: "l1" })).toEqual({
			outcome: "done",
		});
		expect(await runSwarmAction(calls.host, "rt-work", { kind: "restore_discard", landingId: "d1" })).toEqual({
			outcome: "done",
		});
		expect(calls.calls).toEqual([
			{ method: "undoLand", args: ["l1"] },
			{ method: "restoreDiscard", args: ["d1"] },
		]);

		const failing = createSwarmHost(
			{ current: swarmDocument([], { status: "running" }) },
			{
				undoLand: async () => {
					throw new Error("file changed");
				},
			},
		);
		expect(await runSwarmAction(failing.host, "rt-work", { kind: "undo_landing", landingId: "l1" })).toEqual({
			outcome: "refused",
		});

		for (const payload of [{ kind: "explode" }, { kind: "end", unlanded: "maybe" }, { kind: "undo_landing" }]) {
			await expect(runSwarmAction(calls.host, "rt-work", payload)).rejects.toMatchObject({ code: "invalid_frame" });
		}
		expect(await runSwarmAction(undefined, "rt-work", { kind: "continue" })).toEqual({ outcome: "refused" });
		expect(await runSwarmAction(undefined, "rt-work", { kind: "end" })).toEqual({ outcome: "refused" });
	});
});
