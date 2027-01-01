import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	AGENT_SWARM_CONFIGURATION,
	SWARM_SESSION_STATE_CUSTOM_TYPE,
	type SwarmSessionDocument,
} from "@astravia/agent-swarm";
import type { RuntimeHost } from "@astravia/runtime-core";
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

const { SwarmSessionService } = await import("./swarm-session-service.js");

function fakeRuntime(persistedSessions: readonly SwarmSessionDocument[] = []) {
	const runtime = {
		readSessionDocument: vi.fn(() => ({
			entries: persistedSessions.map((session) => ({
				type: "custom",
				customType: SWARM_SESSION_STATE_CUSTOM_TYPE,
				data: { customType: SWARM_SESSION_STATE_CUSTOM_TYPE, session },
			})),
		})),
		appendSessionMetadataEntry: vi.fn(async () => undefined),
		getSessionPath: vi.fn((sessionId: string) => `/sessions/${sessionId}.jsonl`),
		readSessionWorkingDirectory: vi.fn(() => "/work"),
		readSessionAvailableModels: vi.fn(() => []),
		readSessionCurrentModel: vi.fn(() => undefined),
		invokeSessionExtensionSync: vi.fn(),
		getState: vi.fn(() => ({ isStreaming: false })),
		getMessages: vi.fn(() => []),
		subscribe: vi.fn(() => () => undefined),
		abort: vi.fn(async () => undefined),
		updateSettings: vi.fn(async () => undefined),
		promptWhenAvailable: vi.fn(async () => ({ status: "completed" as const })),
		deliverSessionContext: vi.fn(async () => undefined),
		createSession: vi.fn(async () => ({ sessionId: "worker-session" })),
		disposeSession: vi.fn(async () => undefined),
	} as unknown as RuntimeHost;
	return runtime;
}

describe("SwarmSessionService coordinator subscriptions", () => {
	let root: string;

	beforeEach(async () => {
		root = await mkdtemp(join(tmpdir(), "astravia-swarm-coordinator-sub-"));
	});

	afterEach(async () => {
		await rm(root, { recursive: true, force: true });
	});

	it("pushes creation and later state changes to the coordinator listener only and stops after unsubscribe", async () => {
		const service = new SwarmSessionService({
			runtime: () => fakeRuntime(),
			rootDirectory: root,
			readSwarmSettings: () => AGENT_SWARM_CONFIGURATION.defaultValue,
		});
		const received: SwarmSessionDocument[] = [];
		const other = vi.fn();
		const unsubscribe = service.subscribeCoordinator("coordinator-a", (session) => received.push(session));
		const unsubscribeOther = service.subscribeCoordinator("coordinator-b", other);

		const created = await service.create({
			cwd: join(root, "work-a"),
			workspaceMode: "shared",
			workerCount: 1,
			coordinatorSessionId: "coordinator-a",
		});
		expect(received).toHaveLength(1);
		expect(received[0]?.id).toBe(created.id);
		expect(other).not.toHaveBeenCalled();

		await service.pause(created.id);
		expect(received).toHaveLength(2);
		expect(received[1]?.status).toBe("paused");
		expect(other).not.toHaveBeenCalled();

		unsubscribe();
		await service.resume(created.id);
		expect(received).toHaveLength(2);
		expect(other).not.toHaveBeenCalled();
		unsubscribeOther();
	});

	it("delivers the lazily opened swarm before a swarm id exists, then its updates", async () => {
		const service = new SwarmSessionService({
			runtime: () => fakeRuntime(),
			rootDirectory: root,
			readSwarmSettings: () => AGENT_SWARM_CONFIGURATION.defaultValue,
		});
		const received: SwarmSessionDocument[] = [];
		service.subscribeCoordinator("coordinator-lazy", (session) => received.push(session));
		const unrelated = vi.fn();
		service.subscribeCoordinator("coordinator-unrelated", unrelated);

		const spawn = service.toolRegistrations().find(({ tool }) => tool.name === "swarm_spawn")?.tool;
		expect(spawn).toBeDefined();
		await spawn!.execute({
			sessionId: "coordinator-lazy",
			turnId: "turn-1",
			toolCallId: "call-1",
			input: {
				goal: "Inspect the repo",
				workspace: "shared",
				workers: [{ name: "scout", brief: "Read the API module", kind: "readonly" }],
			},
			signal: new AbortController().signal,
		});

		expect(received.length).toBeGreaterThan(0);
		expect(received[0]?.coordinator.sessionId).toBe("coordinator-lazy");
		expect(received[0]?.workers[0]?.handle).toBe("scout");
		expect(unrelated).not.toHaveBeenCalled();

		const swarmId = received[0]!.id;
		const beforePause = received.length;
		await service.pause(swarmId);
		expect(received.length).toBeGreaterThan(beforePause);
		expect(received.at(-1)?.id).toBe(swarmId);
		expect(received.at(-1)?.status).toBe("paused");
		expect(unrelated).not.toHaveBeenCalled();
	});

	it("isolates a throwing listener so other coordinators still receive updates", async () => {
		const service = new SwarmSessionService({
			runtime: () => fakeRuntime(),
			rootDirectory: root,
			readSwarmSettings: () => AGENT_SWARM_CONFIGURATION.defaultValue,
		});
		const good = vi.fn();
		service.subscribeCoordinator("coordinator-a", () => {
			throw new Error("listener boom");
		});
		service.subscribeCoordinator("coordinator-a", good);

		await service.create({
			cwd: join(root, "work-a"),
			workspaceMode: "shared",
			workerCount: 1,
			coordinatorSessionId: "coordinator-a",
		});
		expect(good).toHaveBeenCalledTimes(1);
	});

	it("notifies the rebound coordinator id when a swarm is reloaded from disk", async () => {
		const historical: SwarmSessionDocument = {
			schemaVersion: 1,
			id: "swarm-1",
			name: "Swarm",
			cwd: "/work",
			workspaceMode: "shared",
			status: "paused",
			coordinator: { id: "coordinator:swarm-1", sessionId: "old-session-id" },
			workers: [{ id: "worker-1", handle: "builder", sessionId: "worker-session-1", state: "idle" }],
			tasks: [],
			board: [],
			createdAt: 1,
			updatedAt: 1,
		};
		const service = new SwarmSessionService({
			runtime: () => fakeRuntime([historical]),
			rootDirectory: root,
			readSwarmSettings: () => AGENT_SWARM_CONFIGURATION.defaultValue,
		});
		const received: SwarmSessionDocument[] = [];
		service.subscribeCoordinator("new-session-id", (session) => received.push(session));
		const old = vi.fn();
		service.subscribeCoordinator("old-session-id", old);

		expect(service.findByCoordinator("new-session-id")?.coordinator.sessionId).toBe("new-session-id");
		await vi.waitFor(() => expect(received).toHaveLength(1));
		expect(received[0]?.coordinator.sessionId).toBe("new-session-id");
		expect(old).not.toHaveBeenCalled();
	});
});
