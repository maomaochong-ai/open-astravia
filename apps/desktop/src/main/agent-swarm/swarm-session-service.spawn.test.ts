import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AGENT_SWARM_CONFIGURATION, type SwarmSessionDocument } from "@astravia/agent-swarm";
import type { AgentPluginRuntimeConfig } from "@astravia/coding-agent/plugin-runtime";
import type { RuntimeHost, SessionEvent } from "@astravia/runtime-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SwarmActivityRegistry } from "./swarm-activity.js";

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
		throw new Error("runtime should be injected by this test");
	},
}));
vi.mock("../runtime-configuration/runtime-configuration-composition.js", () => ({
	getDesktopRuntimeConfigurationService: () => ({ readSwarmSettings: () => AGENT_SWARM_CONFIGURATION.defaultValue }),
}));
vi.mock("../conversations/resolve-session-config.js", () => ({
	resolveDesktopSessionConfig: async (config: Record<string, unknown>) => ({
		config,
		cwd: String(config.cwd ?? ""),
		scenario: "project",
		includeAgentSkills: false,
		agentMode: "work",
	}),
}));

const { SwarmSessionService } = await import("./swarm-session-service.js");

interface FakeSession {
	readonly id: string;
	readonly path: string;
	streaming: boolean;
	readonly listeners: Set<(event: SessionEvent) => void>;
	readonly prompts: string[];
}

function createFakeRuntime() {
	const sessions = new Map<string, FakeSession>();
	const entries: Array<{ type: string; customType?: string; data?: unknown }> = [];
	const prompts: Array<{ sessionId: string; text: string }> = [];
	let counter = 0;
	const ensure = (sessionId: string): FakeSession => {
		let session = sessions.get(sessionId);
		if (!session) {
			session = {
				id: sessionId,
				path: `/sessions/${sessionId}.jsonl`,
				streaming: false,
				listeners: new Set(),
				prompts: [],
			};
			sessions.set(sessionId, session);
		}
		return session;
	};
	const emit = (sessionId: string, event: SessionEvent) => {
		for (const listener of ensure(sessionId).listeners) listener(event);
	};
	const createdConfigs: Array<Record<string, unknown>> = [];
	const runtime = {
		createSession: vi.fn(async (config: Record<string, unknown>) => {
			createdConfigs.push(config);
			const sessionPath = typeof config.sessionPath === "string" ? config.sessionPath : undefined;
			const existing = sessionPath
				? [...sessions.values()].find((session) => session.path === sessionPath)
				: undefined;
			if (existing) return { sessionId: existing.id };
			const sessionId = `worker-session-${++counter}`;
			ensure(sessionId);
			return { sessionId };
		}),
		getSessionPath: vi.fn((sessionId: string) => ensure(sessionId).path),
		readSessionWorkingDirectory: vi.fn(() => "/work"),
		readSessionAvailableModels: vi.fn(() => [{ provider: "test", id: "model" }]),
		readSessionCurrentModel: vi.fn(() => ({ provider: "test", id: "model" })),
		updateSettings: vi.fn(async () => undefined),
		readSessionDocument: vi.fn(() => ({ entries: [...entries] })),
		appendSessionMetadataEntry: vi.fn(async (_sessionId: string, customType: string, data?: unknown) => {
			entries.push({ type: "custom", customType, data });
		}),
		invokeSessionExtensionSync: vi.fn(),
		subscribe: vi.fn((sessionId: string, handler: (event: SessionEvent) => void) => {
			const set = ensure(sessionId).listeners;
			set.add(handler);
			return () => set.delete(handler);
		}),
		promptWhenAvailable: vi.fn(async (sessionId: string, request: { text: string }) => {
			const session = ensure(sessionId);
			session.streaming = true;
			session.prompts.push(request.text);
			prompts.push({ sessionId, text: request.text });
			emit(sessionId, { type: "session.lifecycle", phase: "agent_start" } as SessionEvent);
			return { status: "completed" as const };
		}),
		deliverSessionContext: vi.fn(
			async (sessionId: string, records: readonly { readonly content?: unknown }[], _mode: string) => {
				const text = records
					.map((record) => {
						const content = record.content;
						if (typeof content === "string") return content;
						if (!Array.isArray(content)) return "";
						return content
							.map((part) =>
								typeof part === "object" && part !== null && "text" in part ? String(part.text) : "",
							)
							.join("");
					})
					.join("\n");
				const session = ensure(sessionId);
				session.prompts.push(text);
				prompts.push({ sessionId, text });
			},
		),
		prompt: vi.fn(async (sessionId: string, request: { text: string }) => {
			const session = ensure(sessionId);
			session.streaming = true;
			session.prompts.push(request.text);
			prompts.push({ sessionId, text: request.text });
			emit(sessionId, { type: "conversation.turn.started", turnId: `turn-${prompts.length}` } as SessionEvent);
			return { status: "completed" as const };
		}),
		getState: (sessionId: string) => ({ isStreaming: ensure(sessionId).streaming }),
		getMessages: () => [],
		abort: vi.fn(async (sessionId: string) => {
			const session = ensure(sessionId);
			if (!session.streaming) return;
			session.streaming = false;
			emit(sessionId, { type: "session.lifecycle", phase: "aborted" } as SessionEvent);
		}),
		disposeSession: vi.fn(async () => undefined),
	} as unknown as RuntimeHost;
	return {
		runtime,
		sessions,
		prompts,
		createdConfigs,
		emit,
		finish(sessionId: string) {
			const session = ensure(sessionId);
			session.streaming = false;
			emit(sessionId, { type: "session.lifecycle", phase: "agent_end" } as SessionEvent);
		},
	};
}

describe("SwarmSessionService spawn", () => {
	let root: string;
	let service: InstanceType<typeof SwarmSessionService>;
	let fake: ReturnType<typeof createFakeRuntime>;
	let published: SwarmSessionDocument[];

	beforeEach(async () => {
		root = await mkdtemp(join(tmpdir(), "astravia-swarm-spawn-"));
		published = [];
		fake = createFakeRuntime();
		service = new SwarmSessionService({
			runtime: () => fake.runtime,
			rootDirectory: root,
			readSwarmSettings: () => AGENT_SWARM_CONFIGURATION.defaultValue,
			publishSessionUpdated: (session) => published.push(session),
		});
	});

	afterEach(async () => {
		await rm(root, { recursive: true, force: true });
	});

	it("starts every spawned worker in its own session and wakes the coordinator when done", async () => {
		const spawn = service.toolRegistrations().find(({ tool }) => tool.name === "swarm_spawn")?.tool;
		expect(spawn).toBeDefined();
		const result = await spawn!.execute({
			sessionId: "coordinator-session",
			turnId: "turn-1",
			toolCallId: "call-1",
			input: {
				goal: "Inspect the repo and report",
				workspace: "shared",
				workers: [
					{ name: "alpha", brief: "Read the API module", kind: "readonly", todos: ["Read routes", "Report"] },
					{ name: "beta", brief: "Read the UI module", kind: "readonly" },
				],
			},
			signal: new AbortController().signal,
		});
		expect(result.content[0]).toMatchObject({ type: "text" });

		await vi.waitFor(() => expect(fake.prompts).toHaveLength(2));
		expect(fake.prompts.map((prompt) => prompt.sessionId).sort()).toEqual(["worker-session-1", "worker-session-2"]);
		expect(fake.prompts.some((prompt) => prompt.text.includes("Read the API module"))).toBe(true);
		expect(fake.prompts.some((prompt) => prompt.text.includes("Read the UI module"))).toBe(true);

		const [swarm] = service.listSessions();
		expect(swarm).toBeDefined();
		await vi.waitFor(() => {
			const current = service.listSessions()[0]!;
			expect(current.workers.every((worker) => worker.state === "running")).toBe(true);
			expect(current.tasks.every((task) => task.state === "running")).toBe(true);
		});
		expect(swarm?.workers.map((worker) => worker.sessionId).sort()).toEqual(["worker-session-1", "worker-session-2"]);
		expect(swarm?.workers.find((worker) => worker.handle === "alpha")?.todos).toEqual(["Read routes", "Report"]);
		expect(fake.createdConfigs).toHaveLength(2);
		for (const config of fake.createdConfigs) {
			const sessionDir = String(config.sessionDir).replace(/\\/g, "/");
			expect(sessionDir.endsWith("/.subagents/coordinator-session")).toBe(true);
		}
		fake.finish("worker-session-1");
		await vi.waitFor(() => {
			const current = service.listSessions()[0]!;
			expect(current.tasks.filter((task) => task.state === "completed")).toHaveLength(1);
		});
		fake.finish("worker-session-2");
		await vi.waitFor(() => {
			const current = service.listSessions()[0]!;
			expect(current.tasks.every((task) => task.state === "completed")).toBe(true);
			expect(current.workers.every((worker) => worker.state === "completed")).toBe(true);
		});
		await vi.waitFor(() =>
			expect(fake.prompts.some((prompt) => prompt.sessionId === "coordinator-session")).toBe(true),
		);
		expect(service.findByCoordinator("coordinator-session")?.id).toBe(swarm?.id);
		expect(published.length).toBeGreaterThan(0);
	});

	it("syncs worker todo progress and background waiting from the worker session", async () => {
		const spawn = service.toolRegistrations().find(({ tool }) => tool.name === "swarm_spawn")?.tool;
		await spawn!.execute({
			sessionId: "coordinator-session",
			turnId: "turn-1",
			toolCallId: "call-1",
			input: {
				goal: "Watch the build",
				workers: [{ name: "alpha", brief: "Run the build", kind: "readonly" }],
			},
			signal: new AbortController().signal,
		});
		await vi.waitFor(() => expect(fake.prompts).toHaveLength(1));
		const workerSessionId = fake.prompts[0]!.sessionId;
		fake.emit(workerSessionId, {
			type: "session.extension",
			extensionId: "coding-agent.todo",
			event: "changed",
			payload: [
				{ id: 1, content: "Build", status: "in_progress" },
				{ id: 2, content: "Report", status: "pending" },
			],
		} as unknown as SessionEvent);
		await vi.waitFor(() => {
			const worker = service.listSessions()[0]?.workers[0];
			expect(worker?.todosProgress).toEqual([
				{ content: "Build", status: "in_progress" },
				{ content: "Report", status: "pending" },
			]);
		});

		fake.emit(workerSessionId, {
			type: "session.extension",
			extensionId: "coding-agent.background-work",
			event: "tasks.changed",
			payload: [
				{
					id: "bg-1",
					command: "npm test",
					cwd: "/work",
					status: "running",
					outputFile: "/tmp/bg-1.log",
					startedAt: 1_000,
					tail: "",
				},
			],
		} as unknown as SessionEvent);
		await vi.waitFor(() => {
			expect(service.listSessions()[0]?.workers[0]?.waitingFor).toEqual({ what: "npm test", since: 1_000 });
		});

		fake.emit(workerSessionId, {
			type: "session.extension",
			extensionId: "coding-agent.background-work",
			event: "tasks.changed",
			payload: [
				{
					id: "bg-1",
					command: "npm test",
					cwd: "/work",
					status: "completed",
					outputFile: "/tmp/bg-1.log",
					startedAt: 1_000,
					endedAt: 2_000,
					exitCode: 0,
					tail: "",
				},
			],
		} as unknown as SessionEvent);
		await vi.waitFor(() => {
			expect(service.listSessions()[0]?.workers[0]?.waitingFor).toBeUndefined();
		});
	});

	it("opens a fresh swarm when spawning after the previous swarm ended", async () => {
		const spawn = service.toolRegistrations().find(({ tool }) => tool.name === "swarm_spawn")?.tool;
		await spawn!.execute({
			sessionId: "coordinator-session",
			turnId: "turn-1",
			toolCallId: "call-1",
			input: {
				goal: "First run",
				workers: [{ name: "first", brief: "Inspect first", kind: "readonly" }],
			},
			signal: new AbortController().signal,
		});
		await vi.waitFor(() => expect(fake.prompts).toHaveLength(1));
		const first = service.listSessions()[0]!;
		await service.endSwarm(first.id, "done");
		expect(service.listSessions().find((session) => session.id === first.id)?.status).toBe("completed");

		await spawn!.execute({
			sessionId: "coordinator-session",
			turnId: "turn-2",
			toolCallId: "call-2",
			input: {
				goal: "Second run",
				workers: [{ name: "second", brief: "Inspect second", kind: "readonly" }],
			},
			signal: new AbortController().signal,
		});
		await vi.waitFor(() => expect(fake.prompts).toHaveLength(2));
		const sessions = service.listSessions();
		expect(sessions).toHaveLength(2);
		const second = sessions.find((session) => session.id !== first.id);
		expect(second?.status).toBe("running");
		expect(second?.workers.map((worker) => worker.handle)).toEqual(["second"]);
		expect(service.findByCoordinator("coordinator-session")?.id).toBe(second?.id);
	});

	it("does not dispose the user's ordinary coordinator session when deleting a swarm", async () => {
		const spawn = service.toolRegistrations().find(({ tool }) => tool.name === "swarm_spawn")?.tool;
		await spawn!.execute({
			sessionId: "coordinator-session",
			turnId: "turn-1",
			toolCallId: "call-1",
			input: {
				goal: "Inspect the repo",
				workspace: "shared",
				workers: [{ name: "alpha", brief: "Read the API module", kind: "readonly" }],
			},
			signal: new AbortController().signal,
		});
		await vi.waitFor(() => expect(fake.prompts).toHaveLength(1));
		const swarm = service.listSessions()[0]!;
		await service.endSwarm(swarm.id, "done");
		expect(service.listSessions().find((session) => session.id === swarm.id)?.status).toBe("completed");
		const dispose = fake.runtime.disposeSession as ReturnType<typeof vi.fn>;
		dispose.mockClear();
		await service.deleteSession(swarm.id);
		expect(dispose).not.toHaveBeenCalledWith("coordinator-session");
	});

	it("leaves no swarm, working copies or read-only gate when the first spawn fails validation", async () => {
		const spawn = service.toolRegistrations().find(({ tool }) => tool.name === "swarm_spawn")?.tool;
		expect(spawn).toBeDefined();
		await expect(
			spawn!.execute({
				sessionId: "coordinator-session",
				turnId: "turn-1",
				toolCallId: "call-1",
				input: {
					goal: "Ship a feature",
					workspace: "copy",
					workers: [
						// copy 模式下 general 工蜂不允许声明 paths，必然在创建任何副作用前被拒绝。
						{ name: "alpha", brief: "Edit the module", kind: "general", paths: ["src"] },
					],
				},
				signal: new AbortController().signal,
			}),
		).rejects.toThrow("paths are only valid for general workers in shared workspace");
		expect(service.listSessions()).toEqual([]);
		expect(fake.runtime.appendSessionMetadataEntry).not.toHaveBeenCalled();
		expect(fake.runtime.invokeSessionExtensionSync).not.toHaveBeenCalled();
		expect(fake.runtime.createSession).not.toHaveBeenCalled();
		expect(fake.prompts).toEqual([]);
		expect(await readdir(root)).toEqual([]);
	});

	it("resumes a paused swarm and redispatches unfinished worker tasks when the coordinator gets a message", async () => {
		const spawn = service.toolRegistrations().find(({ tool }) => tool.name === "swarm_spawn")?.tool;
		const brief = "Read the API module";
		await spawn!.execute({
			sessionId: "coordinator-session",
			turnId: "turn-1",
			toolCallId: "call-1",
			input: {
				goal: "Inspect the repo",
				workspace: "shared",
				workers: [{ name: "alpha", brief, kind: "readonly" }],
			},
			signal: new AbortController().signal,
		});
		await vi.waitFor(() => expect(fake.prompts.filter((prompt) => prompt.text.includes(brief))).toHaveLength(1));
		const swarmId = service.listSessions()[0]!.id;

		const paused = await service.pause(swarmId);
		expect(paused.status).toBe("paused");
		expect(paused.workers[0]?.state).toBe("paused");
		expect(paused.tasks[0]?.state).toBe("running");

		await service.send(swarmId, { requestId: "req-1", text: "继续推进" });
		expect(service.listSessions()[0]?.status).toBe("running");
		await vi.waitFor(() => expect(fake.prompts.filter((prompt) => prompt.text.includes(brief))).toHaveLength(2));
		await vi.waitFor(() => expect(service.listSessions()[0]?.workers[0]?.state).toBe("running"));
		expect(service.listSessions()[0]?.tasks[0]?.state).toBe("running");
		expect(
			fake.prompts.some((prompt) => prompt.sessionId === "coordinator-session" && prompt.text === "继续推进"),
		).toBe(true);
	});

	it("resumes an idle worker whose turn was cut short even when no task is left to redispatch", async () => {
		const spawn = service.toolRegistrations().find(({ tool }) => tool.name === "swarm_spawn")?.tool;
		const brief = "Read the API module";
		await spawn!.execute({
			sessionId: "coordinator-session",
			turnId: "turn-1",
			toolCallId: "call-1",
			input: {
				goal: "Inspect the repo",
				workspace: "shared",
				workers: [{ name: "alpha", brief, kind: "readonly" }],
			},
			signal: new AbortController().signal,
		});
		await vi.waitFor(() => expect(fake.prompts.filter((prompt) => prompt.text.includes(brief))).toHaveLength(1));
		const swarmId = service.listSessions()[0]!.id;
		const workerSessionId = service.listSessions()[0]!.workers[0]!.sessionId!;
		await vi.waitFor(() => expect(service.listSessions()[0]?.workers[0]?.state).toBe("running"));
		fake.finish(workerSessionId);
		await vi.waitFor(() => {
			const current = service.listSessions()[0]!;
			expect(current.tasks.every((task) => task.state === "completed")).toBe(true);
			expect(current.workers[0]?.state).toBe("completed");
		});

		await service.send(swarmId, { requestId: "req-followup", text: "@alpha check the follow-up" });
		await vi.waitFor(() =>
			expect(
				fake.prompts.some(
					(prompt) => prompt.sessionId === workerSessionId && prompt.text.includes("check the follow-up"),
				),
			).toBe(true),
		);
		await vi.waitFor(() => expect(service.listSessions()[0]?.workers[0]?.state).toBe("running"));

		const paused = await service.pause(swarmId);
		expect(paused.workers[0]?.state).toBe("paused");
		expect(paused.workers[0]?.unfinishedTurn).toBe(true);
		expect(paused.tasks.every((task) => task.state === "completed")).toBe(true);

		const beforeResume = fake.prompts.length;
		await service.resumeAfterRestart(swarmId, "continue");
		await vi.waitFor(() =>
			expect(
				fake.prompts
					.slice(beforeResume)
					.some(
						(prompt) =>
							prompt.sessionId === workerSessionId &&
							prompt.text === "Your last turn was cut short. Pick up where you left off.",
					),
			).toBe(true),
		);
		await vi.waitFor(() => expect(service.listSessions()[0]?.workers[0]?.state).toBe("running"));
		expect(service.listSessions()[0]?.tasks.every((task) => task.state === "completed")).toBe(true);
	});

	it("stops a paused resume from waking the remaining unfinished workers", async () => {
		const spawn = service.toolRegistrations().find(({ tool }) => tool.name === "swarm_spawn")?.tool;
		await spawn!.execute({
			sessionId: "coordinator-session",
			turnId: "turn-1",
			toolCallId: "call-1",
			input: {
				goal: "Inspect the repo",
				workspace: "shared",
				workers: [
					{ name: "alpha", brief: "Read the API module", kind: "readonly" },
					{ name: "beta", brief: "Read the UI module", kind: "readonly" },
				],
			},
			signal: new AbortController().signal,
		});
		await vi.waitFor(() => expect(fake.prompts).toHaveLength(2));
		await vi.waitFor(() =>
			expect(service.listSessions()[0]?.workers.every((worker) => worker.state === "running")).toBe(true),
		);
		const swarm = service.listSessions()[0]!;
		const workerSessions = swarm.workers.map((worker) => worker.sessionId!);
		for (const workerSessionId of workerSessions) fake.finish(workerSessionId);
		await vi.waitFor(() => {
			const current = service.listSessions()[0]!;
			expect(current.tasks.every((task) => task.state === "completed")).toBe(true);
			expect(current.workers.every((worker) => worker.state === "completed")).toBe(true);
		});
		const [alphaWorker, betaWorker] = service.listSessions()[0]!.workers;
		const alphaSession = alphaWorker!.sessionId!;
		const betaSession = betaWorker!.sessionId!;
		const alphaPromptsBefore = fake.prompts.filter((prompt) => prompt.sessionId === alphaSession).length;
		const betaPromptsBefore = fake.prompts.filter((prompt) => prompt.sessionId === betaSession).length;
		await service.send(swarm.id, { requestId: "req-alpha", text: `@${alphaWorker!.handle} check alpha` });
		await service.send(swarm.id, { requestId: "req-beta", text: `@${betaWorker!.handle} check beta` });
		await vi.waitFor(() => {
			expect(fake.prompts.filter((prompt) => prompt.sessionId === alphaSession).length).toBeGreaterThan(
				alphaPromptsBefore,
			);
			expect(fake.prompts.filter((prompt) => prompt.sessionId === betaSession).length).toBeGreaterThan(
				betaPromptsBefore,
			);
		});
		await vi.waitFor(() =>
			expect(service.listSessions()[0]?.workers.every((worker) => worker.state === "running")).toBe(true),
		);
		const paused = await service.pause(swarm.id);
		expect(paused.workers.every((worker) => worker.state === "paused" && worker.unfinishedTurn === true)).toBe(true);
		expect(paused.tasks.every((task) => task.state === "completed")).toBe(true);

		const pool = (
			service as unknown as {
				getWorkerPool(session: SwarmSessionDocument): {
					wake(session: SwarmSessionDocument, workerId: string, text: string): Promise<void>;
				};
			}
		).getWorkerPool(swarm);
		const originalWake = pool.wake.bind(pool);
		let wakeCalls = 0;
		let releaseFirstWake: (() => void) | undefined;
		let markFirstWake: (() => void) | undefined;
		const gate = new Promise<void>((resolve) => {
			releaseFirstWake = resolve;
		});
		const firstWakeReached = new Promise<void>((resolve) => {
			markFirstWake = resolve;
		});
		pool.wake = async (session, workerId, text) => {
			await originalWake(session, workerId, text);
			wakeCalls += 1;
			if (wakeCalls === 1) {
				markFirstWake?.();
				await gate;
			}
		};

		await service.resume(swarm.id);
		await firstWakeReached;
		await service.pause(swarm.id);
		releaseFirstWake?.();
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(wakeCalls).toBe(1);
	});

	it("measures a paused general worker's working copy in the background", async () => {
		const project = join(root, "project");
		await mkdir(project, { recursive: true });
		await writeFile(join(project, "a.txt"), "A");
		vi.mocked(fake.runtime.readSessionWorkingDirectory).mockReturnValue(project);
		const spawn = service.toolRegistrations().find(({ tool }) => tool.name === "swarm_spawn")?.tool;
		await spawn!.execute({
			sessionId: "coordinator-session",
			turnId: "turn-1",
			toolCallId: "call-1",
			input: {
				goal: "Measure after pause",
				workers: [{ name: "builder", brief: "Write the change", kind: "general" }],
			},
			signal: new AbortController().signal,
		});
		await vi.waitFor(() => expect(fake.prompts).toHaveLength(1));
		await vi.waitFor(() => expect(service.listSessions()[0]?.workers[0]?.state).toBe("running"));
		const swarmId = service.listSessions()[0]!.id;
		const worker = service.listSessions()[0]!.workers[0]!;
		expect(worker.workingCopyPath).toBeDefined();
		await writeFile(join(worker.workingCopyPath!, "a.txt"), "A1");

		const paused = await service.pause(swarmId);
		expect(paused.status).toBe("paused");
		expect(paused.workers[0]?.state).toBe("paused");
		await vi.waitFor(() => expect(service.listSessions()[0]?.workers[0]?.unlandedFiles).toBe(1));
		expect(service.listSessions()[0]?.status).toBe("paused");
	});

	it("reopens the persisted worker session when a restarted app resumes unfinished work", async () => {
		const spawn = service.toolRegistrations().find(({ tool }) => tool.name === "swarm_spawn")?.tool;
		const brief = "Read the API module";
		await spawn!.execute({
			sessionId: "coordinator-session",
			turnId: "turn-1",
			toolCallId: "call-1",
			input: {
				goal: "Inspect the repo",
				workspace: "shared",
				workers: [{ name: "alpha", brief, kind: "readonly" }],
			},
			signal: new AbortController().signal,
		});
		await vi.waitFor(() => expect(fake.prompts.filter((prompt) => prompt.text.includes(brief))).toHaveLength(1));
		const swarmId = service.listSessions()[0]!.id;
		const workerSessionId = service.listSessions()[0]!.workers[0]!.sessionId!;
		await service.pause(swarmId);

		const freshService = new SwarmSessionService({
			runtime: () => fake.runtime,
			rootDirectory: root,
			readSwarmSettings: () => AGENT_SWARM_CONFIGURATION.defaultValue,
		});
		expect(freshService.findByCoordinator("coordinator-session")?.status).toBe("paused");
		const resumed = await freshService.resumeAfterRestart(swarmId, "continue");
		expect(resumed.status).toBe("running");
		await vi.waitFor(() => expect(fake.prompts.filter((prompt) => prompt.text.includes(brief))).toHaveLength(2));
		await vi.waitFor(() => expect(freshService.listSessions()[0]?.workers[0]?.state).toBe("running"));
		const current = freshService.listSessions()[0]!;
		expect(current.workers[0]?.sessionId).toBe(workerSessionId);
		expect(current.tasks[0]?.state).toBe("running");
		expect(fake.createdConfigs.at(-1)?.sessionPath).toBe(`/sessions/${workerSessionId}.jsonl`);
	});

	it("rejects direct messages to an unknown or retired worker instead of delivering them to the coordinator", async () => {
		const spawn = service.toolRegistrations().find(({ tool }) => tool.name === "swarm_spawn")?.tool;
		await spawn!.execute({
			sessionId: "coordinator-session",
			turnId: "turn-1",
			toolCallId: "call-1",
			input: {
				goal: "Inspect the repo",
				workspace: "shared",
				workers: [
					{ name: "alpha", brief: "Read the API module", kind: "readonly" },
					{ name: "beta", brief: "Read the UI module", kind: "readonly" },
				],
			},
			signal: new AbortController().signal,
		});
		await vi.waitFor(() => expect(fake.prompts).toHaveLength(2));
		const swarmId = service.listSessions()[0]!.id;
		const promptCount = fake.prompts.length;

		await expect(service.send(swarmId, { requestId: "req-unknown", text: "@nobody check this" })).rejects.toThrow(
			"Unknown swarm worker: nobody",
		);
		await service.removeWorker(swarmId, "alpha");
		await expect(service.send(swarmId, { requestId: "req-retired", text: "@alpha check this" })).rejects.toThrow(
			"Swarm worker alpha has retired.",
		);
		expect(fake.prompts).toHaveLength(promptCount);
	});

	it("rejects direct worker messages with distinct unknown, retired and not-running errors", async () => {
		const spawn = service.toolRegistrations().find(({ tool }) => tool.name === "swarm_spawn")?.tool;
		await spawn!.execute({
			sessionId: "coordinator-session",
			turnId: "turn-1",
			toolCallId: "call-1",
			input: {
				goal: "Inspect the repo",
				workspace: "shared",
				workers: [
					{ name: "alpha", brief: "Read the API module", kind: "readonly" },
					{ name: "beta", brief: "Read the UI module", kind: "readonly" },
				],
			},
			signal: new AbortController().signal,
		});
		await vi.waitFor(() => expect(fake.prompts).toHaveLength(2));
		const swarmId = service.listSessions()[0]!.id;

		await expect(service.messageWorker(swarmId, "nobody", "check this")).rejects.toThrow(
			"Unknown swarm worker: nobody",
		);
		await service.removeWorker(swarmId, "alpha");
		await expect(service.messageWorker(swarmId, "alpha", "check this")).rejects.toThrow(
			"Swarm worker alpha has retired.",
		);
		await service.pause(swarmId);
		await expect(service.messageWorker(swarmId, "beta", "check this")).rejects.toThrow(
			"Swarm is paused; it cannot accept new messages.",
		);
		await expect(service.send(swarmId, { requestId: "req-paused", text: "@beta check this" })).rejects.toThrow(
			"Swarm is paused; it cannot accept new directives.",
		);
		expect(service.listSessions()[0]?.status).toBe("paused");
	});

	it("rejects messages once the swarm has ended", async () => {
		const spawn = service.toolRegistrations().find(({ tool }) => tool.name === "swarm_spawn")?.tool;
		await spawn!.execute({
			sessionId: "coordinator-session",
			turnId: "turn-1",
			toolCallId: "call-1",
			input: {
				goal: "Inspect the repo",
				workspace: "shared",
				workers: [{ name: "alpha", brief: "Read the API module", kind: "readonly" }],
			},
			signal: new AbortController().signal,
		});
		await vi.waitFor(() => expect(fake.prompts).toHaveLength(1));
		const swarmId = service.listSessions()[0]!.id;
		await service.endSwarm(swarmId, "done");
		expect(service.listSessions()[0]?.status).toBe("completed");
		const promptCount = fake.prompts.length;

		await expect(service.send(swarmId, { requestId: "req-1", text: "hello" })).rejects.toThrow(
			"Swarm is completed; it cannot accept new messages.",
		);
		await expect(service.send(swarmId, { requestId: "req-2", text: "@alpha hello" })).rejects.toThrow(
			"Swarm is completed; it cannot accept new messages.",
		);
		expect(fake.prompts).toHaveLength(promptCount);
	});

	it("reports the coordinator sessions of working swarms so they are not reclaimed as idle", async () => {
		const activity = new SwarmActivityRegistry();
		const activityChanges: string[][] = [];
		activity.onChanged((ids) => activityChanges.push([...ids]));
		service = new SwarmSessionService({
			runtime: () => fake.runtime,
			rootDirectory: root,
			readSwarmSettings: () => AGENT_SWARM_CONFIGURATION.defaultValue,
			publishSessionUpdated: (session) => published.push(session),
			activity,
		});
		const spawn = service.toolRegistrations().find(({ tool }) => tool.name === "swarm_spawn")?.tool;
		await spawn!.execute({
			sessionId: "coordinator-session",
			turnId: "turn-1",
			toolCallId: "call-1",
			input: {
				goal: "Inspect the repo",
				workspace: "shared",
				workers: [{ name: "alpha", brief: "Read the API module", kind: "readonly" }],
			},
			signal: new AbortController().signal,
		});
		await vi.waitFor(() => expect(fake.prompts).toHaveLength(1));
		expect(service.workingCoordinatorSessionIds()).toEqual(["coordinator-session"]);
		expect(activity.workingCoordinatorSessionIds()).toEqual(["coordinator-session"]);
		expect(activity.hasWorking()).toBe(true);

		const swarmId = service.listSessions()[0]!.id;
		await service.pause(swarmId);
		expect(service.workingCoordinatorSessionIds()).toEqual([]);
		expect(activity.workingCoordinatorSessionIds()).toEqual([]);

		await service.send(swarmId, { requestId: "req-1", text: "继续推进" });
		expect(service.workingCoordinatorSessionIds()).toEqual(["coordinator-session"]);
		expect(activity.workingCoordinatorSessionIds()).toEqual(["coordinator-session"]);

		await service.endSwarm(swarmId, "done");
		expect(service.workingCoordinatorSessionIds()).toEqual([]);
		expect(activity.hasWorking()).toBe(false);
		expect(activityChanges).toEqual([["coordinator-session"], [], ["coordinator-session"], []]);
	});

	it("passes installed web tools to readonly and verifier workers", async () => {
		const agentPlugins: AgentPluginRuntimeConfig = {
			toolContributions: [
				{
					description: "Search the web",
					handlerId: "web-access:web-search",
					id: "web-search",
					name: "web_search",
					parameters: { type: "object", properties: {} },
					pluginId: "web-access",
					scope_use: ["conversation", "project"],
				},
				{
					description: "Fetch a web page",
					handlerId: "web-access:web-fetch",
					id: "web-fetch",
					name: "web_fetch",
					parameters: { type: "object", properties: {} },
					pluginId: "web-access",
					scope_use: ["conversation", "project"],
				},
			],
		};
		service = new SwarmSessionService({
			runtime: () => fake.runtime,
			rootDirectory: root,
			readSwarmSettings: () => AGENT_SWARM_CONFIGURATION.defaultValue,
			publishSessionUpdated: (session) => published.push(session),
			readAgentPlugins: () => agentPlugins,
		});
		const spawn = service.toolRegistrations().find(({ tool }) => tool.name === "swarm_spawn")?.tool;
		await spawn!.execute({
			sessionId: "coordinator-session",
			turnId: "turn-1",
			toolCallId: "call-1",
			input: {
				goal: "Research and verify",
				workspace: "shared",
				workers: [
					{ name: "alpha", brief: "Search the web", kind: "readonly" },
					{ name: "beta", brief: "Verify the result", kind: "verifier" },
				],
			},
			signal: new AbortController().signal,
		});
		await vi.waitFor(() => expect(fake.prompts).toHaveLength(2));
		expect(fake.createdConfigs).toHaveLength(2);
		const overrides = fake.createdConfigs.map((config) => {
			const agentConfiguration = config.agentConfiguration as
				| {
						overrides?: {
							plugins?: string[];
							tools?: string[];
							mcpServers?: string[];
						};
				  }
				| undefined;
			return agentConfiguration?.overrides;
		});
		for (const worker of overrides) {
			expect(worker?.plugins).toEqual(["web-access"]);
			expect(worker?.tools).toEqual(expect.arrayContaining(["web_search", "web_fetch"]));
			expect(worker?.mcpServers).toEqual([]);
		}
		expect(overrides.filter((worker) => worker?.tools?.includes("task_output"))).toHaveLength(1);
	});

	it("updates the swarm goal when a later spawn adds workers", async () => {
		const spawn = service.toolRegistrations().find(({ tool }) => tool.name === "swarm_spawn")?.tool;
		await spawn!.execute({
			sessionId: "coordinator-session",
			turnId: "turn-1",
			toolCallId: "call-1",
			input: {
				goal: "First goal",
				workspace: "shared",
				workers: [{ name: "alpha", brief: "Read the API module", kind: "readonly" }],
			},
			signal: new AbortController().signal,
		});
		await vi.waitFor(() => expect(fake.prompts).toHaveLength(1));
		await spawn!.execute({
			sessionId: "coordinator-session",
			turnId: "turn-2",
			toolCallId: "call-2",
			input: {
				goal: "Second goal",
				workers: [{ name: "beta", brief: "Read the UI module", kind: "readonly" }],
			},
			signal: new AbortController().signal,
		});
		const [swarm] = service.listSessions();
		expect(swarm?.goal).toBe("Second goal");
		expect(swarm?.workers.map((worker) => worker.handle)).toEqual(["alpha", "beta"]);
	});

	it("remeasures other workers' copies after a verifier turn ends", async () => {
		const project = join(root, "project");
		await mkdir(project, { recursive: true });
		await writeFile(join(project, "a.txt"), "A");
		vi.mocked(fake.runtime.readSessionWorkingDirectory).mockReturnValue(project);
		const spawn = service.toolRegistrations().find(({ tool }) => tool.name === "swarm_spawn")?.tool;
		await spawn!.execute({
			sessionId: "coordinator-session",
			turnId: "turn-1",
			toolCallId: "call-1",
			input: {
				goal: "Build and verify",
				workers: [
					{ name: "builder", brief: "Write the change", kind: "general" },
					{ name: "checker", brief: "Verify the change", kind: "verifier" },
				],
			},
			signal: new AbortController().signal,
		});
		await vi.waitFor(() => expect(fake.prompts).toHaveLength(2));
		await vi.waitFor(() => {
			const current = service.listSessions()[0];
			expect(current?.workers.every((worker) => worker.state === "running")).toBe(true);
		});
		const spawned = service.listSessions()[0]!;
		const builder = spawned.workers.find((worker) => worker.handle === "builder")!;
		const checker = spawned.workers.find((worker) => worker.handle === "checker")!;
		expect(builder.workingCopyPath).toBeDefined();

		fake.finish(builder.sessionId!);
		await vi.waitFor(() => {
			const worker = service.listSessions()[0]?.workers.find((candidate) => candidate.id === builder.id);
			expect(worker?.state).toBe("completed");
			expect(worker?.copyFingerprint).toBeDefined();
		});

		await writeFile(join(builder.workingCopyPath!, "a.txt"), "A1");
		fake.finish(checker.sessionId!);
		await vi.waitFor(() => {
			const current = service.listSessions()[0]!;
			expect(current.workers.find((worker) => worker.id === checker.id)?.state).toBe("completed");
			const worker = current.workers.find((candidate) => candidate.id === builder.id);
			expect(worker?.unlandedFiles).toBe(1);
			expect(worker?.copyChangedAt).toBeDefined();
		});
	});

	it("publishes the newly opened swarm as soon as the first spawn creates it lazily", async () => {
		const spawn = service.toolRegistrations().find(({ tool }) => tool.name === "swarm_spawn")?.tool;
		await spawn!.execute({
			sessionId: "coordinator-session",
			turnId: "turn-1",
			toolCallId: "call-1",
			input: {
				goal: "Inspect the repo",
				workspace: "shared",
				workers: [{ name: "alpha", brief: "Read the API module", kind: "readonly" }],
			},
			signal: new AbortController().signal,
		});
		expect(published.length).toBeGreaterThanOrEqual(2);
		const first = published[0]!;
		expect(first.status).toBe("running");
		expect(first.workers.map((worker) => worker.handle)).toEqual(["alpha"]);
		// 首次建巢的广播发生在拆任务/派工之前，订阅者能立刻看到蜂巢存在。
		expect(first.tasks).toEqual([]);
	});

	it("publishes create() to subscribers that already know the requested swarm id", async () => {
		const listener = vi.fn();
		const unsubscribe = service.subscribe("swarm-direct", listener);
		const created = await service.create({
			cwd: join(root, "project"),
			workspaceMode: "shared",
			workerCount: 1,
			sessionId: "swarm-direct",
			coordinatorSessionId: "coordinator-session",
		});
		expect(listener).toHaveBeenCalledWith(created);
		expect(published.at(-1)?.id).toBe("swarm-direct");
		unsubscribe();
	});

	it("rejects an unknown worker model before opening the swarm", async () => {
		const spawn = service.toolRegistrations().find(({ tool }) => tool.name === "swarm_spawn")?.tool;
		await expect(
			spawn!.execute({
				sessionId: "coordinator-session",
				turnId: "turn-1",
				toolCallId: "call-1",
				input: {
					goal: "Inspect the repo",
					workers: [{ name: "alpha", brief: "Read the API", kind: "readonly", model: "missing/model" }],
				},
				signal: new AbortController().signal,
			}),
		).rejects.toThrow(/Unknown swarm worker model "missing\/model".*test\/model/);
		expect(service.listSessions()).toEqual([]);
		expect(fake.runtime.createSession).not.toHaveBeenCalled();
	});
});
