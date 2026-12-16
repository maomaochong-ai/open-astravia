import { type Api, createPromptCacheDiagnostics, type Message, type Model } from "@astravia/ai";
import type {
	ModelCallFrameCompositionContext,
	RuntimeSnapshotAcquireContext,
	RuntimeToolDefinition,
} from "@astravia/runtime-core/kernel";
import { describe, expect, it } from "vitest";
import {
	type AgentPluginRuntimeConfig,
	type AgentPluginRuntimeEffect,
	buildSystemPromptDraft,
	compileSystemPromptDraft,
	renderSystemPromptDraft,
} from "../../src/model-context/index.js";
import {
	type CodingAgentPluginProviderFailure,
	CodingAgentPluginRunOrchestrator,
} from "../../src/plugins/runtime/run-orchestrator.js";

describe("CodingAgentPluginRunOrchestrator", () => {
	it("uses the plugin provider revision admitted for the Turn", async () => {
		let config: AgentPluginRuntimeConfig = {
			systemPromptProviderContributions: [{ pluginId: "plugin", id: "before", handlerId: "before" }],
		};
		const invoked: string[] = [];
		const orchestrator = new CodingAgentPluginRunOrchestrator({
			session: { id: "session-1", cwd: "C:\\workspace", scenario: "cli" },
			readAgentPlugins: () => config,
			invokeSystemPrompt: async (invocation) => {
				invoked.push(invocation.handlerId);
				return [];
			},
		});
		orchestrator.bindForTurn(acquireContext("turn-1"));
		config = {
			systemPromptProviderContributions: [{ pluginId: "plugin", id: "after", handlerId: "after" }],
		};

		await orchestrator.compose(compositionInput("turn-1"));
		orchestrator.bindForTurn(acquireContext("turn-2"));
		await orchestrator.compose(compositionInput("turn-2"));

		expect(invoked).toEqual(["before", "after"]);
	});

	it("orders providers, applies prompt/tool effects once per turn and queues requested continuations", async () => {
		const providerCalls: string[] = [];
		const failures: CodingAgentPluginProviderFailure[] = [];
		const config: AgentPluginRuntimeConfig = {
			systemPromptProviderContributions: [
				{
					pluginId: "plugin-z",
					id: "provider-z",
					handlerId: "handler-z",
					context: { systemPrompt: "full" },
				},
				{
					pluginId: "plugin-a",
					id: "provider-a",
					handlerId: "handler-a",
					context: { conversation: "messages", systemPrompt: "blocks" },
				},
			],
		};
		const orchestrator = new CodingAgentPluginRunOrchestrator({
			session: { id: "session-1", cwd: "C:\\workspace", scenario: "cli" },
			readAgentPlugins: () => config,
			now: () => 42,
			maxContinuationsPerTurn: 1,
			onProviderFailure: (failure) => failures.push(failure),
			invokeSystemPrompt: async (invocation) => {
				providerCalls.push(`${invocation.pluginId}/${invocation.providerId}`);
				if (invocation.pluginId === "plugin-a") {
					expect(invocation.conversation.messages.map(({ text }) => text)).toEqual(["inspect"]);
					expect(invocation.systemPrompt?.base.blocks).toBeDefined();
					return [
						{ type: "setToolEnabled", toolName: "write", enabled: true },
						{
							type: "addBlock",
							block: pluginBlock("plugin.dynamic-a", "Dynamic A", 700),
						},
						{
							type: "requestContinuation",
							result: { text: " continue from plugin ", idempotencyKey: "continue-1" },
						},
					];
				}
				expect(invocation.runtime.activeToolNames).toEqual(["read", "write"]);
				expect(invocation.systemPrompt?.current.rendered).toContain("Dynamic A");
				return [
					{
						type: "addBlock",
						block: pluginBlock("plugin.dynamic-z", "Dynamic Z", 710),
					},
				];
			},
		});
		const input = compositionInput("turn-1");

		const first = await orchestrator.compose(input);
		const second = await orchestrator.compose({
			...input,
			context: {
				...input.context,
				messages: [...input.context.messages, assistantMessage("intermediate"), toolResultMessage("write")],
			},
		});

		expect(providerCalls).toEqual(["plugin-a/provider-a", "plugin-z/provider-z"]);
		expect([...first.tools.keys()]).toEqual(["read", "write"]);
		expect(renderSystemPromptDraft(first.draft)).toContain("Dynamic A");
		expect(renderSystemPromptDraft(second.draft)).toContain("Dynamic Z");
		expect(failures).toEqual([]);
		expect(
			await orchestrator.collect(continuationContext("turn-1", [userMessage("inspect"), assistantMessage("done")])),
		).toEqual([
			{
				role: "user",
				content: [{ type: "text", text: "continue from plugin" }],
				timestamp: 42,
			},
		]);
		expect(
			await orchestrator.collect(
				continuationContext("turn-1", [
					userMessage("inspect"),
					assistantMessage("done"),
					userMessage("continue from plugin"),
					assistantMessage("continued"),
				]),
			),
		).toEqual([]);
	});

	describe("providers that refresh on user input", () => {
		it("replaces the old guidance after new user input, and only then", async () => {
			const harness = refreshHarness({ refresh: "user-input" });
			harness.respond(() => [guidance("Report on Tuesday")]);
			expect(await harness.prompt(0)).toContain("Report on Tuesday");

			harness.respond(() => [guidance("Report on Thursday")]);
			expect(await harness.prompt(0)).toContain("Report on Tuesday");

			const refreshed = await harness.prompt(1);
			expect(refreshed).toContain("Report on Thursday");
			expect(refreshed).not.toContain("Report on Tuesday");
		});

		it("leaves providers that did not opt in alone for the whole turn", async () => {
			const harness = refreshHarness({});
			harness.respond(() => [guidance("Report on Tuesday")]);
			const first = await harness.prompt(0);
			harness.respond(() => [guidance("Report on Thursday")]);

			expect(await harness.prompt(1)).toBe(first);
		});

		it("drops the old guidance when the refresh fails", async () => {
			const harness = refreshHarness({ refresh: "user-input" });
			harness.respond(() => [guidance("Report on Tuesday")]);
			await harness.prompt(0);
			harness.respond(() => {
				throw new Error("calendar offline");
			});

			expect(await harness.prompt(1)).not.toContain("Report on Tuesday");
			expect(harness.failures).toMatchObject([{ kind: "system-prompt", providerId: "guidance" }]);
		});

		it("keeps tools that a tool handler enabled earlier in the turn", async () => {
			const harness = refreshHarness({ refresh: "user-input" });
			harness.respond(() => [{ type: "setToolEnabled", toolName: "write", enabled: false }]);
			await harness.prompt(0);
			harness.orchestrator.commitToolEffects("turn-1", "plugin", [
				{ type: "setToolEnabled", toolName: "write", enabled: true },
			]);
			await harness.prompt(1);

			expect(harness.orchestrator.readActiveToolNames()).toEqual(["read", "write"]);
		});

		it("keeps the prompt cache when the refreshed guidance is the same, and the stable prefix when it is not", async () => {
			const harness = refreshHarness({ refresh: "user-input" });
			harness.respond(() => [guidance("Report on Tuesday")]);
			const before = compileSystemPromptDraft((await harness.compose(0)).draft);
			const same = compileSystemPromptDraft((await harness.compose(1)).draft);
			harness.respond(() => [guidance("Report on Thursday")]);
			const changed = compileSystemPromptDraft((await harness.compose(2)).draft);

			expect(same.content).toBe(before.content);
			expect(cacheStatus(before, same)).toBe("extended");
			expect(changed.stableLength).toBe(before.stableLength);
			expect(changed.stableLength).toBeGreaterThan(0);
			expect(changed.content.slice(0, changed.stableLength)).toBe(before.content.slice(0, before.stableLength));
		});
	});

	it("isolates invalid provider output and applies continuation effects on the next turn", async () => {
		const failures: CodingAgentPluginProviderFailure[] = [];
		const continuationCalls: string[] = [];
		const config: AgentPluginRuntimeConfig = {
			continuationContributions: [
				{ pluginId: "plugin-a", id: "bad", handlerId: "bad-handler" },
				{ pluginId: "plugin-b", id: "good", handlerId: "good-handler" },
			],
		};
		const orchestrator = new CodingAgentPluginRunOrchestrator({
			session: { id: "session-1", cwd: "C:\\workspace", scenario: "cli" },
			readAgentPlugins: () => config,
			now: () => 77,
			onProviderFailure: (failure) => failures.push(failure),
			invokeContinuation: async (invocation) => {
				continuationCalls.push(`${invocation.pluginId}/${invocation.providerId}`);
				if (invocation.providerId === "bad") {
					return {
						value: { text: 1 },
						effects: [],
					} as unknown as {
						value: null;
						effects: AgentPluginRuntimeEffect[];
					};
				}
				return {
					value: { text: "valid continuation", idempotencyKey: "same" },
					effects: [
						{
							type: "addBlock",
							block: pluginBlock("plugin.next-turn", "Next turn effect", 720),
						},
					],
				};
			},
		});
		await orchestrator.compose(compositionInput("turn-1"));

		const continuation = await orchestrator.collect(
			continuationContext("turn-1", [userMessage("inspect"), assistantMessage("done")]),
		);
		const duplicate = await orchestrator.collect(
			continuationContext("turn-1", [
				userMessage("inspect"),
				assistantMessage("done"),
				...continuation,
				assistantMessage("continued"),
			]),
		);
		const nextTurn = await orchestrator.compose(compositionInput("turn-2"));

		expect(continuation.map(({ content }) => content)).toEqual([[{ type: "text", text: "valid continuation" }]]);
		expect(duplicate).toEqual([]);
		expect(continuationCalls).toEqual(["plugin-a/bad", "plugin-b/good", "plugin-a/bad", "plugin-b/good"]);
		expect(failures).toHaveLength(2);
		expect(failures.every(({ kind, providerId }) => kind === "continuation" && providerId === "bad")).toBe(true);
		expect(renderSystemPromptDraft(nextTurn.draft)).toContain("Next turn effect");
	});
});

function guidance(content: string): AgentPluginRuntimeEffect {
	return { type: "addBlock", block: pluginBlock("plugin.guidance", content, 700) };
}

function refreshHarness(options: { readonly refresh?: "user-input" }) {
	let respond: () => AgentPluginRuntimeEffect[] = () => [];
	const failures: CodingAgentPluginProviderFailure[] = [];
	const orchestrator = new CodingAgentPluginRunOrchestrator({
		session: { id: "session-1", cwd: "C:\\workspace", scenario: "cli" },
		readAgentPlugins: () => ({
			systemPromptProviderContributions: [{ pluginId: "plugin", id: "guidance", handlerId: "guidance", ...options }],
		}),
		onProviderFailure: (failure) => failures.push(failure),
		invokeSystemPrompt: async () => respond(),
	});
	const compose = (userInputRevision: number) => {
		const input = compositionInput("turn-1");
		return orchestrator.compose({ ...input, context: { ...input.context, userInputRevision } });
	};
	return {
		orchestrator,
		failures,
		compose,
		prompt: async (userInputRevision: number) => renderSystemPromptDraft((await compose(userInputRevision)).draft),
		respond: (next: () => AgentPluginRuntimeEffect[]) => {
			respond = next;
		},
	};
}

/** 同一段历史后面追加一条消息时，第二次请求能否接着用第一次的前缀缓存。 */
function cacheStatus(
	before: ReturnType<typeof compileSystemPromptDraft>,
	after: ReturnType<typeof compileSystemPromptDraft>,
) {
	const history = [userMessage("inspect")];
	const answer = assistantMessage("working");
	const promptCache = createPromptCacheDiagnostics({ systemPrompt: before.content, messages: history });
	const response = { ...answer, usage: { ...answer.usage, promptCache } };
	return createPromptCacheDiagnostics({
		systemPrompt: after.content,
		messages: [...history, response, userMessage("and then")],
	}).prefixStatus;
}

function acquireContext(operationId: string): RuntimeSnapshotAcquireContext {
	return {
		sessionId: "session-1",
		operationId,
		reason: "turn",
		signal: new AbortController().signal,
	};
}

function compositionInput(turnId: string): {
	readonly context: ModelCallFrameCompositionContext;
	readonly availableTools: ReadonlyMap<string, RuntimeToolDefinition>;
	readonly createDraft: (activeToolNames: readonly string[]) => ReturnType<typeof buildSystemPromptDraft>;
} {
	const read = tool("read");
	const write = tool("write");
	return {
		context: {
			sessionId: "session-1",
			turnId,
			signal: new AbortController().signal,
			messages: [userMessage("inspect")],
			modelBinding: { model: MODEL },
			frame: {
				instructions: [],
				tools: new Map([["read", read]]),
			},
		},
		availableTools: new Map([
			["read", read],
			["write", write],
		]),
		createDraft: (activeToolNames) =>
			buildSystemPromptDraft({
				customPrompt: "Base prompt",
				cwd: "C:\\workspace",
				selectedTools: [...activeToolNames],
				scenario: "cli",
			}),
	};
}

function continuationContext(turnId: string, messages: readonly Message[]) {
	return {
		sessionId: "session-1",
		turnId,
		signal: new AbortController().signal,
		messages,
		modelBinding: { model: MODEL },
	};
}

function pluginBlock(id: string, content: string, priority: number) {
	return {
		id,
		type: "plugin" as const,
		source: { kind: "plugin" as const },
		content,
		priority,
		enabled: true,
	};
}

function tool(name: string): RuntimeToolDefinition {
	return {
		name,
		label: name,
		description: `${name} tool`,
		inputSchema: { type: "object" },
		async execute() {
			return { content: [] };
		},
	};
}

function userMessage(text: string): Message {
	return { role: "user", content: text, timestamp: 1 };
}

function assistantMessage(text: string): Extract<Message, { role: "assistant" }> {
	return {
		role: "assistant",
		content: [{ type: "text", text }],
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
		stopReason: "stop",
		timestamp: 2,
	};
}

function toolResultMessage(toolName: string): Extract<Message, { role: "toolResult" }> {
	return {
		role: "toolResult",
		toolCallId: "call-1",
		toolName,
		content: [{ type: "text", text: "result" }],
		isError: false,
		timestamp: 2,
	};
}

const MODEL: Model<Api> = {
	id: "model",
	name: "Model",
	api: "openai-responses",
	provider: "test",
	baseUrl: "https://example.test",
	reasoning: true,
	input: ["text"],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	contextWindow: 8_000,
	maxTokens: 1_000,
};
