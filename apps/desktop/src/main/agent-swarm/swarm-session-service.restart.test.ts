import { SWARM_SESSION_STATE_CUSTOM_TYPE, type SwarmSessionDocument, type SwarmWorker } from "@astravia/agent-swarm";
import type { RuntimeHost } from "@astravia/runtime-core";
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
	app: { isPackaged: false, getPath: () => "/tmp", getAppPath: () => "/tmp/app" },
}));
vi.mock("../logger.js", () => ({
	getAppLogger: () => ({
		info: () => undefined,
		warn: () => undefined,
		error: () => undefined,
		debug: () => undefined,
	}),
}));
vi.mock("../runtime.js", () => ({
	getSharedRuntime: () => {
		throw new Error("runtime should not be constructed by this test");
	},
}));
vi.mock("../runtime-configuration/runtime-configuration-composition.js", () => ({
	getDesktopRuntimeConfigurationService: () => ({
		readSwarmSettings: () => {
			throw new Error("swarm settings should not be read by this test");
		},
	}),
}));

const { SwarmSessionService } = await import("./swarm-session-service.js");

function swarmDocument(
	workers: readonly SwarmWorker[],
	overrides: Partial<SwarmSessionDocument> = {},
): SwarmSessionDocument {
	return {
		schemaVersion: 1,
		id: "swarm-1",
		name: "Swarm",
		cwd: "/work",
		workspaceMode: "copy",
		status: "paused",
		coordinator: { id: "coordinator:swarm-1", sessionId: "coordinator-session" },
		workers,
		tasks: [],
		board: [],
		createdAt: 0,
		updatedAt: 0,
		...overrides,
	};
}

function task(id: string, state: "completed" | "running"): SwarmSessionDocument["tasks"][number] {
	return {
		id,
		title: id,
		objective: id,
		state,
		createdAt: 1,
		updatedAt: 1,
	};
}

function persistedRuntime(session: SwarmSessionDocument) {
	const prompts: string[] = [];
	const deliver = vi.fn(async (_sessionId: string, records: readonly { readonly content?: unknown }[]) => {
		prompts.push(JSON.stringify(records));
	});
	const runtime = {
		readSessionDocument: vi.fn(() => ({
			entries: [
				{
					type: "custom",
					customType: SWARM_SESSION_STATE_CUSTOM_TYPE,
					data: { customType: SWARM_SESSION_STATE_CUSTOM_TYPE, session },
				},
			],
		})),
		appendSessionMetadataEntry: vi.fn(async () => undefined),
		getSessionPath: vi.fn(() => "/sessions/s.jsonl"),
		invokeSessionExtensionSync: vi.fn(),
		promptWhenAvailable: vi.fn(async (sessionId: string, request: { text: string }) => {
			prompts.push(`${sessionId}:${request.text}`);
			return { status: "completed" as const };
		}),
		deliverSessionContext: deliver,
		getState: () => ({ isStreaming: false }),
		getMessages: () => [],
		subscribe: () => () => undefined,
		abort: vi.fn(async () => undefined),
		createSession: vi.fn(async () => ({ sessionId: "worker-session" })),
		disposeSession: vi.fn(async () => undefined),
		readSessionWorkingDirectory: vi.fn(() => "/work"),
		readSessionAvailableModels: vi.fn(() => []),
		readSessionCurrentModel: vi.fn(() => undefined),
		updateSettings: vi.fn(async () => undefined),
	} as unknown as RuntimeHost;
	return { runtime, prompts, deliver };
}

function restartService(session: SwarmSessionDocument) {
	const fake = persistedRuntime(session);
	const service = new SwarmSessionService({ runtime: () => fake.runtime });
	return { service, ...fake };
}

describe("SwarmSessionService app-restart pause", () => {
	it("keeps a swarm loaded from disk paused after restart when a normal message arrives", async () => {
		const { service, prompts, deliver } = restartService(
			swarmDocument(
				[
					{ id: "worker-1", handle: "api", sessionId: "w1", state: "running", unfinishedTurn: true },
					{ id: "worker-2", handle: "ui", sessionId: "w2", state: "paused", unfinishedTurn: true },
				],
				{ status: "running", tasks: [task("task-1", "completed")] },
			),
		);
		// 普通会话收到消息时，PROMPT 会调用它；此前还没人有 findByCoordinator。
		await service.resumeIfPausedForCoordinator("coordinator-session");
		const current = service.listSessions()[0]!;
		expect(current.status).toBe("paused");
		expect(current.pauseReason).toBe("app-restart");
		expect(current.workers.every((worker) => worker.state !== "running")).toBe(true);
		expect(prompts).toEqual([]);
		expect(deliver).not.toHaveBeenCalled();
	});

	it("does not auto-resume a persisted app-restart pause on a normal message, and rejects swarm-channel sends", async () => {
		const { service, prompts, deliver } = restartService(
			swarmDocument(
				[
					{ id: "worker-1", handle: "api", sessionId: "w1", state: "paused", unfinishedTurn: false },
					{ id: "worker-2", handle: "ui", sessionId: "w2", state: "completed" },
				],
				{ status: "paused", pauseReason: "app-restart", pausedAt: 7, tasks: [task("task-1", "completed")] },
			),
		);
		service.findByCoordinator("coordinator-session");
		await service.resumeIfPausedForCoordinator("coordinator-session");
		expect(service.listSessions()[0]?.status).toBe("paused");
		await expect(service.send("swarm-1", { requestId: "req-1", text: "hello" })).rejects.toThrow(/app restart/i);
		expect(prompts).toEqual([]);
		expect(deliver).not.toHaveBeenCalled();

		// Explicit continue still works.
		const resumed = await service.resumeAfterRestart("swarm-1", "continue");
		expect(resumed.status).toBe("running");
		expect(resumed.pauseReason).toBeUndefined();
	});

	it("still resumes a user-stop pause when the user sends a normal message", async () => {
		const { service } = restartService(
			swarmDocument([{ id: "worker-1", handle: "api", sessionId: "w1", state: "paused", unfinishedTurn: false }], {
				status: "paused",
				pauseReason: "user-stop",
				pausedAt: 7,
			}),
		);
		await service.resumeIfPausedForCoordinator("coordinator-session");
		expect(service.listSessions()[0]?.status).toBe("running");
	});

	it("rejects swarm tool calls that load a restarted running swarm from disk instead of reviving it", async () => {
		const { service, prompts } = restartService(
			swarmDocument([{ id: "worker-1", handle: "api", sessionId: "w1", state: "running" }], {
				status: "running",
			}),
		);
		const spawn = service.toolRegistrations().find(({ tool }) => tool.name === "swarm_spawn")!.tool;
		await expect(
			spawn.execute({
				sessionId: "coordinator-session",
				turnId: "turn-1",
				toolCallId: "call-1",
				input: {
					goal: "Should not start",
					workspace: "shared",
					workers: [{ name: "extra", brief: "Do work", kind: "readonly" }],
				},
				signal: new AbortController().signal,
			} as never),
		).rejects.toThrow(/paused/i);
		expect(service.listSessions()[0]?.status).toBe("paused");
		expect(service.listSessions()[0]?.pauseReason).toBe("app-restart");
		expect(prompts).toEqual([]);
	});

	it("rebinds a swarm record to the session that reopened it and does not re-pause on polling", async () => {
		const entries: Array<{ type: string; customType?: string; data?: unknown }> = [];
		const appended: Array<{ sessionId: string; data: unknown }> = [];
		const stored = swarmDocument(
			[{ id: "worker-1", handle: "api", sessionId: "w1", state: "running", unfinishedTurn: true }],
			{
				status: "running",
				updatedAt: 3,
				coordinator: { id: "coordinator:swarm-1", sessionId: "previous-runtime-session" },
			},
		);
		entries.push({
			type: "custom",
			customType: SWARM_SESSION_STATE_CUSTOM_TYPE,
			data: { customType: SWARM_SESSION_STATE_CUSTOM_TYPE, session: stored },
		});
		const runtime = {
			readSessionDocument: vi.fn((sessionId: string) => {
				if (sessionId !== "current-runtime-session") throw new Error(`Unknown session: ${sessionId}`);
				return { entries: [...entries] };
			}),
			appendSessionMetadataEntry: vi.fn(async (sessionId: string, customType: string, data?: unknown) => {
				entries.push({ type: "custom", customType, data });
				appended.push({ sessionId, data });
			}),
			getSessionPath: vi.fn(() => "/sessions/s.jsonl"),
			invokeSessionExtensionSync: vi.fn(),
			promptWhenAvailable: vi.fn(async () => ({ status: "completed" as const })),
			deliverSessionContext: vi.fn(async () => undefined),
			getState: () => ({ isStreaming: false }),
			getMessages: () => [],
			subscribe: () => () => undefined,
			abort: vi.fn(async () => undefined),
			createSession: vi.fn(async () => ({ sessionId: "worker-session" })),
			disposeSession: vi.fn(async () => undefined),
			readSessionWorkingDirectory: vi.fn(() => "/work"),
			readSessionAvailableModels: vi.fn(() => []),
			readSessionCurrentModel: vi.fn(() => undefined),
			updateSettings: vi.fn(async () => undefined),
		} as unknown as RuntimeHost;
		const service = new SwarmSessionService({ runtime: () => runtime });
		const first = service.findByCoordinator("current-runtime-session");
		expect(first?.status).toBe("paused");
		expect(first?.pauseReason).toBe("app-restart");
		expect(first?.coordinator.sessionId).toBe("current-runtime-session");
		await vi.waitFor(() => expect(appended).toHaveLength(1));
		expect(appended[0]?.sessionId).toBe("current-runtime-session");
		const pausedAt = first?.pausedAt;
		for (let index = 0; index < 3; index += 1) {
			const polled = service.findByCoordinator("current-runtime-session");
			expect(polled?.pausedAt).toBe(pausedAt);
			expect(polled?.coordinator.sessionId).toBe("current-runtime-session");
		}
		expect(appended).toHaveLength(1);
		const resumed = await service.resumeAfterRestart("swarm-1", "continue");
		expect(resumed.status).toBe("running");
		expect(resumed.pauseReason).toBeUndefined();
	});

	it("clears the app-restart pause when keeping a swarm running from the end stage", async () => {
		const { service } = restartService(
			swarmDocument([{ id: "worker-1", handle: "api", sessionId: "w1", state: "paused", unfinishedTurn: true }], {
				status: "paused",
				pauseReason: "app-restart",
				pausedAt: 7,
			}),
		);
		service.findByCoordinator("coordinator-session");
		const resumed = await service.endSwarm("swarm-1", undefined, { kind: "continue" });
		expect(resumed.status).toBe("running");
		expect(resumed.pauseReason).toBeUndefined();
		expect(resumed.pausedAt).toBeUndefined();
	});

	it("caches a completed historical swarm read back from disk with its landings and does not re-read it", async () => {
		const landings: NonNullable<SwarmSessionDocument["landings"]> = [
			{ id: "landing-1", workerId: "api", files: ["src/a.ts"], kind: "landed", status: "landed", at: 1 },
		];
		const { service, runtime } = restartService(
			swarmDocument([{ id: "worker-1", handle: "api", sessionId: "w1", state: "completed" }], {
				status: "completed",
				updatedAt: 9,
				landings,
			}),
		);
		const found = service.findByCoordinator("coordinator-session");
		expect(found?.status).toBe("completed");
		expect(found?.landings).toEqual(landings);
		expect(service.listSessions().map((session) => session.id)).toEqual(["swarm-1"]);
		for (let index = 0; index < 3; index += 1) {
			expect(service.findByCoordinator("coordinator-session")).toBe(found);
		}
		expect(runtime.readSessionDocument as unknown as ReturnType<typeof vi.fn>).toHaveBeenCalledTimes(1);
	});

	it("keeps legacy landing records that omit kind/status and stores them by worker handle", () => {
		const { service } = restartService(
			swarmDocument([{ id: "worker-1", handle: "api", sessionId: "w1", state: "completed" }], {
				status: "completed",
				updatedAt: 9,
				landings: [
					{ id: "legacy", workerId: "api", files: ["a.ts"], at: 3 },
					{ id: "legacy-2", worker: "api", kind: "discarded", files: [], at: 4 },
				] as never,
			}),
		);
		const found = service.findByCoordinator("coordinator-session");
		expect(found?.landings).toEqual([
			{ id: "legacy", workerId: "api", files: ["a.ts"], status: "landed", at: 3 },
			{ id: "legacy-2", workerId: "api", kind: "discarded", files: [], status: "discarded", at: 4 },
		]);
	});

	it("returns from resume immediately instead of waiting for the coordinator merge turn", async () => {
		const session = swarmDocument([{ id: "worker-1", handle: "api", sessionId: "w1", state: "completed" }], {
			status: "paused",
			pauseReason: "app-restart",
			pausedAt: 7,
			tasks: [task("task-1", "completed")],
		});
		const fake = persistedRuntime(session);
		// 合并投递会等蜂后整个回合结束；IPC 不能等它，否则舞台一直卡在 busy。
		fake.deliver.mockImplementation(() => new Promise<void>(() => undefined));
		const service = new SwarmSessionService({ runtime: () => fake.runtime });
		service.findByCoordinator("coordinator-session");
		const outcome = await Promise.race([
			service.resumeAfterRestart("swarm-1", "continue").then((doc) => doc.status),
			new Promise<string>((resolve) => setTimeout(() => resolve("timeout"), 100)),
		]);
		expect(outcome).toBe("running");
		await new Promise((resolve) => setTimeout(resolve, 40));
		expect(fake.deliver).toHaveBeenCalled();
	});
});
