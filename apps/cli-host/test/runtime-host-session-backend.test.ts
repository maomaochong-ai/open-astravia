import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Api, type AssistantMessage, type AssistantMessageEvent, EventStream, type Model } from "@astravia/ai";
import { createCodingAgentRuntimeHostSessionConfig } from "@astravia/coding-agent/composition";
import type { CodingAgentRuntimeModelSource } from "@astravia/coding-agent/host-services";
import { CODING_AGENT_SESSION_PROFILE_STATE_READ } from "@astravia/coding-agent/session-extensions";
import { RuntimeHost, type SessionEvent } from "@astravia/runtime-core";
import { afterEach, describe, expect, it } from "vitest";
import {
	createCodingAgentRuntimeComposition,
	createUnsandboxedTestSessionExecutionEnvironment,
} from "./fixtures/runtime-composition.js";

describe("Coding Agent RuntimeHost backend", () => {
	const directories: string[] = [];
	const disposers: Array<() => Promise<void>> = [];

	afterEach(async () => {
		for (const dispose of disposers.splice(0).reverse()) await dispose();
		for (const directory of directories.splice(0).reverse()) {
			await rm(directory, { recursive: true, force: true });
		}
	});

	it("maps supported RuntimeHost session options and resumes the persisted conversation", async () => {
		const cwd = await temporaryDirectory("greenfield-host-workspace-");
		const conversationDir = await temporaryDirectory("greenfield-host-conversations-");
		const composition = await createCodingAgentRuntimeComposition({
			conversationDir,
			cwd,
			createSessionExecutionEnvironment: createUnsandboxedTestSessionExecutionEnvironment,
			scenario: "batch",
			enableSubagents: false,
			modelRegistry: modelRegistry(),
			initialModel: MODEL,
			initialThinkingLevel: "off",
		});
		const runtime = new RuntimeHost({ sessionBackend: composition.runtimeHostBackend });
		disposers.push(async () => {
			await runtime.disposeAllSessions();
			await composition.dispose();
		});

		const sessionOptions = {
			sessionId: "runtime-host-session",
			cwd,
			model: SECOND_MODEL,
			thinkingLevel: "medium" as const,
			executionMode: "full-access" as const,
			enableBackgroundTasks: false,
			includeAgentSkills: false,
			systemPromptAddon: "runtime-host-addon",
		};
		const created = await runtime.createSession(
			createCodingAgentRuntimeHostSessionConfig(composition.agentRuntime, sessionOptions, {
				sessionDir: conversationDir,
				scenario: "batch",
			}),
		);
		expect(runtime.getState(created.sessionId)).toMatchObject({
			model: SECOND_MODEL,
			thinkingLevel: "medium",
			executionMode: "full-access",
		});
		expect(
			runtime.invokeSessionExtensionSync(created.sessionId, CODING_AGENT_SESSION_PROFILE_STATE_READ, undefined)
				.scenario,
		).toBe("batch");
		expect(runtime.getState(created.sessionId).activeToolNames).not.toContain("task_output");
		const sessionPath = runtime.getSessionPath(created.sessionId);
		expect(sessionPath).toBeDefined();
		await runtime.disposeSession(created.sessionId);
		expect(() => runtime.getState(created.sessionId)).toThrow("Session not found");

		const resumed = await runtime.createSession(
			createCodingAgentRuntimeHostSessionConfig(composition.agentRuntime, sessionOptions, {
				sessionDir: conversationDir,
				sessionPath,
				scenario: "batch",
			}),
		);
		expect(resumed.sessionId).toBe(created.sessionId);

		const whitespacePath = await runtime.createSession(
			createCodingAgentRuntimeHostSessionConfig(
				composition.agentRuntime,
				{ ...sessionOptions, sessionId: "whitespace-path-session" },
				{ sessionDir: conversationDir, sessionPath: "   ", scenario: "batch" },
			),
		);
		expect(whitespacePath.sessionId).not.toBe(created.sessionId);
	});

	it("fails closed for an unknown Agent or malformed private Session payload", async () => {
		const cwd = await temporaryDirectory("greenfield-host-gate-workspace-");
		const conversationDir = await temporaryDirectory("greenfield-host-gate-conversations-");
		const composition = await createCodingAgentRuntimeComposition({
			conversationDir,
			cwd,
			createSessionExecutionEnvironment: createUnsandboxedTestSessionExecutionEnvironment,
			scenario: "batch",
			enableSubagents: false,
			modelRegistry: modelRegistry(),
			initialModel: MODEL,
			initialThinkingLevel: "off",
		});
		const runtime = new RuntimeHost({ sessionBackend: composition.runtimeHostBackend });
		disposers.push(async () => {
			await runtime.disposeAllSessions();
			await composition.dispose();
		});

		await expect(
			runtime.createSession({
				agent: { id: "reviewer", sessionConfiguration: { sessionId: "unknown-agent" } },
			}),
		).rejects.toThrow("cannot execute Agent reviewer");
		await expect(
			runtime.createSession({
				agent: {
					id: composition.agentRuntime.agentId,
					sessionConfiguration: { sessionId: " malformed " },
				},
			}),
		).rejects.toThrow("sessionId must be a non-empty trimmed string");
	});

	it("retries transient model failures and suppresses recovered error events", async () => {
		const cwd = await temporaryDirectory("greenfield-host-retry-workspace-");
		const conversationDir = await temporaryDirectory("greenfield-host-retry-conversations-");
		const responses = [assistantMessage("error", "503 service unavailable"), assistantMessage("stop")];
		let callCount = 0;
		const composition = await createCodingAgentRuntimeComposition({
			conversationDir,
			cwd,
			createSessionExecutionEnvironment: createUnsandboxedTestSessionExecutionEnvironment,
			scenario: "batch",
			enableSubagents: false,
			modelRegistry: modelRegistry(),
			initialModel: MODEL,
			initialThinkingLevel: "off",
			streamFn: () => new RecordedAssistantStream(responses[callCount++] ?? assistantMessage("stop")),
			runtimeHostRetrySettings: {
				getRetrySettings: () => ({ enabled: true, maxRetries: 1, baseDelayMs: 0, maxDelayMs: 0 }),
				setRetryEnabled() {},
			},
		});
		const runtime = new RuntimeHost({ sessionBackend: composition.runtimeHostBackend });
		disposers.push(async () => {
			await runtime.disposeAllSessions();
			await composition.dispose();
		});
		const { sessionId } = await runtime.createSession(
			createCodingAgentRuntimeHostSessionConfig(
				composition.agentRuntime,
				// 默认执行模式需要平台沙箱；显式 full-access 让用例在没有沙箱后端的平台（如 Windows）也能跑。
				{ sessionId: "retry-session", cwd, executionMode: "full-access" },
				{ sessionDir: conversationDir, scenario: "batch" },
			),
		);
		const events: SessionEvent[] = [];
		const unsubscribe = runtime.subscribe(sessionId, (event) => events.push(event));

		await runtime.prompt(sessionId, { text: "hello" });
		unsubscribe();

		expect(callCount).toBe(2);
		const eventTypes = events.map((event) => event.type);
		expect(eventTypes).toContain("retry.start");
		expect(eventTypes).toContain("retry.end");
		expect(events.some((event) => event.channel === "assistant" && event.type === "error")).toBe(true);
		expect(events.filter((event) => event.channel !== "assistant").map((event) => event.type)).not.toContain("error");
	});

	async function temporaryDirectory(prefix: string): Promise<string> {
		const directory = await mkdtemp(join(tmpdir(), prefix));
		directories.push(directory);
		return directory;
	}
});

function modelRegistry(): CodingAgentRuntimeModelSource {
	return {
		refresh() {},
		getAvailable: () => [MODEL, SECOND_MODEL],
		find: (provider, modelId) =>
			[MODEL, SECOND_MODEL].find((model) => model.provider === provider && model.id === modelId),
		getApiKey: async () => "test-key",
		setServerToken() {},
		loadRemoteModels: async () => undefined,
	};
}

const MODEL: Model<Api> = {
	id: "default-model",
	name: "Default Model",
	api: "openai-responses",
	provider: "test",
	baseUrl: "https://example.test",
	reasoning: true,
	input: ["text"],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	contextWindow: 8_000,
	maxTokens: 1_000,
};

const SECOND_MODEL: Model<Api> = {
	...MODEL,
	id: "session-model",
	name: "Session Model",
};

class RecordedAssistantStream extends EventStream<AssistantMessageEvent, AssistantMessage> {
	constructor(message: AssistantMessage) {
		super(
			(event) => event.type === "done" || event.type === "error",
			(event) => {
				if (event.type === "done") return event.message;
				if (event.type === "error") return event.error;
				throw new Error("Unexpected assistant event");
			},
		);
		queueMicrotask(() => {
			if (message.stopReason === "error") {
				this.push({ type: "error", reason: "error", error: message });
				return;
			}
			this.push({ type: "done", reason: "stop", message });
		});
	}
}

function assistantMessage(stopReason: "stop" | "error", errorMessage?: string): AssistantMessage {
	return {
		role: "assistant",
		content: [],
		api: "openai-responses",
		provider: "test",
		model: MODEL.id,
		usage: {
			input: 1,
			output: 1,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 2,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason,
		errorMessage,
		timestamp: Date.now(),
	};
}
