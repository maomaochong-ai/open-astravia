import {
	AIError,
	type AssistantMessage,
	getAIErrorDetails,
	LanguageModelStream,
	type Message,
	type ModelStreamResponse,
	type ToolCall,
} from "@astravia/ai";
import { Type } from "@sinclair/typebox";
import { describe, expect, it } from "vitest";
import { runAgentTurn } from "../src/engine/run-agent-turn.js";
import type {
	AgentExecutionEvent,
	AgentTurnRequest,
	ResolvedModelCall,
	RuntimeToolDefinition,
} from "../src/engine/types.js";

const DEFAULT_LIMITS = {
	maxModelCalls: 10,
	maxToolCalls: 10,
	maxRecoveryAttempts: 2,
	checkpointTimeoutMs: 50,
} as const;

describe("runAgentTurn", () => {
	it("completes a text-only run with a finite event and result lifecycle", async () => {
		const run = runAgentTurn(request([successResponse(assistant([{ type: "text", text: "done" }]))]));
		const events = await collect(run.events);
		const result = await within(run.result);

		expect(result).toMatchObject({ status: "completed", modelCalls: 1, toolCalls: 0, recoveryAttempts: 0 });
		expect(events.map((event) => event.type)).toEqual([
			"run_start",
			"model_call_start",
			"model_event",
			"model_event",
			"model_call_finish",
			"assistant_message",
			"run_finish",
		]);
	});

	it("validates, authorizes, and executes a typed tool before the next model call", async () => {
		const schema = Type.Object({ value: Type.String() });
		const executions: string[] = [];
		const authorizations: string[] = [];
		const tool: RuntimeToolDefinition<typeof schema> = {
			name: "echo",
			description: "Echo a value",
			inputSchema: schema,
			async execute(input) {
				executions.push(input.value);
				return { content: [{ type: "text", text: input.value }], details: { value: input.value } };
			},
		};
		const modelContexts: readonly Message[][] = [];
		const contexts: Message[][] = modelContexts as Message[][];
		const run = runAgentTurn({
			...request([
				successResponse(assistant([toolCall("call-1", "echo", { value: "hello" })], "toolUse")),
				successResponse(assistant([{ type: "text", text: "finished" }])),
			]),
			resolveTools: async () => [tool],
			toolPolicy: {
				async authorize({ call }) {
					authorizations.push(call.id);
				},
			},
			resolveModelCall: scriptedResolver(
				[
					successResponse(assistant([toolCall("call-1", "echo", { value: "hello" })], "toolUse")),
					successResponse(assistant([{ type: "text", text: "finished" }])),
				],
				(context) => contexts.push([...context.messages]),
			),
		});

		const result = await run.result;

		expect(result).toMatchObject({ status: "completed", modelCalls: 2, toolCalls: 1 });
		expect(executions).toEqual(["hello"]);
		expect(authorizations).toEqual(["call-1"]);
		expect(contexts[1]?.at(-1)).toMatchObject({ role: "toolResult", toolCallId: "call-1", isError: false });
	});

	it.each([
		["unknown tool", undefined, toolCall("unknown-1", "missing", {}), "AGENT_TOOL_NOT_FOUND"],
		[
			"invalid input",
			typedTool(() => undefined),
			toolCall("invalid-1", "typed", { value: 1 }),
			"AGENT_TOOL_INPUT_INVALID",
		],
	] as const)("returns a model-visible error for %s without executing", async (_name, tool, call, code) => {
		let executions = 0;
		const resolvedTool = tool
			? typedTool(() => {
					executions += 1;
				})
			: undefined;
		const contexts: Message[][] = [];
		const run = runAgentTurn({
			...request([]),
			resolveTools: async () => (resolvedTool ? [resolvedTool] : []),
			resolveModelCall: scriptedResolver(
				[
					successResponse(assistant([call], "toolUse")),
					successResponse(assistant([{ type: "text", text: "done" }])),
				],
				(context) => contexts.push([...context.messages]),
			),
		});

		const result = await run.result;

		expect(result.status).toBe("completed");
		expect(executions).toBe(0);
		expect(contexts[1]?.at(-1)).toMatchObject({ role: "toolResult", isError: true, details: { code } });
	});

	it("converts tool execution failures into tool results", async () => {
		const failingTool = typedTool(() => {
			throw new Error("tool failed");
		});
		const contexts: Message[][] = [];
		const run = runAgentTurn({
			...request([]),
			resolveTools: async () => [failingTool],
			resolveModelCall: scriptedResolver(
				[
					successResponse(assistant([toolCall("failure-1", "typed", { value: "x" })], "toolUse")),
					successResponse(assistant([{ type: "text", text: "recovered" }])),
				],
				(context) => contexts.push([...context.messages]),
			),
		});

		await expect(run.result).resolves.toMatchObject({ status: "completed", toolCalls: 1 });
		expect(contexts[1]?.at(-1)).toMatchObject({
			role: "toolResult",
			isError: true,
			content: [{ type: "text", text: "tool failed" }],
		});
	});

	it("preserves protocol-level tool errors returned without throwing", async () => {
		const schema = Type.Object({ value: Type.String() });
		const tool: RuntimeToolDefinition<typeof schema> = {
			name: "typed",
			description: "Typed tool",
			inputSchema: schema,
			async execute() {
				return {
					content: [{ type: "text", text: "remote tool rejected the request" }],
					details: { code: "REMOTE_TOOL_ERROR" },
					isError: true,
				};
			},
		};
		const contexts: Message[][] = [];
		const run = runAgentTurn({
			...request([]),
			resolveTools: async () => [tool],
			resolveModelCall: scriptedResolver(
				[
					successResponse(assistant([toolCall("remote-error-1", "typed", { value: "x" })], "toolUse")),
					successResponse(assistant([{ type: "text", text: "handled" }])),
				],
				(context) => contexts.push([...context.messages]),
			),
		});

		await expect(run.result).resolves.toMatchObject({ status: "completed", toolCalls: 1 });
		expect(contexts[1]?.at(-1)).toMatchObject({
			role: "toolResult",
			isError: true,
			content: [{ type: "text", text: "remote tool rejected the request" }],
			details: { code: "REMOTE_TOOL_ERROR" },
		});
	});

	it("lets a host validate and decode a non-TypeBox schema dialect", async () => {
		const schema = Type.Object({ value: Type.Number() });
		const executions: number[] = [];
		const tool: RuntimeToolDefinition<typeof schema> = {
			name: "decode",
			description: "Decode input",
			inputSchema: schema,
			validateInput(input) {
				if (typeof input.value !== "string") throw new Error("value must be a numeric string");
				return { value: Number(input.value) };
			},
			async execute(input) {
				executions.push(input.value);
				return { content: [{ type: "text", text: String(input.value) }], details: {} };
			},
		};
		const run = runAgentTurn({
			...request([
				successResponse(assistant([toolCall("decode-1", "decode", { value: "7" })], "toolUse")),
				successResponse(assistant([])),
			]),
			resolveTools: async () => [tool],
		});

		await expect(run.result).resolves.toMatchObject({ status: "completed" });
		expect(executions).toEqual([7]);
	});

	it("retries a failed model call only through the checkpoint callback", async () => {
		const checkpointReasons: string[] = [];
		const run = runAgentTurn({
			...request([failedResponse(new AIError("AI_TRANSPORT_FAILED", "network")), successResponse(assistant([]))]),
			checkpoint: async ({ reason }) => {
				checkpointReasons.push(reason);
				return reason === "assistant_error" ? { retry: true } : undefined;
			},
		});

		await expect(run.result).resolves.toMatchObject({
			status: "completed",
			modelCalls: 2,
			recoveryAttempts: 1,
		});
		expect(checkpointReasons).toEqual(["model_call", "assistant_error", "model_call", "assistant_result"]);
	});

	it("hands the failed assistant message to the assistant_error checkpoint for overflow recovery", async () => {
		const overflowMessage = "This model's maximum context length is 200000 tokens.";
		const failure = new AIError("AI_CONTEXT_OVERFLOW", overflowMessage);
		const overflow = new LanguageModelStream();
		overflow.push({
			type: "error",
			reason: "error",
			error: { ...assistant([]), stopReason: "error", errorMessage: overflowMessage },
			failure: getAIErrorDetails(failure),
		});
		overflow.fail(failure);
		const errorCheckpointMessages: (AssistantMessage | undefined)[] = [];
		const run = runAgentTurn({
			...request([
				successResponse(assistant([toolCall("first", "noop", {})], "toolUse")),
				{ events: overflow, result: overflow.result() },
			]),
			resolveTools: async () => [noopTool()],
			checkpoint: async ({ reason, assistantMessage }) => {
				if (reason === "assistant_error") errorCheckpointMessages.push(assistantMessage);
				return undefined;
			},
		});

		await expect(run.result).resolves.toMatchObject({ status: "failed" });
		expect(errorCheckpointMessages).toHaveLength(1);
		expect(errorCheckpointMessages[0]).toMatchObject({ stopReason: "error" });
		expect(errorCheckpointMessages[0]?.errorMessage).toContain(overflowMessage);
	});

	it("restarts the recovery attempt count once a model call makes progress", async () => {
		const errorAttempts: number[] = [];
		const run = runAgentTurn({
			...request([
				failedResponse(new Error("overflow-1")),
				successResponse(assistant([toolCall("progress", "noop", {})], "toolUse")),
				failedResponse(new Error("overflow-2")),
				failedResponse(new Error("overflow-3")),
				successResponse(assistant([])),
			]),
			limits: { ...DEFAULT_LIMITS, maxRecoveryAttempts: 5 },
			resolveTools: async () => [noopTool()],
			checkpoint: async ({ reason, recoveryAttempt }) => {
				if (reason !== "assistant_error") return undefined;
				errorAttempts.push(recoveryAttempt);
				return { retry: true };
			},
		});

		await expect(run.result).resolves.toMatchObject({ status: "completed", recoveryAttempts: 3 });
		expect(errorAttempts).toEqual([0, 0, 1]);
	});

	it("ends with recovery_exhausted after the configured retry budget", async () => {
		const run = runAgentTurn({
			...request([
				failedResponse(new Error("first")),
				failedResponse(new Error("second")),
				failedResponse(new Error("unreachable")),
			]),
			limits: { ...DEFAULT_LIMITS, maxRecoveryAttempts: 1 },
			checkpoint: async ({ reason }) => (reason === "assistant_error" ? { retry: true } : undefined),
		});

		await expect(run.result).resolves.toMatchObject({
			status: "recovery_exhausted",
			modelCalls: 2,
			recoveryAttempts: 1,
			failure: { message: "second" },
		});
	});

	it("ends a checkpoint callback that never settles", async () => {
		const run = runAgentTurn({
			...request([successResponse(assistant([]))]),
			limits: { ...DEFAULT_LIMITS, checkpointTimeoutMs: 5 },
			checkpoint: () => new Promise(() => undefined),
		});

		await expect(within(run.result)).resolves.toMatchObject({
			status: "failed",
			failure: { message: "Agent checkpoint exceeded 5ms" },
		});
		await expect(within(collect(run.events))).resolves.toBeDefined();
	});

	it("stops an infinite tool loop at the model-call budget", async () => {
		let callIndex = 0;
		let executions = 0;
		const run = runAgentTurn({
			...request([]),
			limits: { ...DEFAULT_LIMITS, maxModelCalls: 2 },
			resolveTools: async () => [
				typedTool(() => {
					executions += 1;
				}),
			],
			resolveModelCall: async () => {
				callIndex += 1;
				return resolveResponse(
					successResponse(assistant([toolCall(`loop-${callIndex}`, "typed", { value: "x" })], "toolUse")),
					callIndex,
				);
			},
		});

		await expect(run.result).resolves.toMatchObject({ status: "max_model_calls", modelCalls: 2, toolCalls: 2 });
		expect(executions).toBe(2);
	});

	it("rejects a tool batch before executing beyond the tool-call budget", async () => {
		let executions = 0;
		const run = runAgentTurn({
			...request([
				successResponse(
					assistant(
						[toolCall("one", "typed", { value: "1" }), toolCall("two", "typed", { value: "2" })],
						"toolUse",
					),
				),
			]),
			limits: { ...DEFAULT_LIMITS, maxToolCalls: 1 },
			resolveTools: async () => [
				typedTool(() => {
					executions += 1;
				}),
			],
		});

		await expect(run.result).resolves.toMatchObject({ status: "max_tool_calls", modelCalls: 1, toolCalls: 0 });
		expect(executions).toBe(0);
	});

	it("aborts while a tool is running and settles both outputs", async () => {
		const controller = new AbortController();
		const blockingTool = typedTool(async () => await new Promise<void>(() => undefined));
		const run = runAgentTurn({
			...request([successResponse(assistant([toolCall("blocked", "typed", { value: "x" })], "toolUse"))]),
			signal: controller.signal,
			resolveTools: async () => [blockingTool],
			observer: (event) => {
				if (event.type === "tool_execution_start") controller.abort("cancelled by test");
			},
		});

		await expect(within(run.result)).resolves.toMatchObject({ status: "aborted" });
		await expect(within(collect(run.events))).resolves.toBeDefined();
	});

	it("preserves the request signal identity when no deadline is configured", async () => {
		const controller = new AbortController();
		let observedSignal: AbortSignal | undefined;
		const run = runAgentTurn({
			...request([]),
			signal: controller.signal,
			resolveModelCall: scriptedResolver([successResponse(assistant([]))], ({ signal }) => {
				observedSignal = signal;
			}),
		});

		await expect(run.result).resolves.toMatchObject({ status: "completed" });
		expect(observedSignal).toBe(controller.signal);
	});

	it("uses a linked signal for deadlines and propagates parent cancellation", async () => {
		const controller = new AbortController();
		let observedSignal: AbortSignal | undefined;
		let markStarted: (() => void) | undefined;
		const started = new Promise<void>((resolve) => {
			markStarted = resolve;
		});
		const run = runAgentTurn({
			...request([]),
			signal: controller.signal,
			limits: { ...DEFAULT_LIMITS, deadlineMs: 10_000 },
			resolveModelCall: async ({ signal }) => {
				observedSignal = signal;
				markStarted?.();
				return await new Promise<ResolvedModelCall>((_resolve, reject) => {
					signal.addEventListener("abort", () => reject(new Error("resolver aborted")), { once: true });
				});
			},
		});
		await started;

		expect(observedSignal).not.toBe(controller.signal);
		controller.abort("cancelled by test");

		await expect(run.result).resolves.toMatchObject({ status: "aborted" });
		expect(observedSignal?.aborted).toBe(true);
	});

	it("uses one immutable tool snapshot per model call", async () => {
		const first = typedTool(() => undefined, "first");
		const second = typedTool(() => undefined, "second");
		const observedTools: string[][] = [];
		let resolution = 0;
		const run = runAgentTurn({
			...request([]),
			resolveTools: async () => (resolution++ === 0 ? [first] : [second]),
			resolveModelCall: async (context) => {
				observedTools.push(context.tools.map((tool) => tool.name));
				return resolveResponse(
					context.modelCallIndex === 0
						? successResponse(assistant([toolCall("first-call", "first", { value: "x" })], "toolUse"))
						: successResponse(assistant([{ type: "text", text: "done" }])),
					context.modelCallIndex,
				);
			},
		});

		await expect(run.result).resolves.toMatchObject({ status: "completed" });
		expect(observedTools).toEqual([["first"], ["second"]]);
	});

	it("delivers steering before the next model call and skips remaining tool calls", async () => {
		const executions: string[] = [];
		const steering = { role: "user", content: "change direction", timestamp: 2 } as const;
		const steeringBatches: Message[][] = [[], [], [steering], []];
		const contexts: Message[][] = [];
		const run = runAgentTurn({
			...request([]),
			resolveTools: async () => [
				typedTool((value) => {
					executions.push(value);
				}),
			],
			resolveModelCall: scriptedResolver(
				[
					successResponse(
						assistant(
							[toolCall("first", "typed", { value: "one" }), toolCall("second", "typed", { value: "two" })],
							"toolUse",
						),
					),
					successResponse(assistant([{ type: "text", text: "redirected" }])),
				],
				(context) => contexts.push([...context.messages]),
			),
			takeSteeringMessages: async () => steeringBatches.shift() ?? [],
		});
		const events = await collect(run.events);
		const result = await run.result;

		expect(result).toMatchObject({ status: "completed", modelCalls: 2, toolCalls: 2 });
		expect(executions).toEqual(["one"]);
		expect(contexts[1]?.slice(-3)).toMatchObject([
			{ role: "toolResult", toolCallId: "first", isError: false },
			{
				role: "toolResult",
				toolCallId: "second",
				isError: true,
				content: [{ type: "text", text: "Skipped due to queued user message." }],
			},
			steering,
		]);
		expect(events).toContainEqual({ type: "input_message", kind: "steering", message: steering });
	});

	it("runs no tool when steering arrived while the model was still answering", async () => {
		const executions: string[] = [];
		const steering = { role: "user", content: "do not run that", timestamp: 2 } as const;
		const pending: Message[] = [];
		const contexts: Message[][] = [];
		const resolve = scriptedResolver(
			[
				successResponse(
					assistant(
						[toolCall("first", "typed", { value: "one" }), toolCall("second", "typed", { value: "two" })],
						"toolUse",
					),
				),
				successResponse(assistant([{ type: "text", text: "cancelled" }])),
			],
			(context) => contexts.push([...context.messages]),
		);
		const run = runAgentTurn({
			...request([]),
			resolveTools: async () => [typedTool((value) => void executions.push(value))],
			resolveModelCall: async (context) => {
				const resolved = await resolve(context);
				if (contexts.length === 1) pending.push(steering);
				return resolved;
			},
			takeSteeringMessages: async () => pending.splice(0),
		});
		await collect(run.events);

		await expect(run.result).resolves.toMatchObject({ status: "completed", modelCalls: 2 });
		expect(executions).toEqual([]);
		const [before, after] = contexts;
		// 只在末尾追加：前一次请求的消息原样保留，Provider 的前缀缓存继续命中。
		expect(after?.slice(0, before?.length)).toEqual(before);
		expect(after?.slice(-3)).toMatchObject([
			{ role: "toolResult", toolCallId: "first", isError: true },
			{ role: "toolResult", toolCallId: "second", isError: true },
			steering,
		]);
	});

	it.each(["authorization", "inside the tool"])("cancels a tool when steering arrives during %s", async (stage) => {
		const executions: string[] = [];
		const steering = { role: "user", content: "stop", timestamp: 2 } as const;
		const pending: Message[] = [];
		const contexts: Message[][] = [];
		const tool = typedTool((value) => void executions.push(value));
		const run = runAgentTurn({
			...request([]),
			resolveTools: async () => [
				{
					...tool,
					async execute(input: { value: string }, context) {
						// 模拟工具内部的异步审批：批准之后、真正动手之前再核对一次。
						if (stage === "inside the tool") pending.push(steering);
						context.throwIfSuperseded();
						return tool.execute(input, context);
					},
				},
			],
			resolveModelCall: scriptedResolver(
				[
					successResponse(assistant([toolCall("first", "typed", { value: "one" })], "toolUse")),
					successResponse(assistant([{ type: "text", text: "cancelled" }])),
				],
				(context) => contexts.push([...context.messages]),
			),
			toolPolicy: {
				authorize: async () => {
					if (stage === "authorization") pending.push(steering);
				},
			},
			hasPendingSteering: () => pending.length > 0,
			takeSteeringMessages: async () => pending.splice(0),
		});
		await collect(run.events);

		await expect(run.result).resolves.toMatchObject({ status: "completed" });
		expect(executions).toEqual([]);
		expect(contexts[1]?.slice(-2)).toMatchObject([
			{
				role: "toolResult",
				isError: true,
				content: [{ type: "text", text: "Skipped due to queued user message." }],
			},
			steering,
		]);
	});

	it("takes continuation input only after a natural stop", async () => {
		const continuation = { role: "user", content: "continue", timestamp: 2 } as const;
		const continuationBatches: Message[][] = [[continuation], []];
		const contexts: Message[][] = [];
		const run = runAgentTurn({
			...request([]),
			resolveModelCall: scriptedResolver(
				[
					successResponse(assistant([{ type: "text", text: "first" }])),
					successResponse(assistant([{ type: "text", text: "second" }])),
				],
				(context) => contexts.push([...context.messages]),
			),
			takeContinuationMessages: async () => continuationBatches.shift() ?? [],
		});
		const events = await collect(run.events);

		await expect(run.result).resolves.toMatchObject({ status: "completed", modelCalls: 2 });
		expect(contexts[1]?.slice(-2)).toEqual([assistant([{ type: "text", text: "first" }]), continuation]);
		expect(events).toContainEqual({ type: "input_message", kind: "continuation", message: continuation });
	});

	it("delivers async context after the whole tool batch without skipping remaining tools", async () => {
		const executions: string[] = [];
		const notification = { role: "user", content: "background task finished", timestamp: 2 } as const;
		const contexts: Message[][] = [];
		let contextCalls = 0;
		const run = runAgentTurn({
			...request([]),
			resolveTools: async () => [
				typedTool((value) => {
					executions.push(value);
				}),
			],
			resolveModelCall: scriptedResolver(
				[
					successResponse(
						assistant(
							[toolCall("first", "typed", { value: "one" }), toolCall("second", "typed", { value: "two" })],
							"toolUse",
						),
					),
					successResponse(assistant([{ type: "text", text: "noticed" }])),
				],
				(context) => contexts.push([...context.messages]),
			),
			takeContextMessages: async () => {
				contextCalls += 1;
				return contextCalls === 1 ? [notification] : [];
			},
		});
		const events = await collect(run.events);
		const result = await run.result;

		expect(result).toMatchObject({ status: "completed", modelCalls: 2, toolCalls: 2 });
		expect(executions).toEqual(["one", "two"]);
		expect(contexts[1]?.slice(-3)).toMatchObject([
			{ role: "toolResult", toolCallId: "first", isError: false },
			{ role: "toolResult", toolCallId: "second", isError: false },
			notification,
		]);
		expect(events).toContainEqual({ type: "input_message", kind: "context", message: notification });
	});

	it("leaves async context to the continuation turn when the model stops without tools", async () => {
		let contextCalls = 0;
		const run = runAgentTurn({
			...request([successResponse(assistant([{ type: "text", text: "finished" }]))]),
			resolveTools: async () => [typedTool(() => undefined)],
			takeContextMessages: async () => {
				contextCalls += 1;
				return [];
			},
		});

		await expect(run.result).resolves.toMatchObject({ status: "completed", modelCalls: 1 });
		expect(contextCalls).toBe(0);
	});

	it("does not consume continuation input after a model failure", async () => {
		let continuationCalls = 0;
		const run = runAgentTurn({
			...request([failedResponse(new Error("failed"))]),
			takeContinuationMessages: async () => {
				continuationCalls += 1;
				return [{ role: "user", content: "retry later", timestamp: 2 }];
			},
		});

		await expect(run.result).resolves.toMatchObject({ status: "failed" });
		expect(continuationCalls).toBe(0);
	});

	it("persists a terminal provider error event and finishes the model call once", async () => {
		const failure = new AIError("AI_BILLING_REQUIRED", "provider quota exhausted", {
			retryable: false,
			statusCode: 402,
			provider: "deepseek",
			modelId: "deepseek-chat",
			requestId: "request-quota",
		});
		const errorMessage: AssistantMessage = {
			...assistant([{ type: "text", text: "provider quota exhausted" }]),
			provider: "deepseek",
			model: "deepseek-chat",
			stopReason: "error",
			errorMessage: failure.message,
		};
		const stream = new LanguageModelStream();
		stream.push({
			type: "error",
			reason: "error",
			error: errorMessage,
			failure: getAIErrorDetails(failure),
		});
		stream.fail(failure);
		const run = runAgentTurn(request([{ events: stream, result: stream.result() }]));
		const events = await collect(run.events);
		const result = await run.result;

		expect(result).toMatchObject({
			status: "failed",
			lastAssistantMessage: { stopReason: "error", errorMessage: "provider quota exhausted" },
			failure: {
				code: "AI_BILLING_REQUIRED",
				retryable: false,
				details: { provider: "deepseek", modelId: "deepseek-chat", requestId: "request-quota" },
			},
		});
		expect(result.messages.at(-1)).toMatchObject({ role: "assistant", stopReason: "error" });
		expect(events.filter((event) => event.type === "model_call_finish")).toEqual([
			{ type: "model_call_finish", modelCallIndex: 0, callId: "call-1", status: "failed" },
		]);
		expect(events).toContainEqual({
			type: "assistant_message",
			message: errorMessage,
			failure: getAIErrorDetails(failure),
		});
	});

	it("preserves structured provider failure details in the run result", async () => {
		const run = runAgentTurn({
			...request([
				failedResponse(
					new AIError("AI_RATE_LIMITED", "too many requests", {
						retryable: true,
						statusCode: 429,
						provider: "test-provider",
						modelId: "test-model",
						requestId: "request-1",
					}),
				),
			]),
		});

		await expect(run.result).resolves.toMatchObject({
			status: "failed",
			failure: {
				code: "AI_RATE_LIMITED",
				message: "too many requests",
				retryable: true,
				origin: "provider",
				details: {
					statusCode: 429,
					provider: "test-provider",
					modelId: "test-model",
					requestId: "request-1",
				},
			},
		});
	});

	it("forwards safe provider diagnostics through the agent failure contract", async () => {
		const run = runAgentTurn({
			...request([
				failedResponse(
					new AIError("AI_TRANSPORT_FAILED", "gateway overloaded", {
						retryable: true,
						statusCode: 503,
						provider: "deepseek",
						modelId: "deepseek-chat",
						requestId: "request-2",
						providerCode: "overloaded_error",
						phase: "response",
						url: "https://api.deepseek.com/v1/chat",
						responseHeaders: { "x-request-id": "request-2" },
						responseBodyPreview: '{"error":"overloaded"}',
						retryAfterMs: 2_000,
					}),
				),
			]),
		});

		await expect(run.result).resolves.toMatchObject({
			status: "failed",
			failure: {
				details: {
					providerCode: "overloaded_error",
					phase: "response",
					url: "https://api.deepseek.com/v1/chat",
					responseHeaders: { "x-request-id": "request-2" },
					responseBodyPreview: '{"error":"overloaded"}',
					retryAfterMs: 2_000,
				},
			},
		});
	});

	it("emits tool updates, phases, and timing from the execution context", async () => {
		const schema = Type.Object({ value: Type.String() });
		const tool: RuntimeToolDefinition<typeof schema, { stage: string }> = {
			name: "progress",
			description: "Reports progress",
			inputSchema: schema,
			async execute(input, context) {
				context.reportPhase("reading");
				context.onUpdate({ content: [{ type: "text", text: "partial" }], details: { stage: "reading" } });
				return { content: [{ type: "text", text: input.value }], details: { stage: "done" } };
			},
		};
		const run = runAgentTurn({
			...request([
				successResponse(assistant([toolCall("progress-1", "progress", { value: "done" })], "toolUse")),
				successResponse(assistant([])),
			]),
			resolveTools: async () => [tool],
		});
		const events = await collect(run.events);

		await expect(run.result).resolves.toMatchObject({ status: "completed" });
		expect(events).toContainEqual({
			type: "tool_execution_update",
			call: toolCall("progress-1", "progress", { value: "done" }),
			update: { content: [{ type: "text", text: "partial" }], details: { stage: "reading" } },
		});
		expect(events).toContainEqual({
			type: "tool_execution_phase",
			call: toolCall("progress-1", "progress", { value: "done" }),
			phase: { label: "reading", atMs: expect.any(Number) },
		});
		expect(events).toContainEqual(
			expect.objectContaining({
				type: "tool_execution_finish",
				call: toolCall("progress-1", "progress", { value: "done" }),
				durationMs: expect.any(Number),
				phases: [{ label: "reading", atMs: expect.any(Number) }],
			}),
		);
	});

	it("emits assistant_result checkpoints only for natural stops", async () => {
		const reasons: string[] = [];
		const run = runAgentTurn({
			...request([
				successResponse(assistant([toolCall("call-1", "typed", { value: "x" })], "toolUse")),
				successResponse(assistant([])),
			]),
			resolveTools: async () => [typedTool(() => undefined)],
			checkpoint: async ({ reason }) => {
				reasons.push(reason);
				return undefined;
			},
		});

		await expect(run.result).resolves.toMatchObject({ status: "completed" });
		expect(reasons).toEqual(["model_call", "model_call", "assistant_result"]);
	});

	it("separates the current model-call view from subsequent run context", async () => {
		const providerView = { role: "user", content: "provider view", timestamp: 2 } as const;
		const durableView = { role: "user", content: "durable view", timestamp: 3 } as const;
		const modelContexts: Message[][] = [];
		const run = runAgentTurn({
			...request([]),
			resolveModelCall: scriptedResolver([successResponse(assistant([{ type: "text", text: "done" }]))], (context) =>
				modelContexts.push([...context.messages]),
			),
			checkpoint: async ({ reason }) =>
				reason === "model_call" ? { messages: [providerView], contextMessages: [durableView] } : undefined,
		});
		const result = await run.result;

		expect(modelContexts).toEqual([[providerView]]);
		expect(result.messages).toEqual([durableView, assistant([{ type: "text", text: "done" }])]);
	});

	it("keeps the code of a failure thrown by the continuation collector", async () => {
		// 续接策略（如 coding-agent 的 model-length）用带 code 的错误报出可预期的放弃：
		// 宿主靠这个码选本地化文案，所以 run result 必须原样保留它。
		const failure = Object.assign(new Error("Provider reported a length stop before any visible output"), {
			code: "coding_agent_length_stop_without_output",
		});
		const run = runAgentTurn({
			...request([successResponse(assistant([{ type: "text", text: "partial" }]))]),
			takeContinuationMessages: async () => {
				throw failure;
			},
		});
		const result = await within(run.result);

		expect(result).toMatchObject({
			status: "failed",
			failure: {
				code: "coding_agent_length_stop_without_output",
				message: "Provider reported a length stop before any visible output",
			},
		});
	});

	it("isolates observer failures and emits diagnostics", async () => {
		const run = runAgentTurn({
			...request([successResponse(assistant([]))]),
			observer: (event) => {
				if (event.type === "model_event") throw new Error("observer failed");
			},
		});
		const events = await collect(run.events);

		await expect(run.result).resolves.toMatchObject({ status: "completed" });
		expect(events).toContainEqual({ type: "diagnostic", source: "observer", message: "observer failed" });
	});

	it("T1: does not execute a tool call truncated by the output limit", async () => {
		const executions: string[] = [];
		const contexts: Message[][] = [];
		const run = runAgentTurn({
			...request([]),
			resolveTools: async () => [
				typedTool((value) => {
					executions.push(value);
				}),
			],
			resolveModelCall: scriptedResolver(
				[
					successResponse(assistant([toolCall("w1", "typed", { value: "half" })], "length")),
					successResponse(assistant([{ type: "text", text: "ok" }])),
				],
				(context) => contexts.push([...context.messages]),
			),
		});
		const events = await collect(run.events);
		const result = await run.result;

		expect(executions).toEqual([]);
		expect(contexts[1]?.at(-1)).toMatchObject({
			role: "toolResult",
			toolCallId: "w1",
			isError: true,
			details: { code: "AGENT_TOOL_INPUT_INCOMPLETE" },
		});
		const lastMsg = contexts[1]?.at(-1);
		const lastText = lastMsg?.role === "toolResult" ? lastMsg.content.find((part) => part.type === "text")?.text : "";
		expect(lastText).toContain("output token limit");
		expect(result).toMatchObject({ status: "completed", modelCalls: 2, toolCalls: 0 });
		expect(events).toContainEqual(
			expect.objectContaining({
				type: "tool_validation",
				valid: false,
				call: expect.objectContaining({ id: "w1" }),
			}),
		);
		expect(events.filter((event) => event.type === "tool_execution_finish")).toHaveLength(1);
	});

	it("T2: executes completed calls that precede the truncated call", async () => {
		const executions: string[] = [];
		const contexts: Message[][] = [];
		const run = runAgentTurn({
			...request([]),
			resolveTools: async () => [
				typedTool((value) => {
					executions.push(value);
				}),
			],
			resolveModelCall: scriptedResolver(
				[
					successResponse(
						assistant([toolCall("a", "typed", { value: "1" }), toolCall("b", "typed", { value: "2" })], "length"),
					),
					successResponse(assistant([{ type: "text", text: "ok" }])),
				],
				(context) => contexts.push([...context.messages]),
			),
		});
		const result = await run.result;

		expect(executions).toEqual(["1"]);
		expect(contexts[1]?.slice(-2)).toMatchObject([
			{ role: "toolResult", toolCallId: "a", isError: false },
			{
				role: "toolResult",
				toolCallId: "b",
				isError: true,
				details: { code: "AGENT_TOOL_INPUT_INCOMPLETE" },
			},
		]);
		expect(result).toMatchObject({ status: "completed", modelCalls: 2, toolCalls: 1 });
	});

	it("T3: executes a tool call that finished before a later truncated text block", async () => {
		const executions: string[] = [];
		const contexts: Message[][] = [];
		const run = runAgentTurn({
			...request([]),
			resolveTools: async () => [
				typedTool((value) => {
					executions.push(value);
				}),
			],
			resolveModelCall: scriptedResolver(
				[
					successResponse(
						assistant([toolCall("a", "typed", { value: "1" }), { type: "text", text: "trailing" }], "length"),
					),
					successResponse(assistant([{ type: "text", text: "ok" }])),
				],
				(context) => contexts.push([...context.messages]),
			),
		});
		const result = await run.result;

		expect(executions).toEqual(["1"]);
		expect(contexts[1]?.at(-1)).toMatchObject({ role: "toolResult", toolCallId: "a", isError: false });
		expect(result).toMatchObject({ status: "completed", modelCalls: 2, toolCalls: 1 });
	});

	it("T4: fails after two output-limit continuations of truncated tool calls", async () => {
		const executions: string[] = [];
		const run = runAgentTurn({
			...request([]),
			resolveTools: async () => [
				typedTool((value) => {
					executions.push(value);
				}),
			],
			resolveModelCall: scriptedResolver([
				successResponse(assistant([toolCall("t1", "typed", { value: "x" })], "length")),
				successResponse(assistant([toolCall("t2", "typed", { value: "x" })], "length")),
				successResponse(assistant([toolCall("t3", "typed", { value: "x" })], "length")),
			]),
		});
		const result = await run.result;

		expect(result).toMatchObject({
			status: "failed",
			modelCalls: 3,
			failure: { code: "AGENT_OUTPUT_LIMIT_EXHAUSTED" },
		});
		expect(executions).toEqual([]);
		expect(result.messages.at(-1)).toMatchObject({
			role: "toolResult",
			toolCallId: "t3",
			isError: true,
			details: { code: "AGENT_TOOL_INPUT_INCOMPLETE" },
		});
	});

	it("T5: resets the truncation streak after a complete tool call", async () => {
		const executions: string[] = [];
		const run = runAgentTurn({
			...request([]),
			resolveTools: async () => [
				typedTool((value) => {
					executions.push(value);
				}),
			],
			resolveModelCall: scriptedResolver([
				successResponse(assistant([toolCall("t1", "typed", { value: "x" })], "length")),
				successResponse(assistant([toolCall("t2", "typed", { value: "x" })], "length")),
				successResponse(assistant([toolCall("ok", "typed", { value: "y" })], "toolUse")),
				successResponse(assistant([toolCall("t3", "typed", { value: "x" })], "length")),
				successResponse(assistant([{ type: "text", text: "done" }])),
			]),
		});
		const result = await run.result;

		expect(result).toMatchObject({ status: "completed", modelCalls: 5, toolCalls: 1 });
		expect(executions).toEqual(["y"]);
	});

	it("stops when the model keeps calling a tool with invalid arguments", async () => {
		const executions: string[] = [];
		const invalid = (id: string) => successResponse(assistant([toolCall(id, "typed", {})], "toolUse"));
		const run = runAgentTurn({
			...request([]),
			resolveTools: async () => [
				typedTool((value) => {
					executions.push(value);
				}),
			],
			resolveModelCall: scriptedResolver(["1", "2", "3", "4", "5", "6"].map(invalid)),
		});
		const result = await run.result;

		expect(result).toMatchObject({
			status: "failed",
			modelCalls: 5,
			failure: { code: "AGENT_TOOL_INPUT_INVALID_EXHAUSTED", message: expect.stringContaining("typed") },
		});
		expect(result.messages.at(-1)).toMatchObject({ role: "toolResult", toolCallId: "5", isError: true });
		expect(executions).toEqual([]);
	});

	it("keeps going when the model corrects its arguments in between", async () => {
		const executions: string[] = [];
		const invalid = (id: string) => successResponse(assistant([toolCall(id, "typed", {})], "toolUse"));
		const run = runAgentTurn({
			...request([]),
			resolveTools: async () => [
				typedTool((value) => {
					executions.push(value);
				}),
			],
			resolveModelCall: scriptedResolver([
				...["1", "2", "3", "4"].map(invalid),
				successResponse(assistant([toolCall("ok", "typed", { value: "y" })], "toolUse")),
				...["5", "6", "7", "8"].map(invalid),
				successResponse(assistant([{ type: "text", text: "done" }])),
			]),
		});

		await expect(run.result).resolves.toMatchObject({ status: "completed", modelCalls: 10 });
		expect(executions).toEqual(["y"]);
	});

	it("T6: skips a truncated call like any unstarted call when steering arrives", async () => {
		const executions: string[] = [];
		const steering = { role: "user", content: "change direction", timestamp: 2 } as const;
		const steeringBatches: Message[][] = [[], [], [steering], []];
		const contexts: Message[][] = [];
		const run = runAgentTurn({
			...request([]),
			resolveTools: async () => [
				typedTool((value) => {
					executions.push(value);
				}),
			],
			resolveModelCall: scriptedResolver(
				[
					successResponse(
						assistant([toolCall("a", "typed", { value: "1" }), toolCall("b", "typed", { value: "2" })], "length"),
					),
					successResponse(assistant([{ type: "text", text: "redirected" }])),
				],
				(context) => contexts.push([...context.messages]),
			),
			takeSteeringMessages: async () => steeringBatches.shift() ?? [],
		});
		const result = await run.result;

		expect(executions).toEqual(["1"]);
		expect(contexts[1]?.slice(-3)).toMatchObject([
			{ role: "toolResult", toolCallId: "a", isError: false },
			{
				role: "toolResult",
				toolCallId: "b",
				isError: true,
				content: [{ type: "text", text: "Skipped due to queued user message." }],
			},
			steering,
		]);
		expect(result).toMatchObject({ status: "completed", modelCalls: 2 });
	});
});

function request(responses: readonly ModelStreamResponse[]): AgentTurnRequest {
	return {
		messages: [{ role: "user", content: "start", timestamp: 1 }],
		resolveModelCall: scriptedResolver(responses),
		resolveTools: async () => [],
		toolPolicy: { authorize: async () => undefined },
		limits: DEFAULT_LIMITS,
		signal: new AbortController().signal,
	};
}

function scriptedResolver(
	responses: readonly ModelStreamResponse[],
	onCall?: (context: Parameters<AgentTurnRequest["resolveModelCall"]>[0]) => void,
): AgentTurnRequest["resolveModelCall"] {
	let index = 0;
	return async (context) => {
		onCall?.(context);
		const response = responses[index];
		if (!response) throw new Error(`No response at index ${index}`);
		index += 1;
		return resolveResponse(response, index);
	};
}

function resolveResponse(response: ModelStreamResponse, index: number): ResolvedModelCall {
	return { callId: `call-${index}`, snapshotId: `snapshot-${index}`, response };
}

function successResponse(message: AssistantMessage): ModelStreamResponse {
	const stream = new LanguageModelStream();
	stream.push({ type: "start", partial: message });
	const reason = message.stopReason === "toolUse" || message.stopReason === "length" ? message.stopReason : "stop";
	stream.push({ type: "done", reason, message });
	return { events: stream, result: stream.result() };
}

function noopTool(): RuntimeToolDefinition {
	return {
		name: "noop",
		description: "noop",
		inputSchema: Type.Object({}),
		async execute() {
			return { content: [{ type: "text", text: "ok" }], details: {} };
		},
	};
}

function failedResponse(error: unknown): ModelStreamResponse {
	const stream = new LanguageModelStream();
	stream.fail(error);
	return { events: stream, result: stream.result() };
}

function assistant(
	content: AssistantMessage["content"],
	stopReason: AssistantMessage["stopReason"] = "stop",
): AssistantMessage {
	return {
		role: "assistant",
		content,
		api: "test-api",
		provider: "test-provider",
		model: "test-model",
		usage: {
			input: 1,
			output: 1,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 2,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason,
		timestamp: 1,
	};
}

function toolCall(id: string, name: string, argumentsValue: Record<string, unknown>): ToolCall {
	return { type: "toolCall", id, name, arguments: argumentsValue };
}

function typedTool(
	execute: (value: string) => void | Promise<void>,
	name = "typed",
): RuntimeToolDefinition<ReturnType<typeof typedSchema>> {
	const schema = typedSchema();
	return {
		name,
		description: "Typed tool",
		inputSchema: schema,
		async execute(input) {
			await execute(input.value);
			return { content: [{ type: "text", text: input.value }], details: {} };
		},
	};
}

function typedSchema() {
	return Type.Object({ value: Type.String() });
}

async function collect(events: AsyncIterable<AgentExecutionEvent>): Promise<AgentExecutionEvent[]> {
	const result: AgentExecutionEvent[] = [];
	for await (const event of events) result.push(event);
	return result;
}

async function within<T>(promise: Promise<T>, timeoutMs = 100): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timeout = new Promise<never>((_resolve, reject) => {
		timer = setTimeout(() => reject(new Error("Agent run did not settle")), timeoutMs);
	});
	try {
		return await Promise.race([promise, timeout]);
	} finally {
		if (timer) clearTimeout(timer);
	}
}
