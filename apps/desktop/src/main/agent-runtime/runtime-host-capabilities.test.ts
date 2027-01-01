import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Api, type AssistantMessage, type AssistantMessageEvent, EventStream, type Model } from "@astravia/ai";
import {
	type CodingAgentRuntimeCompositionOptions,
	createCodingAgentRuntimeSessionSelection,
} from "@astravia/coding-agent/composition";
import type {
	CodingAgentPluginRuntimeSource,
	CodingAgentRuntimeModelSource,
} from "@astravia/coding-agent/host-services";
import type {
	AgentPluginContinuationInvocation,
	AgentPluginSystemPromptInvocation,
	AgentPluginToolInvocation,
} from "@astravia/coding-agent/plugin-runtime";
import {
	CODING_AGENT_NEXT_PROMPT_SUGGESTIONS,
	CODING_AGENT_SESSION_TITLE_GENERATE,
} from "@astravia/coding-agent/session-extensions";
import { RuntimeHost } from "@astravia/runtime-core";
import { DesktopRuntimeBackendPool } from "@astravia/runtime-desktop";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getDesktopUserQuestionBroker } from "../conversations/user-question-broker.js";
import { createDesktopCodingAgentFunctionSource } from "./function-extension-source.js";
import { createDesktopPromptRuntimeSources } from "./resource-runtime.js";

const TEST_FUNCTION_LOGGER = { warn: vi.fn() };

describe("Desktop RuntimeHost capabilities", () => {
	const directories: string[] = [];
	const disposers: Array<() => Promise<void>> = [];

	afterEach(async () => {
		for (const dispose of disposers.splice(0).reverse()) await dispose();
		for (const directory of directories.splice(0).reverse()) {
			await rm(directory, { recursive: true, force: true });
		}
	});

	it("applies updated assistance settings to an open Desktop session without following its chat reasoning", async () => {
		const cwd = await temporaryDirectory("desktop-runtime-assistance-workspace-");
		const sessionDir = await temporaryDirectory("desktop-runtime-assistance-sessions-");
		const agentDir = await temporaryDirectory("desktop-runtime-assistance-agent-");
		const preferred = { ...MODEL, id: "assistance-model" };
		const calls: [string, string | undefined][] = [];
		let predictionPreference: { modelKey: string; reasoning: string } | undefined;
		const pool = new DesktopRuntimeBackendPool({
			compositionDefaults: {
				activation: { mode: "explicit", toolNames: [] },
				modelRegistry: { ...modelRegistry(), getAvailable: () => [MODEL, preferred] },
				initialModel: MODEL,
				resolveSystemPromptOptions: () => ({ customPrompt: "Session assistance test", scenario: "conversation" }),
				readSessionAssistancePreference: async (task) =>
					task === "next-prompts.generate" ? predictionPreference : undefined,
				streamFn: (model, context, options) => {
					calls.push([model.id, options?.reasoning]);
					const response = context.tools?.some(({ name }) => name === "provide_prompt_suggestions")
						? assistantToolCall("provide_prompt_suggestions", { suggestions: ["Continue"] })
						: assistantText("Recorded answer");
					return new RecordedAssistantStream({ ...response, model: model.id });
				},
			},
		});
		const runtime = new RuntimeHost({ sessionBackend: pool, getDefaultExecutionMode: () => "full-access" });
		registerDisposal(runtime, pool);
		const { sessionId } = await runtime.createSession({ cwd, sessionDir, agentDir, thinkingLevel: "high" });
		await expect(
			runtime.invokeSessionExtension(sessionId, CODING_AGENT_SESSION_TITLE_GENERATE, {
				userText: "Write release notes",
				assistantText: "",
			}),
		).resolves.toBe("Recorded answer");
		predictionPreference = { modelKey: `${preferred.provider}/${preferred.id}`, reasoning: "medium" };
		await expect(
			runtime.invokeSessionExtension(sessionId, CODING_AGENT_NEXT_PROMPT_SUGGESTIONS, { conversation: "Hello" }),
		).resolves.toEqual(["Continue"]);
		await runtime.prompt(sessionId, { text: "Proceed with the release notes" });
		runtime.setSessionThinkingLevel(sessionId, "off");
		predictionPreference = undefined;
		await expect(
			runtime.invokeSessionExtension(sessionId, CODING_AGENT_NEXT_PROMPT_SUGGESTIONS, { conversation: "Proceed" }),
		).resolves.toEqual(["Continue"]);
		expect(calls).toEqual([
			// Title generation intentionally disables reasoning to keep the title out of thinking.
			[MODEL.id, undefined],
			[preferred.id, "medium"],
			[MODEL.id, "high"],
			[MODEL.id, "minimal"],
		]);
	});

	it("passes plugin prompt, tool and continuation capabilities through the Desktop backend pool", async () => {
		const cwd = await temporaryDirectory("desktop-runtime-plugin-workspace-");
		const sessionDir = await temporaryDirectory("desktop-runtime-plugin-sessions-");
		const modelCalls: Array<{ readonly prompt?: string; readonly tools: readonly string[] }> = [];
		const responses = [
			assistantToolCall("plugin_artifact", { title: "Report" }),
			assistantText("artifact complete"),
			assistantText("plugin continuation complete"),
			assistantText("plugins disabled"),
		];
		let responseIndex = 0;
		const toolInvocations: AgentPluginToolInvocation[] = [];
		const systemPromptInvocations: AgentPluginSystemPromptInvocation[] = [];
		const continuationInvocations: AgentPluginContinuationInvocation[] = [];
		let currentPluginConfiguration: ReturnType<CodingAgentPluginRuntimeSource["readAgentPlugins"]> =
			pluginConfiguration();
		const pluginListeners = new Set<() => void>();
		const pluginRuntime: CodingAgentPluginRuntimeSource = {
			readAgentPlugins: () => currentPluginConfiguration,
			subscribe: (listener) => {
				pluginListeners.add(listener);
				return () => pluginListeners.delete(listener);
			},
			invokeTool: async (invocation) => {
				toolInvocations.push(invocation);
				return { value: { text: "artifact created" }, effects: [] };
			},
			invokeSystemPrompt: async (invocation) => {
				systemPromptInvocations.push(invocation);
				return [
					{
						type: "addBlock",
						block: {
							id: "plugin.desktop-runtime-host",
							type: "plugin",
							source: { kind: "plugin" },
							content: "Desktop RuntimeHost plugin instruction",
							priority: 700,
							enabled: true,
						},
					},
				];
			},
			invokeContinuation: async (invocation) => {
				continuationInvocations.push(invocation);
				return continuationInvocations.length === 1
					? {
							value: { text: "desktop runtime continuation", idempotencyKey: "desktop-runtime-once" },
							effects: [],
						}
					: { value: null, effects: [] };
			},
		};
		const pool = new DesktopRuntimeBackendPool({
			compositionDefaults: {
				activation: { mode: "explicit", toolNames: ["plugin_artifact"] },
				modelRegistry: modelRegistry(),
				initialModel: MODEL,
				initialThinkingLevel: "off",
				createPluginRuntime: () => pluginRuntime,
				resolveSystemPromptOptions: () => ({ customPrompt: "Base prompt", scenario: "batch" }),
				streamFn: (_model, context) => {
					modelCalls.push({
						prompt: context.systemPrompt,
						tools: (context.tools ?? []).map(({ name }) => name),
					});
					const response = responses[responseIndex++];
					if (!response) throw new Error("Missing Desktop recorded response");
					return new RecordedAssistantStream(response);
				},
			},
		});
		const runtime = new RuntimeHost({
			sessionBackend: pool,
			getDefaultExecutionMode: () => "full-access",
		});
		registerDisposal(runtime, pool);

		const created = await runtime.createSession({
			cwd,
			sessionDir,
			agent: createCodingAgentRuntimeSessionSelection({ scenario: "batch" }),
			executionMode: "full-access",
		});
		await runtime.prompt(created.sessionId, { text: "create artifact" });

		expect(toolInvocations).toHaveLength(1);
		expect(toolInvocations[0]?.input).toEqual({ title: "Report" });
		expect(continuationInvocations).toHaveLength(2);
		expect(systemPromptInvocations).toHaveLength(1);
		expect(modelCalls).toHaveLength(3);
		expect(modelCalls[0]?.tools).toContain("plugin_artifact");
		expect(modelCalls[0]?.prompt).toContain("Desktop RuntimeHost plugin instruction");

		currentPluginConfiguration = undefined;
		for (const listener of pluginListeners) listener();
		await runtime.prompt(created.sessionId, { text: "continue without plugins" });

		expect(modelCalls[3]?.tools).not.toContain("plugin_artifact");
		expect(modelCalls[3]?.prompt).not.toContain("Desktop RuntimeHost plugin instruction");
		expect(systemPromptInvocations).toHaveLength(1);
	});

	it("applies live user-question handler removal without rebuilding the Desktop session", async () => {
		const cwd = await temporaryDirectory("desktop-runtime-question-workspace-");
		const sessionDir = await temporaryDirectory("desktop-runtime-question-sessions-");
		const toolSurfaces: string[][] = [];
		const responses = [
			assistantToolCall("ask_user_question", {
				description: "Choose the implementation",
				questions: [
					{
						question: "Which implementation should be used?",
						header: "Implementation",
						options: [
							{ label: "A", description: "Use implementation A" },
							{ label: "B", description: "Use implementation B" },
						],
					},
				],
			}),
			assistantText("answer received"),
			assistantText("question tool disabled"),
		];
		let responseIndex = 0;
		const questionBroker = getDesktopUserQuestionBroker();
		const questionHandler = vi.fn(async () => ({
			cancelled: false,
			answers: [{ question: "Which implementation should be used?", answers: ["A"] }],
		}));
		const unregisterQuestion = questionBroker.setInteractiveHandler(questionHandler);
		disposers.push(async () => unregisterQuestion());
		const pool = new DesktopRuntimeBackendPool({
			compositionDefaults: {
				activation: { mode: "explicit", toolNames: [] },
				modelRegistry: modelRegistry(),
				initialModel: MODEL,
				initialThinkingLevel: "off",
				createPromptRuntimeSources: createDesktopPromptRuntimeSources,
				sessionExtensionFunctions: createDesktopCodingAgentFunctionSource({ logger: TEST_FUNCTION_LOGGER }),
				streamFn: (_model, context) => {
					toolSurfaces.push((context.tools ?? []).map(({ name }) => name));
					const response = responses[responseIndex++];
					if (!response) throw new Error("Missing Desktop recorded response");
					return new RecordedAssistantStream(response);
				},
			},
		});
		const runtime = new RuntimeHost({
			sessionBackend: pool,
			getDefaultExecutionMode: () => "full-access",
		});
		registerDisposal(runtime, pool);

		const created = await runtime.createSession({
			cwd,
			sessionDir,
			agent: createCodingAgentRuntimeSessionSelection({
				scenario: "conversation",
				includeAgentSkills: false,
			}),
			executionMode: "full-access",
		});
		await runtime.prompt(created.sessionId, { text: "ask me" });

		expect(questionHandler).toHaveBeenCalledOnce();
		expect(toolSurfaces[0]).toContain("ask_user_question");
		expect(runtime.getState(created.sessionId).activeToolNames).toContain("ask_user_question");

		unregisterQuestion();
		await runtime.prompt(created.sessionId, { text: "continue" });

		expect(toolSurfaces[2]).not.toContain("ask_user_question");
		expect(runtime.getState(created.sessionId).activeToolNames).not.toContain("ask_user_question");
	});

	it("queues manual compaction through the production Desktop runtime and publishes its lifecycle", async () => {
		const cwd = await temporaryDirectory("desktop-runtime-compaction-workspace-");
		const sessionDir = await temporaryDirectory("desktop-runtime-compaction-sessions-");
		const generateCompaction: NonNullable<CodingAgentRuntimeCompositionOptions["generateCompaction"]> = vi.fn(
			async (preparation, _model, _apiKey, customInstructions) => ({
				summary: "manual summary",
				firstKeptEntryId: preparation.firstKeptEntryId,
				tokensBefore: preparation.tokensBefore,
				details: { customInstructions },
			}),
		);
		const pool = new DesktopRuntimeBackendPool({
			compositionDefaults: {
				modelRegistry: modelRegistry(),
				initialModel: MODEL,
				initialThinkingLevel: "off",
				resolveSystemPromptOptions: () => ({ customPrompt: "Compaction test", scenario: "batch" }),
				resolveCompactionSettings: () => ({
					enabled: false,
					reserveTokens: 20,
					minFreePercent: 20,
					keepRecentTokens: 1,
				}),
				generateCompaction,
				streamFn: () => new RecordedAssistantStream(assistantText("first answer")),
			},
		});
		const runtime = new RuntimeHost({
			sessionBackend: pool,
			getDefaultExecutionMode: () => "full-access",
		});
		registerDisposal(runtime, pool);

		const created = await runtime.createSession({ cwd, sessionDir, executionMode: "full-access" });
		await runtime.prompt(created.sessionId, { text: "old request ".repeat(80) });
		const events: string[] = [];
		const unsubscribe = runtime.subscribe(created.sessionId, (event) => {
			if (event.type === "compaction.start" || event.type === "compaction.end") {
				events.push(`${event.type}:${event.reason}`);
			}
		});

		expect(runtime.readSessionContextCompactionState(created.sessionId)).toEqual({
			isCompacting: false,
			autoCompactionEnabled: false,
		});
		const queued = runtime.queueSessionContextCompaction(created.sessionId, {
			customInstructions: "preserve decisions",
		});

		expect(queued).toMatchObject({ status: "queued", pendingCount: 1 });
		await vi.waitFor(() => expect(generateCompaction).toHaveBeenCalledOnce());
		await vi.waitFor(() => expect(events).toEqual(["compaction.start:manual", "compaction.end:manual"]));
		expect(runtime.getFullHistory(created.sessionId).map(({ type }) => type)).toContain("compaction");
		await vi.waitFor(() =>
			expect(runtime.readSessionContextCompactionState(created.sessionId).isCompacting).toBe(false),
		);
		unsubscribe();
	});

	function registerDisposal(runtime: RuntimeHost, pool: DesktopRuntimeBackendPool): void {
		disposers.push(async () => {
			await runtime.disposeAllSessions();
			await pool.dispose();
		});
	}

	async function temporaryDirectory(prefix: string): Promise<string> {
		const directory = await mkdtemp(join(tmpdir(), prefix));
		directories.push(directory);
		return directory;
	}
});

function pluginConfiguration(): NonNullable<ReturnType<CodingAgentPluginRuntimeSource["readAgentPlugins"]>> {
	return {
		systemPromptProviderContributions: [
			{
				pluginId: "plugin-a",
				id: "desktop-runtime-host-prompt",
				handlerId: "desktop-runtime-host-prompt-handler",
				context: { conversation: "messages", systemPrompt: "rendered" },
			},
		],
		toolContributions: [
			{
				pluginId: "plugin-a",
				id: "artifact",
				name: "plugin_artifact",
				label: "Artifact",
				description: "Create an artifact",
				parameters: {
					type: "object",
					properties: { title: { type: "string" } },
					required: ["title"],
				},
				handlerId: "artifact-handler",
				context: { conversation: "messages" },
			},
		],
		continuationContributions: [
			{
				pluginId: "plugin-a",
				id: "continue",
				handlerId: "continue-handler",
				context: { conversation: "messages" },
			},
		],
	};
}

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
			this.push({ type: "done", reason: successfulStopReason(message), message });
		});
	}
}

function modelRegistry(): CodingAgentRuntimeModelSource {
	return {
		refresh() {},
		getAvailable: () => [MODEL],
		find: (provider, modelId) => (provider === MODEL.provider && modelId === MODEL.id ? MODEL : undefined),
		getApiKey: async () => "test-key",
		setServerToken() {},
		loadRemoteModels: async () => undefined,
	};
}

function assistantToolCall(name: string, args: Readonly<Record<string, unknown>>): AssistantMessage {
	return assistantMessage([{ type: "toolCall", id: `${name}-call`, name, arguments: args }], "toolUse");
}

function assistantText(text: string): AssistantMessage {
	return assistantMessage([{ type: "text", text }], "stop");
}

function assistantMessage(
	content: AssistantMessage["content"],
	stopReason: AssistantMessage["stopReason"],
): AssistantMessage {
	return {
		role: "assistant",
		content,
		api: MODEL.api,
		provider: MODEL.provider,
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
		timestamp: 2,
	};
}

function successfulStopReason(message: AssistantMessage): "length" | "stop" | "toolUse" {
	if (message.stopReason === "length" || message.stopReason === "stop" || message.stopReason === "toolUse") {
		return message.stopReason;
	}
	throw new Error(`Recorded assistant message did not complete successfully: ${message.stopReason}`);
}

const MODEL: Model<Api> = {
	id: "desktop-recorded-model",
	name: "Desktop Recorded Model",
	api: "openai-responses",
	provider: "test",
	baseUrl: "https://example.test",
	reasoning: true,
	input: ["text"],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	contextWindow: 8_000,
	maxTokens: 1_000,
};
