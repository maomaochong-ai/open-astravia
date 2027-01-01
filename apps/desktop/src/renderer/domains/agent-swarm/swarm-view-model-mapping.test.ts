import type { SwarmSessionDocument } from "@astravia/agent-swarm";
import { describe, expect, it } from "vitest";
import { swarmBusyWorkerCount, swarmViewModelFromDocument } from "./swarm-view-model-mapping";

function document(overrides: Partial<SwarmSessionDocument> = {}): SwarmSessionDocument {
	return {
		schemaVersion: 1,
		id: "swarm-1",
		name: "Swarm 1",
		goal: "Ship the research",
		cwd: "/repo",
		workspaceMode: "copy",
		status: "running",
		coordinator: { id: "coordinator:swarm-1", sessionId: "runtime-coordinator" },
		workers: [
			{
				id: "worker-1",
				handle: "researcher",
				sessionId: "runtime-worker-1",
				sessionPath: "/sessions/worker-1.conversation.jsonl",
				state: "running",
				kind: "readonly",
			},
		],
		tasks: [
			{
				id: "task-1",
				objective: "Research the API",
				assignedWorkerId: "worker-1",
				state: "running",
				createdAt: 1,
				updatedAt: 2,
			},
		],
		board: [],
		createdAt: 1,
		updatedAt: 2,
		...overrides,
	};
}

describe("swarmViewModelFromDocument", () => {
	it("maps the worker brief, system notices and reply posts for the board", () => {
		const session = document({
			board: [
				{
					id: "post-1",
					seq: 1,
					authorWorkerId: "coordinator:swarm-1",
					text: "Research the DMS API and report back",
					intent: "inform",
					to: ["researcher"],
					source: "model",
					timestamp: 1,
				},
				{
					id: "post-2",
					seq: 2,
					authorWorkerId: "worker-1",
					text: "Done, here are the findings.",
					intent: "question",
					to: ["coordinator"],
					source: "auto-return",
					timestamp: 2,
				},
				{
					id: "post-3",
					seq: 3,
					authorWorkerId: "coordinator:swarm-1",
					text: "@researcher landed 1 file(s)",
					intent: "inform",
					to: [],
					source: "system",
					system: { kind: "landed", worker: "researcher", files: 1, verdict: "none" },
					timestamp: 3,
				},
			],
		});

		const model = swarmViewModelFromDocument(session);
		expect(model.workers[0]).toMatchObject({
			name: "researcher",
			brief: "Research the DMS API and report back",
			hasSession: true,
		});
		expect(model.posts).toEqual([
			{
				kind: "message",
				seq: 1,
				from: "coordinator",
				to: ["worker-1"],
				intent: "inform",
				text: "Research the DMS API and report back",
			},
			{
				kind: "message",
				seq: 2,
				from: "worker-1",
				to: ["coordinator"],
				intent: "reply",
				text: "Done, here are the findings.",
			},
			{
				kind: "system",
				seq: 3,
				event: { kind: "landed", worker: "researcher", files: 1, verdict: "none" },
			},
		]);
		// 自动回送的回复不应显示为等待收件人回应的提问。
		expect(model.callouts).toEqual([]);
	});

	it("shows a user's direct message to a worker as a directive notice, not a queen post", () => {
		const session = document({
			board: [
				{
					id: "post-1",
					seq: 1,
					authorWorkerId: "coordinator:swarm-1",
					text: "  请先看日志\n再改接口  ",
					intent: "question",
					to: ["researcher"],
					deliveries: [
						{ recipientId: "worker-1", recipient: "researcher", intent: "question", status: "pending" },
					],
					source: "user-directive",
					timestamp: 1,
				},
			],
		});
		expect(swarmViewModelFromDocument(session).posts).toEqual([
			{
				kind: "system",
				seq: 1,
				event: { kind: "directive", worker: "researcher", excerpt: "请先看日志 再改接口" },
			},
		]);
	});

	it("shows a short task summary instead of the whole brief and never strips completed ticks", () => {
		const longBrief = `调研把阿里云 DMS 做成插件\n${"细节".repeat(200)}`;
		const session = document({
			tasks: [
				{
					id: "task-1",
					objective: longBrief,
					assignedWorkerId: "worker-1",
					state: "running",
					createdAt: 1,
					updatedAt: 2,
				},
				{
					id: "task-2",
					title: "汇总报告",
					objective: "写一份中文报告",
					assignedWorkerId: "worker-1",
					state: "completed",
					createdAt: 1,
					updatedAt: 3,
				},
				{
					id: "task-3",
					title: "失败任务",
					objective: "稍后重试",
					assignedWorkerId: "worker-1",
					state: "failed",
					createdAt: 1,
					updatedAt: 4,
				},
			],
		});
		const model = swarmViewModelFromDocument(session);
		expect(model.tasks[0]?.title).toBe("调研把阿里云 DMS 做成插件");
		expect(model.tasks[1]).toMatchObject({ title: "汇总报告", status: "done" });
		expect(model.tasks[2]?.status).toBe("pending");
	});

	it("maps waiting, sync-conflict, todo progress and unlanded files from worker runtime state", () => {
		const session = document({
			workers: [
				{
					id: "worker-1",
					handle: "builder",
					sessionId: "runtime-worker-1",
					workingCopyPath: "/copy",
					state: "running",
					waitingFor: { what: "npm test", since: 1_000 },
					todosProgress: [
						{ content: "Write code", status: "done" },
						{ content: "Run tests", status: "in_progress" },
					],
					unlandedFiles: 2,
				},
				{
					id: "worker-2",
					handle: "fixer",
					sessionId: "runtime-worker-2",
					workingCopyPath: "/copy2",
					state: "running",
					blockedReason: "sync-conflict",
					blockedFiles: 3,
				},
				{
					id: "worker-3",
					handle: "docs",
					sessionId: "runtime-worker-3",
					state: "paused",
				},
			],
		});
		const model = swarmViewModelFromDocument(session, 61_000);
		expect(model.workers[0]).toMatchObject({
			status: { kind: "waiting", waitingFor: { what: "npm test", minutes: 1 } },
			todo: { done: 1, total: 2 },
			unlandedFiles: 2,
		});
		expect(model.workers[1]).toMatchObject({
			status: { kind: "blocked", cause: { kind: "sync-conflict", files: 3 } },
		});
		expect(model.workers[2]?.status).toEqual({ kind: "idle" });
	});

	it("reuses post views for posts that did not change between pushes", () => {
		const board = [
			{
				id: "post-1",
				seq: 1,
				authorWorkerId: "coordinator:swarm-1",
				text: "start",
				intent: "inform" as const,
				to: ["researcher"],
				source: "model" as const,
				timestamp: 1,
			},
		];
		const session = document({ board });
		const first = swarmViewModelFromDocument(session);
		const second = swarmViewModelFromDocument({ ...session, updatedAt: 3, board: [...board] });
		expect(second.posts[0]).toBe(first.posts[0]);
	});

	it("counts only workers that are working or waiting as busy", () => {
		const session = document({
			workers: [
				{ id: "worker-1", handle: "a", sessionId: "s1", state: "running" },
				{ id: "worker-2", handle: "b", sessionId: "s2", state: "running", blockedReason: "sync-conflict" },
				{ id: "worker-3", handle: "c", sessionId: "s3", state: "completed" },
				{
					id: "worker-4",
					handle: "d",
					sessionId: "s4",
					state: "running",
					waitingFor: { what: "npm test", since: 1 },
				},
			],
		});
		expect(swarmBusyWorkerCount(session)).toBe(2);
	});

	it("marks a worker openable when only its runtime session id is persisted", () => {
		const base = document();
		const withSession = swarmViewModelFromDocument({
			...base,
			workers: [{ ...base.workers[0]!, sessionPath: undefined }],
		});
		expect(withSession.workers[0]?.hasSession).toBe(true);
		const withoutSession = swarmViewModelFromDocument({
			...base,
			workers: [{ ...base.workers[0]!, sessionPath: undefined, sessionId: "" }],
		});
		expect(withoutSession.workers[0]?.hasSession).toBe(false);
	});

	it("draws a callout for an inform message until the target posts back", () => {
		const directive: SwarmSessionDocument["board"][number] = {
			id: "post-1",
			seq: 1,
			authorWorkerId: "coordinator:swarm-1",
			text: "Research the API",
			intent: "inform",
			to: ["researcher"],
			deliveries: [{ recipientId: "worker-1", recipient: "researcher", intent: "inform", status: "pending" }],
			source: "model",
			timestamp: 1,
		};
		const replied: SwarmSessionDocument["board"][number] = {
			id: "post-2",
			seq: 2,
			authorWorkerId: "worker-1",
			text: "On it",
			intent: "inform",
			to: ["coordinator"],
			source: "model",
			timestamp: 2,
		};
		expect(swarmViewModelFromDocument(document({ board: [directive] })).callouts).toEqual([
			{ from: "coordinator", to: "worker-1", intent: "inform" },
		]);
		expect(swarmViewModelFromDocument(document({ board: [directive, replied] })).callouts).toEqual([
			{ from: "worker-1", to: "coordinator", intent: "inform" },
		]);
	});

	it("stops the queen, call-outs and busy count once the swarm is no longer running", () => {
		const board: SwarmSessionDocument["board"] = [
			{
				id: "post-1",
				seq: 1,
				authorWorkerId: "worker-1",
				text: "Need a decision",
				intent: "question",
				to: ["coordinator"],
				deliveries: [{ recipientId: "worker-1", recipient: "coordinator", intent: "question", status: "pending" }],
				timestamp: 1,
			},
		];
		const running = document({ board });
		expect(swarmViewModelFromDocument(running).callouts).toHaveLength(1);
		expect(swarmViewModelFromDocument(running).coordinator.state).toBe("thinking");
		for (const status of ["paused", "ending", "completed", "failed", "cancelled"] as const) {
			const session = document({ status, board });
			const model = swarmViewModelFromDocument(session);
			expect(model.coordinator.state, status).toBe("standby");
			expect(model.callouts, status).toEqual([]);
			expect(swarmBusyWorkerCount(session), status).toBe(0);
		}
	});

	it("assigns each worker a stable dispatch index in roster order so its avatar colour is distinct", () => {
		const session = document({
			workers: [
				{ id: "worker-1", handle: "preview-fix", sessionId: "s1", state: "running" },
				{ id: "worker-2", handle: "tab-perf", sessionId: "s2", state: "running" },
				{ id: "worker-3", handle: "verifier", sessionId: "s3", state: "idle", kind: "verifier" },
			],
		});
		expect(swarmViewModelFromDocument(session).workers.map((worker) => worker.dispatchIndex)).toEqual([0, 1, 2]);
	});
});
