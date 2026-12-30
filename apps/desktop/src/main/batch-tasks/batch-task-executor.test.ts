import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AssistantMessage } from "@astravia/ai";
import type { RuntimeHost } from "@astravia/runtime-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BatchTaskState } from "./batch-task-state.js";
import type { BatchProject, BatchTask } from "./batch-task-storage.js";

const mocks = vi.hoisted(() => ({
	getTaskState: vi.fn(),
	saveTaskState: vi.fn(async (_projectId: string, _taskId: string, _state: BatchTaskState) => {}),
	verifyArtifacts: vi.fn(async () => ({ ok: true as const, matchedFiles: [] })),
	monitorRuntimeSession: vi.fn(),
	stopMonitoringRuntimeSession: vi.fn(),
	recordBatchRunStarted: vi.fn(),
}));

vi.mock("../app-monitor/app-monitor-service.js", () => ({
	monitorRuntimeSession: mocks.monitorRuntimeSession,
	stopMonitoringRuntimeSession: mocks.stopMonitoringRuntimeSession,
	recordBatchRunStarted: mocks.recordBatchRunStarted,
}));
vi.mock("../execution-mode.js", () => ({
	resolveExecutionMode: () => "full-access",
}));
vi.mock("../ipc/fs.js", () => ({
	readDesktopConfig: async () => ({ defaultExecutionMode: "full-access" }),
}));
vi.mock("../logger.js", () => ({
	getAppLogger: () => ({
		debug: vi.fn(),
		info: vi.fn(),
		warn: vi.fn(),
		error: vi.fn(),
	}),
}));
vi.mock("../sandbox/capability.js", () => ({
	assertSandboxAvailableForMode: async () => {},
}));
vi.mock("../webhook/index.js", () => ({
	getWebhookManager: () => ({ broadcast: vi.fn(async () => {}) }),
}));
vi.mock("./artifact-validator", () => ({
	verifyArtifacts: mocks.verifyArtifacts,
}));
vi.mock("./batch-task-state", () => ({
	getTaskState: mocks.getTaskState,
	saveTaskState: mocks.saveTaskState,
}));
vi.mock("./batch-task-storage", () => ({
	DEFAULT_BATCH_TIMEOUT_MINUTES: 60,
	getProject: async () => undefined,
}));
vi.mock("./notification-templates.js", () => ({
	buildProjectSummaryMessage: vi.fn(),
	buildTaskFinishedMessage: vi.fn(),
	isProjectFinished: () => false,
}));

import {
	type BatchTaskEvent,
	enqueueResumeTask,
	enqueueRunTask,
	getBatchTaskExecutorState,
	getExecutingTaskIds,
	getQueuedTaskIds,
	shutdownBatchTaskExecutor,
	subscribeBatchTaskEvents,
} from "./batch-task-executor.js";

describe("batch RuntimeHost consumer", () => {
	const directories: string[] = [];

	beforeEach(() => {
		vi.clearAllMocks();
	});

	afterEach(async () => {
		for (const directory of directories.splice(0).reverse()) {
			await rm(directory, { recursive: true, force: true });
		}
	});

	it("creates, finalizes and then releases one batch session", async () => {
		const projectDir = await temporaryDirectory("desktop-batch-project-");
		const taskDir = await temporaryDirectory("desktop-batch-task-");
		const project = batchProject(projectDir);
		const task = batchTask(taskDir);
		project.tasks.push(task);
		const createSession = vi.fn(async () => ({ sessionId: "batch-session" }));
		let finishRename: () => void = () => {};
		const renameSessionById = vi.fn(
			() =>
				new Promise<void>((resolve) => {
					finishRename = resolve;
				}),
		);
		const disposed: string[] = [];
		const disposeSession = async (sessionId: string) => {
			disposed.push(sessionId);
		};
		const prompt = vi.fn(async () => {});
		const runtime = {
			createSession,
			getState: () => ({ isStreaming: false }),
			getSessionPath: () => join(projectDir, ".astravia", "sessions", "batch.jsonl"),
			getMessages: () => [assistantMessage("batch completed")],
			prompt,
			renameSessionById,
			disposeSession,
		} as unknown as RuntimeHost;
		const completed = waitForBatchEvent((event) => event.type === "task.completed" && event.taskId === task.id);

		enqueueRunTask(project, task, runtime);
		await vi.waitFor(() => expect(renameSessionById).toHaveBeenCalledOnce());
		expect(prompt).not.toHaveBeenCalled();
		finishRename();
		await completed;

		expect(createSession).toHaveBeenCalledWith({
			cwd: task.cwd,
			sessionDir: join(project.id, ".astravia", "sessions"),
			agent: {
				id: "coding-agent",
				sessionConfiguration: {
					scenario: "batch",
					agentMode: "work",
					systemPromptAddon: expect.stringContaining("## 批量任务上下文"),
					enableBackgroundTasks: false,
				},
			},
			executionMode: "full-access",
			env: {
				TMPDIR: join(task.cwd, ".tmp"),
				TEMP: join(task.cwd, ".tmp"),
				TMP: join(task.cwd, ".tmp"),
			},
		});
		expect(prompt).toHaveBeenCalledWith("batch-session", {
			text: project.prompt,
			modelKey: "test/provider-model",
			promptRef: { kind: "skill", name: "batch-skill" },
		});
		expect(renameSessionById).toHaveBeenCalledWith("batch-session", `${project.name}: ${task.name}`);
		expect(mocks.saveTaskState.mock.calls.map(([, , state]) => state.status)).toEqual(["running", "completed"]);
		await vi.waitFor(() => expect(getExecutingTaskIds()).not.toContain(task.id));
		await vi.waitFor(() => expect(disposed).toEqual(["batch-session"]));
	});

	it("recreates a released paused session from its session path on resume", async () => {
		const projectDir = await temporaryDirectory("desktop-batch-resume-project-");
		const taskDir = await temporaryDirectory("desktop-batch-resume-task-");
		const project = batchProject(projectDir);
		const task = { ...batchTask(taskDir), status: "paused" as const, sessionId: "paused-session" };
		project.tasks.push(task);
		const pausedPath = join(projectDir, ".astravia", "sessions", "paused.jsonl");
		mocks.getTaskState.mockResolvedValue({
			taskId: task.id,
			status: "paused",
			sessionId: "paused-session",
			sessionPath: pausedPath,
			executionMode: "full-access",
			lastModified: 1,
		});
		const createSession = vi.fn(async () => ({ sessionId: "restored-session" }));
		const disposed: string[] = [];
		const disposeSession = async (sessionId: string) => {
			disposed.push(sessionId);
		};
		const prompt = vi.fn(async () => {});
		const runtime = {
			createSession,
			getState: (id: string) => {
				if (id === "restored-session") return { isStreaming: false };
				throw new Error("SESSION_NOT_FOUND");
			},
			getSessionPath: () => pausedPath,
			getMessages: () => [assistantMessage("resume completed")],
			prompt,
			renameSessionById: vi.fn(),
			disposeSession,
		} as unknown as RuntimeHost;
		const completed = waitForBatchEvent((event) => event.type === "task.completed" && event.taskId === task.id);

		enqueueResumeTask(project, task, runtime, "Continue the paused task");
		await completed;

		expect(createSession).toHaveBeenCalledWith(
			expect.objectContaining({
				cwd: task.cwd,
				sessionDir: join(project.id, ".astravia", "sessions"),
				sessionPath: pausedPath,
				executionMode: "full-access",
			}),
		);
		expect(prompt).toHaveBeenCalledWith("restored-session", {
			text: "Continue the paused task",
			modelKey: "test/provider-model",
		});
		await vi.waitFor(() => expect(disposed).toEqual(["restored-session"]));
	});

	it("reuses a resident paused session without recreating it", async () => {
		const projectDir = await temporaryDirectory("desktop-batch-resident-project-");
		const taskDir = await temporaryDirectory("desktop-batch-resident-task-");
		const project = batchProject(projectDir);
		const task = { ...batchTask(taskDir), status: "paused" as const, sessionId: "paused-session" };
		project.tasks.push(task);
		mocks.getTaskState.mockResolvedValue({
			taskId: task.id,
			status: "paused",
			sessionId: "paused-session",
			sessionPath: join(projectDir, ".astravia", "sessions", "paused.jsonl"),
			executionMode: "full-access",
			lastModified: 1,
		});
		const createSession = vi.fn();
		const disposed: string[] = [];
		const disposeSession = async (sessionId: string) => {
			disposed.push(sessionId);
		};
		const prompt = vi.fn(async () => {});
		const runtime = {
			createSession,
			getState: () => ({ isStreaming: false }),
			getMessages: () => [assistantMessage("resume completed")],
			prompt,
			renameSessionById: vi.fn(),
			disposeSession,
		} as unknown as RuntimeHost;
		const completed = waitForBatchEvent((event) => event.type === "task.completed" && event.taskId === task.id);

		enqueueResumeTask(project, task, runtime, "Continue the paused task");
		await completed;

		expect(prompt).toHaveBeenCalledWith("paused-session", {
			text: "Continue the paused task",
			modelKey: "test/provider-model",
		});
		await vi.waitFor(() => expect(disposed).toEqual(["paused-session"]));
	});

	it("passes every selected skill through promptRefs so one task can combine several", async () => {
		const projectDir = await temporaryDirectory("desktop-batch-multi-project-");
		const taskDir = await temporaryDirectory("desktop-batch-multi-task-");
		const project = batchProject(projectDir);
		project.skills = [
			{ type: "skill", name: "review" },
			{ type: "skill", name: "audit" },
		];
		const task = batchTask(taskDir);
		project.tasks.push(task);
		const prompt = vi.fn(async () => {});
		const runtime = {
			createSession: vi.fn(async () => ({ sessionId: "batch-multi-session" })),
			getState: () => ({ isStreaming: false }),
			getSessionPath: () => join(projectDir, ".astravia", "sessions", "multi.jsonl"),
			getMessages: () => [assistantMessage("multi completed")],
			prompt,
			renameSessionById: vi.fn(),
			disposeSession: vi.fn(async () => {}),
		} as unknown as RuntimeHost;
		const completed = waitForBatchEvent((event) => event.type === "task.completed" && event.taskId === task.id);

		enqueueRunTask(project, task, runtime);
		await completed;

		expect(prompt).toHaveBeenCalledWith("batch-multi-session", {
			text: project.prompt,
			modelKey: "test/provider-model",
			promptRefs: [
				{ kind: "skill", name: "review" },
				{ kind: "skill", name: "audit" },
			],
		});
	});

	it("aborts active work and does not drain queued work during shutdown", async () => {
		const projectDir = await temporaryDirectory("desktop-batch-shutdown-project-");
		const firstTaskDir = await temporaryDirectory("desktop-batch-shutdown-first-");
		const secondTaskDir = await temporaryDirectory("desktop-batch-shutdown-second-");
		const project = batchProject(projectDir);
		const firstTask = batchTask(firstTaskDir);
		const secondTask = batchTask(secondTaskDir);
		project.tasks.push(firstTask, secondTask);
		let finishPrompt: () => void = () => {};
		const prompt = vi.fn(
			() =>
				new Promise<void>((resolve) => {
					finishPrompt = resolve;
				}),
		);
		const abort = vi.fn(async () => {
			finishPrompt();
		});
		const createSession = vi.fn(async () => ({ sessionId: "batch-active-session" }));
		const runtime = {
			abort,
			createSession,
			getState: () => ({ isStreaming: false }),
			getMessages: () => [assistantMessage("aborted")],
			getSessionPath: () => join(projectDir, ".astravia", "sessions", "batch.jsonl"),
			prompt,
			renameSessionById: vi.fn(),
			disposeSession: vi.fn(async () => {}),
		} as unknown as RuntimeHost;

		enqueueRunTask(project, firstTask, runtime);
		enqueueRunTask(project, secondTask, runtime);
		await vi.waitFor(() => {
			expect(getExecutingTaskIds()).toContain(firstTask.id);
			expect(prompt).toHaveBeenCalledOnce();
		});
		expect(getQueuedTaskIds(project.id)).toEqual([secondTask.id]);
		expect(getBatchTaskExecutorState()).toMatchObject({
			acceptingJobs: true,
			shutdownStarted: false,
			activeTasks: [{ projectId: project.id, taskId: firstTask.id, sessionId: "batch-active-session" }],
			queuedTaskIds: [secondTask.id],
		});

		const firstShutdown = shutdownBatchTaskExecutor();
		const secondShutdown = shutdownBatchTaskExecutor();
		await vi.waitFor(() => expect(abort).toHaveBeenCalledWith("batch-active-session"));
		finishPrompt();
		await Promise.all([firstShutdown, secondShutdown]);

		expect(createSession).toHaveBeenCalledOnce();
		expect(getExecutingTaskIds()).toEqual([]);
		expect(getQueuedTaskIds()).toEqual([]);
		expect(() => enqueueRunTask(project, secondTask, runtime)).toThrowError("Batch task executor is shutting down");
	});

	async function temporaryDirectory(prefix: string): Promise<string> {
		const directory = await mkdtemp(join(tmpdir(), prefix));
		directories.push(directory);
		return directory;
	}
});

function waitForBatchEvent(predicate: (event: BatchTaskEvent) => boolean): Promise<BatchTaskEvent> {
	return new Promise((resolve) => {
		const unsubscribe = subscribeBatchTaskEvents((event) => {
			if (!predicate(event)) return;
			unsubscribe();
			resolve(event);
		});
	});
}

function batchProject(projectDir: string): BatchProject {
	return {
		id: projectDir,
		name: "Batch Project",
		prompt: "Run the batch task",
		modelKey: "test/provider-model",
		concurrency: 1,
		executionMode: "full-access",
		skills: [{ type: "skill", name: "batch-skill" }],
		tasks: [],
		createdAt: 1,
		updatedAt: 1,
	};
}

function batchTask(taskDir: string): BatchTask {
	return {
		id: `task-${taskDir}`,
		name: "Batch Task",
		cwd: taskDir,
		sourcePath: join(taskDir, "source"),
		status: "pending",
		createdAt: 1,
		updatedAt: 1,
	};
}

function assistantMessage(text: string): AssistantMessage {
	return {
		role: "assistant",
		content: [{ type: "text", text }],
		api: "openai-responses",
		provider: "test",
		model: "batch-test-model",
		usage: {
			input: 1,
			output: 1,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 2,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "stop",
		timestamp: 1,
	};
}
