import { mkdtemp, rm } from "node:fs/promises";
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

const PERSIST_DELAY_MS = 10;

function createFakeRuntime() {
	const entries: Array<{ type: string; customType?: string; data?: unknown }> = [];
	const savedSessions: SwarmSessionDocument[] = [];
	let counter = 0;
	const runtime = {
		createSession: vi.fn(async () => ({ sessionId: `worker-session-${++counter}` })),
		getSessionPath: vi.fn((sessionId: string) => `/sessions/${sessionId}.jsonl`),
		readSessionWorkingDirectory: vi.fn(() => "/work"),
		readSessionAvailableModels: vi.fn(() => [{ provider: "test", id: "model" }]),
		readSessionCurrentModel: vi.fn(() => ({ provider: "test", id: "model" })),
		updateSettings: vi.fn(async () => undefined),
		readSessionDocument: vi.fn(() => ({ entries: [...entries] })),
		appendSessionMetadataEntry: vi.fn(async (_sessionId: string, customType: string, data?: unknown) => {
			// 模拟真实落盘延迟，让并发调用在“读后写前”重叠。
			await new Promise((resolve) => setTimeout(resolve, PERSIST_DELAY_MS));
			entries.push({ type: "custom", customType, data });
			const record = data as { session?: SwarmSessionDocument } | undefined;
			if (record?.session) savedSessions.push(record.session);
		}),
		invokeSessionExtensionSync: vi.fn(),
		subscribe: vi.fn((_sessionId: string, _handler: (event: SessionEvent) => void) => () => undefined),
		promptWhenAvailable: vi.fn(async () => ({ status: "completed" as const })),
		getState: () => ({ isStreaming: false }),
		getMessages: () => [],
		abort: vi.fn(async () => undefined),
		disposeSession: vi.fn(async () => undefined),
	} as unknown as RuntimeHost;
	return { runtime, savedSessions };
}

function findTool(service: InstanceType<typeof SwarmSessionService>, name: string) {
	const registration = service.toolRegistrations().find(({ tool }) => tool.name === name);
	if (!registration) throw new Error(`Tool not registered: ${name}`);
	return registration.tool;
}

function executeInput(input: Record<string, unknown>) {
	return {
		sessionId: "coordinator-session",
		turnId: "turn-1",
		toolCallId: "call-1",
		input,
		signal: new AbortController().signal,
	} as never;
}

describe("SwarmSessionService concurrent state writes", () => {
	let root: string;
	let service: InstanceType<typeof SwarmSessionService>;
	let fake: ReturnType<typeof createFakeRuntime>;

	beforeEach(async () => {
		root = await mkdtemp(join(tmpdir(), "astravia-swarm-concurrency-"));
		fake = createFakeRuntime();
		service = new SwarmSessionService({
			runtime: () => fake.runtime,
			rootDirectory: root,
			readSwarmSettings: () => AGENT_SWARM_CONFIGURATION.defaultValue,
		});
	});

	afterEach(async () => {
		await rm(root, { recursive: true, force: true });
	});

	it("keeps task and board updates from concurrent tool calls", async () => {
		const spawn = findTool(service, "swarm_spawn");
		await spawn.execute(
			executeInput({
				goal: "Concurrent updates",
				workspace: "shared",
				workers: [{ name: "alpha", brief: "Inspect the module", kind: "readonly" }],
			}),
		);
		const tasksTool = findTool(service, "swarm_tasks");
		const boardTool = findTool(service, "board_post");

		await Promise.all([
			tasksTool.execute(executeInput({ tasks: [{ title: "first concurrent task" }] })),
			tasksTool.execute(executeInput({ tasks: [{ title: "second concurrent task" }] })),
			boardTool.execute(executeInput({ to: ["alpha"], intent: "inform", text: "concurrent board note" })),
		]);

		const current = service.listSessions()[0]!;
		const titles = current.tasks.map((task) => task.title);
		expect(titles).toEqual(expect.arrayContaining(["first concurrent task", "second concurrent task"]));
		expect(current.board.some((post) => post.text === "concurrent board note")).toBe(true);

		// 最后落盘的文档同样包含全部并发写入，而不是某一次调用读到的旧快照。
		const latestSaved = fake.savedSessions.at(-1)!;
		expect(latestSaved.tasks.map((task) => task.title)).toEqual(
			expect.arrayContaining(["first concurrent task", "second concurrent task"]),
		);
		expect(latestSaved.board.some((post) => post.text === "concurrent board note")).toBe(true);
	});

	it("pauses a swarm that was only persisted in the conversation and never loaded in memory", async () => {
		const spawn = findTool(service, "swarm_spawn");
		await spawn.execute(
			executeInput({
				goal: "Stop from a reopened conversation",
				workspace: "shared",
				workers: [{ name: "alpha", brief: "Inspect the module", kind: "readonly" }],
			}),
		);
		const fresh = new SwarmSessionService({
			runtime: () => fake.runtime,
			rootDirectory: root,
			readSwarmSettings: () => AGENT_SWARM_CONFIGURATION.defaultValue,
		});
		await fresh.pauseIfRunningForCoordinator("coordinator-session");
		const paused = fresh.listSessions()[0];
		expect(paused?.status).toBe("paused");
		expect(fake.savedSessions.at(-1)?.status).toBe("paused");
	});
});
