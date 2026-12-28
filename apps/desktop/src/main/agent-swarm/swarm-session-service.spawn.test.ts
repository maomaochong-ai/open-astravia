import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AGENT_SWARM_CONFIGURATION, type SwarmSessionDocument } from "@astravia/agent-swarm";
import type { RuntimeHost, SessionEvent } from "@astravia/runtime-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
			const sessionId = `worker-session-${++counter}`;
			createdConfigs.push(config);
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
		expect(
			fake.prompts.some((prompt) => prompt.sessionId === "coordinator-session" && prompt.text === "继续推进"),
		).toBe(true);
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

		const swarmId = service.listSessions()[0]!.id;
		await service.pause(swarmId);
		expect(service.workingCoordinatorSessionIds()).toEqual([]);

		await service.send(swarmId, { requestId: "req-1", text: "继续推进" });
		expect(service.workingCoordinatorSessionIds()).toEqual(["coordinator-session"]);

		await service.endSwarm(swarmId, "done");
		expect(service.workingCoordinatorSessionIds()).toEqual([]);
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
