import type { Api, AssistantMessage, Message, Model, UserMessage } from "@astravia/ai";
import { describe, expect, it } from "vitest";
import {
	type ConversationDocument,
	type ConversationDocumentReader,
	createEmptyConversationDocument,
} from "../../src/conversation/index.js";
import {
	BufferedRuntimeSessionContext,
	type Clock,
	type ContextStrategy,
	type ConversationMetadata,
	type ConversationRepository,
	type ConversationSnapshot,
	type CreateConversationInput,
	createAgentSession,
	type EventSink,
	type IdGenerator,
	KERNEL_ERROR_CODES,
	type KernelEvent,
	type PreparedContext,
	type RuntimeSessionContextBuffer,
	type RuntimeSnapshot,
	type RuntimeTurnModelBindingProvider,
	resumeAgentSession,
	StaticRuntimeSnapshotProvider,
	type StoredConversation,
	type StoredSessionEvent,
	type TurnEngineContextCheckpointResult,
	type TurnEngineEvent,
	type TurnEnginePort,
	type TurnEngineRequest,
	TurnPipeline,
} from "../../src/kernel/index.js";

class TestClock implements Clock {
	private current = 100;

	now(): number {
		this.current += 1;
		return this.current;
	}
}

class TestIdGenerator implements IdGenerator {
	private current = 0;

	next(): string {
		this.current += 1;
		return `turn-${this.current}`;
	}
}

class CollectingEventSink implements EventSink {
	readonly events: KernelEvent[] = [];

	async publish(event: KernelEvent): Promise<void> {
		this.events.push(event);
	}
}

class InMemoryConversationRepository implements ConversationRepository {
	private readonly conversations = new Map<string, StoredConversation>();
	failTerminalAppend = false;
	failCompactionAppend = false;

	async create(input: CreateConversationInput): Promise<ConversationMetadata> {
		if (this.conversations.has(input.sessionId)) {
			throw new Error(`Conversation already exists: ${input.sessionId}`);
		}
		const conversation: StoredConversation = {
			sessionId: input.sessionId,
			createdAt: input.createdAt,
			version: 0,
			messages: [],
			events: [],
		};
		this.conversations.set(input.sessionId, conversation);
		return conversation;
	}

	async load(sessionId: string): Promise<StoredConversation> {
		const conversation = this.conversations.get(sessionId);
		if (!conversation) throw new Error(`Conversation not found: ${sessionId}`);
		return conversation;
	}

	async append(
		sessionId: string,
		expectedVersion: number,
		events: readonly StoredSessionEvent[],
	): Promise<{ readonly version: number }> {
		const conversation = await this.load(sessionId);
		if (
			this.failTerminalAppend &&
			events.some((event) => event.type === "turn.cancelled" || event.type === "turn.failed")
		) {
			throw new Error("terminal append failed");
		}
		if (this.failCompactionAppend && events.some((event) => event.type === "context.compacted")) {
			throw new Error("compaction append failed");
		}
		if (conversation.version !== expectedVersion) {
			const error = new Error(
				`Version mismatch: expected ${expectedVersion}, received ${conversation.version}`,
			) as Error & { code: string };
			error.code = "conversation_version_conflict";
			throw error;
		}
		const messages = [...conversation.messages];
		for (const event of events) {
			if (event.type === "message.appended") messages.push(event.message);
			if (event.type === "context.appended" && event.record.modelVisible) {
				messages.push({
					role: "user",
					content: event.record.content,
					timestamp: event.timestamp,
				});
			}
		}
		const version = expectedVersion + events.length;
		this.conversations.set(sessionId, {
			...conversation,
			version,
			messages,
			events: [...conversation.events, ...events],
		});
		return { version };
	}

	async saveSnapshot(_sessionId: string, _snapshot: ConversationSnapshot): Promise<void> {}

	async close(): Promise<void> {}
}

class RecordingContextStrategy implements ContextStrategy {
	readonly inputs: Message[][] = [];

	async prepare(input: Parameters<ContextStrategy["prepare"]>[0], signal: AbortSignal): Promise<PreparedContext> {
		signal.throwIfAborted();
		this.inputs.push([...input.messages]);
		return {
			messages: input.messages,
			estimatedTokens: input.messages.length,
		};
	}
}

class CompletingTurnEngine implements TurnEnginePort {
	readonly requests: TurnEngineRequest[] = [];

	constructor(private readonly response: AssistantMessage) {}

	async *execute(request: TurnEngineRequest): AsyncIterable<TurnEngineEvent> {
		this.requests.push(request);
		yield {
			type: "observation",
			observation: {
				type: "assistant.event",
				modelCallIndex: 0,
				event: { type: "text_delta", contentIndex: 0, delta: "partial", partial: this.response },
				source: "agent",
			},
		};
		yield {
			type: "message",
			message: this.response,
		};
		yield {
			type: "completed",
			stopReason: "stop",
		};
	}
}

function userMessage(text: string): UserMessage {
	return {
		role: "user",
		content: text,
		timestamp: 1,
	};
}

function assistantMessage(text: string): AssistantMessage {
	return {
		role: "assistant",
		content: [{ type: "text", text }],
		api: "openai-responses",
		provider: "openai",
		model: "test-model",
		usage: {
			input: 1,
			output: 1,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 2,
			cost: {
				input: 0,
				output: 0,
				cacheRead: 0,
				cacheWrite: 0,
				total: 0,
			},
		},
		stopReason: "stop",
		timestamp: 2,
	};
}

function toolResultMessage(toolCallId: string): Extract<Message, { role: "toolResult" }> {
	return {
		role: "toolResult",
		toolCallId,
		toolName: "test",
		content: [{ type: "text", text: "tool done" }],
		isError: false,
		timestamp: 2,
	};
}

function snapshot(contextStrategy: ContextStrategy, overrides?: Partial<RuntimeSnapshot>): RuntimeSnapshot {
	return {
		id: "snapshot-1",
		instructions: [],
		tools: new Map(),
		contextProviders: [],
		contextStrategy,
		toolPolicy: {
			async authorize() {
				return true;
			},
		},
		tokenBudget: 8_000,
		reservedOutputTokens: 1_000,
		observers: [],
		...overrides,
	};
}

async function createHarness(options?: {
	readonly turnEngine?: TurnEnginePort;
	readonly contextStrategy?: ContextStrategy;
	readonly runtimeSnapshot?: RuntimeSnapshot;
	readonly eventSink?: EventSink;
	readonly runtimeContext?: RuntimeSessionContextBuffer;
	readonly conversationDocumentReader?: ConversationDocumentReader;
	readonly modelBindingProvider?: RuntimeTurnModelBindingProvider;
	readonly failTerminalAppend?: boolean;
	readonly failCompactionAppend?: boolean;
}) {
	const repository = new InMemoryConversationRepository();
	repository.failTerminalAppend = options?.failTerminalAppend === true;
	repository.failCompactionAppend = options?.failCompactionAppend === true;
	const contextStrategy = options?.contextStrategy ?? new RecordingContextStrategy();
	const turnEngine = options?.turnEngine ?? new CompletingTurnEngine(assistantMessage("done"));
	const eventSink = options?.eventSink ?? new CollectingEventSink();
	const pipeline = new TurnPipeline({
		repository,
		snapshotProvider: new StaticRuntimeSnapshotProvider(
			options?.runtimeSnapshot ?? snapshot(contextStrategy),
			options?.modelBindingProvider,
		),
		turnEngine,
		eventSink,
		clock: new TestClock(),
		idGenerator: new TestIdGenerator(),
		runtimeContext: options?.runtimeContext,
		conversationDocumentReader: options?.conversationDocumentReader,
	});
	const session = await createAgentSession({
		id: "session-1",
		pipeline,
	});
	return {
		contextStrategy,
		eventSink,
		repository,
		session,
		turnEngine,
	};
}

describe("greenfield runtime kernel", () => {
	it("runs the typed pipeline in its fixed order and persists canonical events", async () => {
		const harness = await createHarness();
		const result = await harness.session.send({
			message: userMessage("hello"),
		});

		expect(result.status).toBe("completed");
		expect(harness.session.state).toBe("idle");

		const liveEvents = (harness.eventSink as CollectingEventSink).events;
		expect(liveEvents.filter((event) => event.type === "pipeline.stage").map((event) => event.stage)).toEqual([
			"admission",
			"snapshot_binding",
			"conversation_loading",
			"context_assembly",
			"context_preparation",
			"execution",
			"finalization",
		]);
		expect(liveEvents.filter((event) => event.type === "session.observation")).toMatchObject([
			{
				type: "session.observation",
				sessionId: "session-1",
				turnId: "turn-1",
				observation: {
					type: "assistant.event",
					modelCallIndex: 0,
					event: { type: "text_delta", delta: "partial" },
					source: "agent",
				},
			},
		]);

		const conversation = await harness.repository.load("session-1");
		expect(conversation.messages.map((message) => message.role)).toEqual(["user", "assistant"]);
		expect(conversation.events.map((event) => event.type)).toEqual([
			"turn.started",
			"message.appended",
			"message.appended",
			"turn.completed",
		]);
	});

	it("assembles provider context before the current input and binds one snapshot", async () => {
		const contextStrategy = new RecordingContextStrategy();
		const providerMessage = userMessage("provider context");
		const runtimeSnapshot = snapshot(contextStrategy, {
			contextProviders: [
				{
					id: "test-provider",
					async provide() {
						return [providerMessage];
					},
				},
			],
		});
		const engine = new CompletingTurnEngine(assistantMessage("done"));
		const harness = await createHarness({
			contextStrategy,
			runtimeSnapshot,
			turnEngine: engine,
		});

		await harness.session.send({
			message: userMessage("current input"),
		});

		expect(contextStrategy.inputs[0].map((message) => message.role)).toEqual(["user", "user"]);
		expect((contextStrategy.inputs[0][0] as UserMessage).content).toBe("provider context");
		expect((contextStrategy.inputs[0][1] as UserMessage).content).toBe("current input");
		expect(engine.requests[0].snapshot.id).toBe("snapshot-1");
	});

	it("uses the product context projector as the authoritative model history", async () => {
		const contextStrategy = new RecordingContextStrategy();
		const projectedMessage = userMessage("product projection");
		const projectedIdentity = { role: "productOpaque", source: "fixture" };
		const document = createEmptyConversationDocument({ sessionId: "session-1", createdAt: 1 });
		const runtimeSnapshot = snapshot(contextStrategy, {
			conversationContextProjector: {
				project() {
					return [
						{
							kind: "opaque",
							identity: projectedIdentity,
							modelMessage: projectedMessage,
							timestamp: projectedMessage.timestamp,
						},
						{ kind: "opaque", identity: { role: "hiddenOpaque" }, timestamp: 2 },
					];
				},
			},
		});
		const engine = new CompletingTurnEngine(assistantMessage("done"));
		const harness = await createHarness({
			contextStrategy,
			conversationDocumentReader: {
				async readDocument() {
					return document;
				},
			},
			runtimeSnapshot,
			turnEngine: engine,
		});
		await harness.repository.append("session-1", 0, [
			{
				type: "message.appended",
				sessionId: "session-1",
				turnId: "seed",
				message: userMessage("generic projection"),
				timestamp: 1,
			},
		]);

		await harness.session.send({ message: userMessage("current input") });

		expect(contextStrategy.inputs[0].map(({ content }) => content)).toEqual(["product projection", "current input"]);
		expect(engine.requests[0].contextMessages).toMatchObject([
			{ kind: "opaque", identity: projectedIdentity },
			{ kind: "opaque", identity: { role: "hiddenOpaque" } },
			{ kind: "message", message: { content: "current input" } },
		]);
	});

	it("persists generic context records and sends only model-visible records to the engine", async () => {
		const contextStrategy = new RecordingContextStrategy();
		const engine = new CompletingTurnEngine(assistantMessage("done"));
		const harness = await createHarness({ contextStrategy, turnEngine: engine });

		await harness.session.send({
			context: [
				{
					type: "visible",
					content: "model context",
					modelVisible: true,
					display: false,
				},
				{
					type: "marker",
					content: "",
					modelVisible: false,
					metadata: { id: "resource" },
				},
			],
			message: userMessage("current input"),
		});

		expect(contextStrategy.inputs[0].map((message) => message.content)).toEqual(["model context", "current input"]);
		expect(engine.requests[0].input?.context).toHaveLength(2);
		expect(engine.requests[0].initialMessages).toMatchObject([
			{ kind: "context", record: { type: "visible" } },
			{ kind: "context", record: { type: "marker" } },
			{ kind: "message", message: { role: "user", content: "current input" } },
		]);
		const conversation = await harness.repository.load("session-1");
		expect(conversation.events.map(({ type }) => type)).toEqual([
			"turn.started",
			"context.appended",
			"context.appended",
			"message.appended",
			"message.appended",
			"turn.completed",
		]);
	});

	it("prepares each explicit Agent Run once and persists its ordered context", async () => {
		const contextStrategy = new RecordingContextStrategy();
		const engine = new CompletingTurnEngine(assistantMessage("done"));
		let preparationCount = 0;
		let frameCompilationCount = 0;
		const runtimeSnapshot = snapshot(contextStrategy, {
			instructions: [{ id: "base", content: "base prompt", priority: 0 }],
			modelCallFrameComposer: {
				async compose(context) {
					frameCompilationCount += 1;
					return context.frame;
				},
			},
			agentRunPreparer: {
				async prepare(context) {
					preparationCount += 1;
					expect(await context.resolveSystemPrompt()).toBe("base prompt");
					expect(await context.resolveSystemPrompt()).toBe("base prompt");
					return {
						context: [
							{
								type: "extension-visible",
								content: "visible preparation",
								modelVisible: true,
								display: true,
							},
							{
								type: "extension-hidden",
								content: "hidden preparation",
								modelVisible: false,
								display: false,
							},
						],
						instructionOverride: [{ id: "override", content: "run prompt", priority: 0 }],
					};
				},
			},
		});
		const harness = await createHarness({
			contextStrategy,
			runtimeSnapshot,
			turnEngine: engine,
		});

		await harness.session.send({ message: userMessage("current input") });
		await harness.session.continue();

		expect(preparationCount).toBe(1);
		expect(frameCompilationCount).toBe(1);
		expect(engine.requests[0]).toMatchObject({
			instructionOverride: [{ id: "override", content: "run prompt", priority: 0 }],
		});
		expect(engine.requests[0].initialModelCallFrame?.instructions).toEqual([
			{ id: "base", content: "base prompt", priority: 0 },
		]);
		expect(engine.requests[0].messages.map(({ content }) => content)).toEqual([
			"current input",
			"visible preparation",
		]);
		expect(engine.requests[0].initialMessages).toMatchObject([
			{ kind: "message", message: { role: "user", content: "current input" } },
			{ kind: "context", record: { type: "extension-visible" } },
			{ kind: "context", record: { type: "extension-hidden" } },
		]);
		expect(engine.requests[1].initialMessages).toEqual([]);
		expect((await harness.repository.load("session-1")).events.map(({ type }) => type)).toEqual([
			"turn.started",
			"message.appended",
			"context.appended",
			"context.appended",
			"message.appended",
			"turn.completed",
			"turn.started",
			"message.appended",
			"turn.completed",
		]);
	});

	it("does not compile an additional Frame when Run Preparation does not request the Prompt", async () => {
		const contextStrategy = new RecordingContextStrategy();
		let frameCompilationCount = 0;
		const runtimeSnapshot = snapshot(contextStrategy, {
			modelCallFrameComposer: {
				async compose(context) {
					frameCompilationCount += 1;
					return context.frame;
				},
			},
			agentRunPreparer: {
				async prepare() {
					return undefined;
				},
			},
		});
		const harness = await createHarness({ contextStrategy, runtimeSnapshot });

		await harness.session.send({ message: userMessage("current input") });

		expect(frameCompilationCount).toBe(0);
	});

	it("persists the current input atomically before committing a prepared compaction", async () => {
		const document = createEmptyConversationDocument({ sessionId: "session-1", createdAt: 1 });
		let preparedHistory: readonly Message[] = [];
		let preparedDocument: ConversationDocument | undefined;
		let committed = false;
		const contextStrategy: ContextStrategy = {
			async prepare(input) {
				preparedHistory = input.historyMessages;
				preparedDocument = input.document;
				return {
					messages: input.messages,
					estimatedTokens: 1,
					compaction: {
						summary: "summary",
						summaryMessage: userMessage("summary"),
						firstKeptEntryId: "existing-entry",
						tokensBefore: 10,
						reason: "threshold",
					},
				};
			},
			async onCompactionCommitted() {
				committed = true;
				return { continueExecution: true };
			},
		};
		const harness = await createHarness({
			contextStrategy,
			conversationDocumentReader: {
				async readDocument() {
					return document;
				},
			},
		});

		await harness.session.send({ message: userMessage("current input") });

		expect(preparedHistory).toEqual([]);
		expect(preparedDocument).toBe(document);
		expect(committed).toBe(true);
		expect((await harness.repository.load("session-1")).events.map(({ type }) => type)).toEqual([
			"turn.started",
			"message.appended",
			"context.compacted",
			"message.appended",
			"turn.completed",
		]);
		// 成功压缩由 context.compacted 映射出唯一一条 compaction.end；不能再发一条
		// 同名 observation，否则对话区会出现两行重复的「上下文已压缩」。
		expect((harness.eventSink as CollectingEventSink).events).not.toContainEqual(
			expect.objectContaining({
				type: "session.observation",
				observation: expect.objectContaining({ type: "compaction.end", success: true }),
			}),
		);
	});

	it("publishes a failed compaction observation when the prepared record cannot be persisted", async () => {
		const contextStrategy: ContextStrategy = {
			async prepare(input) {
				return {
					messages: input.messages,
					estimatedTokens: 1,
					compaction: {
						summary: "summary",
						summaryMessage: userMessage("summary"),
						firstKeptEntryId: "existing-entry",
						tokensBefore: 10,
						reason: "threshold",
					},
				};
			},
		};
		const harness = await createHarness({ contextStrategy, failCompactionAppend: true });

		const result = await harness.session.send({ message: userMessage("current input") });

		expect(result).toMatchObject({ status: "failed" });
		expect((harness.eventSink as CollectingEventSink).events).toContainEqual(
			expect.objectContaining({
				type: "session.observation",
				observation: expect.objectContaining({
					type: "compaction.end",
					success: false,
					reason: "threshold",
					errorMessage: "Failed to persist context compaction: compaction append failed",
				}),
			}),
		);
	});

	it("commits same-turn compaction checkpoints after prior model messages are persisted", async () => {
		const preparationReasons: Array<string | undefined> = [];
		let transformerCalls = 0;
		const checkpointMessages = [userMessage("current input"), toolResultMessage("call-1")];
		let checkpointResult: TurnEngineContextCheckpointResult | undefined;
		const contextStrategy: ContextStrategy = {
			async prepare(input) {
				preparationReasons.push(input.reason);
				if (input.reason !== "model_call") {
					return { messages: input.messages, estimatedTokens: input.messages.length };
				}
				return {
					messages: [userMessage("summary"), ...input.messages.slice(-1)],
					estimatedTokens: 2,
					compaction: {
						summary: "summary",
						summaryMessage: userMessage("summary"),
						firstKeptEntryId: "event-1",
						tokensBefore: 10,
						reason: "threshold",
					},
				};
			},
		};
		const engine: TurnEnginePort = {
			async *execute(request) {
				yield { type: "message", message: checkpointMessages[1] };
				checkpointResult = await request.checkpoint?.(
					{
						reason: "model_call",
						messages: checkpointMessages,
						modelCallIndex: 0,
						recoveryAttempt: 0,
					},
					request.signal,
				);
				yield { type: "message", message: assistantMessage("done") };
				yield { type: "completed", stopReason: "stop" };
			},
		};
		const runtimeSnapshot = snapshot(contextStrategy, {
			modelCallContextTransformer: {
				async transform(input) {
					transformerCalls += 1;
					return input.messages;
				},
			},
		});
		const harness = await createHarness({
			contextStrategy,
			runtimeSnapshot,
			turnEngine: engine,
			modelBindingProvider: { bind: () => ({ model: TEST_MODEL }) },
		});

		await harness.session.send({ message: checkpointMessages[0] as UserMessage });

		expect(preparationReasons).toEqual(["turn_start", "model_call"]);
		expect(transformerCalls).toBe(0);
		expect(checkpointResult?.contextMessages?.map(({ role }) => role)).toEqual(["user", "toolResult"]);
		expect(checkpointResult?.contextMessageEnvelopes?.map(({ kind }) => kind)).toEqual(["message", "message"]);
		expect((await harness.repository.load("session-1")).events.map(({ type }) => type)).toEqual([
			"turn.started",
			"message.appended",
			"message.appended",
			"context.compacted",
			"message.appended",
			"turn.completed",
		]);
	});

	it("uses the admitted document only for the first model call and the latest document afterwards", async () => {
		const admissionDocument = createEmptyConversationDocument({ sessionId: "session-1", createdAt: 1 });
		const firstCheckpointDocument = { ...admissionDocument, journalVersion: 1 };
		const secondCheckpointDocument = { ...admissionDocument, journalVersion: 2 };
		const documents = [admissionDocument, firstCheckpointDocument, secondCheckpointDocument];
		let documentReadIndex = 0;
		const checkpointInputs: Array<{
			readonly modelCallIndex: number | undefined;
			readonly document: ConversationDocument | undefined;
			readonly source: ConversationDocument | undefined;
		}> = [];
		const contextStrategy: ContextStrategy = {
			async prepare(input) {
				if (input.reason === "model_call") {
					checkpointInputs.push({
						modelCallIndex: input.modelCallIndex,
						document: input.document,
						source: input.compactionSourceDocument,
					});
				}
				return { messages: input.messages, estimatedTokens: input.messages.length };
			},
		};
		const engine: TurnEnginePort = {
			async *execute(request) {
				await request.checkpoint?.(
					{
						reason: "model_call",
						messages: [userMessage("current input")],
						modelCallIndex: 0,
						recoveryAttempt: 0,
					},
					request.signal,
				);
				yield { type: "message", message: toolResultMessage("call-1") };
				await request.checkpoint?.(
					{
						reason: "model_call",
						messages: [userMessage("current input"), toolResultMessage("call-1")],
						modelCallIndex: 1,
						recoveryAttempt: 0,
					},
					request.signal,
				);
				yield { type: "message", message: assistantMessage("done") };
				yield { type: "completed", stopReason: "stop" };
			},
		};
		const harness = await createHarness({
			contextStrategy,
			turnEngine: engine,
			conversationDocumentReader: {
				async readDocument() {
					const document = documents[documentReadIndex];
					if (!document) throw new Error(`Unexpected document read ${documentReadIndex}`);
					documentReadIndex += 1;
					return document;
				},
			},
		});

		await harness.session.send({ message: userMessage("current input") });

		expect(checkpointInputs).toEqual([
			{ modelCallIndex: 0, document: firstCheckpointDocument, source: admissionDocument },
			{ modelCallIndex: 1, document: secondCheckpointDocument, source: undefined },
		]);
	});

	it("returns a transient assistant-error retry without requiring a compaction record", async () => {
		const retryMessages = [userMessage("retry without images")];
		let checkpointResult: TurnEngineContextCheckpointResult | undefined;
		const contextStrategy: ContextStrategy = {
			async prepare(input) {
				if (input.reason !== "assistant_error") {
					return { messages: input.messages, estimatedTokens: input.messages.length };
				}
				return { messages: retryMessages, estimatedTokens: 1, retry: true };
			},
		};
		const rejected = { ...assistantMessage("rejected"), stopReason: "error" as const };
		const engine: TurnEnginePort = {
			async *execute(request) {
				checkpointResult = await request.checkpoint?.(
					{
						reason: "assistant_error",
						messages: [userMessage("current input"), rejected],
						modelCallIndex: 0,
						assistantMessage: rejected,
						recoveryAttempt: 0,
					},
					request.signal,
				);
				yield { type: "message", message: assistantMessage("done") };
				yield { type: "completed", stopReason: "stop" };
			},
		};
		const harness = await createHarness({ contextStrategy, turnEngine: engine });

		await harness.session.send({ message: userMessage("current input") });

		expect(checkpointResult).toEqual({
			messages: retryMessages,
			contextMessages: retryMessages,
			retry: true,
		});
		expect((await harness.repository.load("session-1")).events.some(({ type }) => type === "context.compacted")).toBe(
			false,
		);
	});

	it("rejects an in-flight context checkpoint when the turn is cancelled", async () => {
		let markCheckpoint: (() => void) | undefined;
		const checkpointStarted = new Promise<void>((resolve) => {
			markCheckpoint = resolve;
		});
		let checkpointRejected = false;
		const contextStrategy: ContextStrategy = {
			async prepare(input, signal) {
				if (input.reason !== "model_call") {
					return { messages: input.messages, estimatedTokens: input.messages.length };
				}
				markCheckpoint?.();
				await waitForAbort(signal);
				throw new Error("Checkpoint continued after cancellation");
			},
		};
		const engine: TurnEnginePort = {
			async *execute(request) {
				try {
					await request.checkpoint?.(
						{
							reason: "model_call",
							messages: [userMessage("current input")],
							modelCallIndex: 0,
							recoveryAttempt: 0,
						},
						request.signal,
					);
				} catch (error) {
					checkpointRejected = true;
					throw error;
				}
				yield { type: "completed", stopReason: "stop" };
			},
		};
		const harness = await createHarness({ contextStrategy, turnEngine: engine });
		const turn = harness.session.send({ message: userMessage("current input") });
		await checkpointStarted;

		await harness.session.cancel("cancel checkpoint");
		const result = await turn;

		expect(result).toMatchObject({ status: "cancelled", reason: "cancel checkpoint" });
		expect(checkpointRejected).toBe(true);
		expect((await harness.repository.load("session-1")).events.at(-1)?.type).toBe("turn.cancelled");
	});

	it("accepts the next user turn right after a bounded stop", async () => {
		let markStarted: (() => void) | undefined;
		const started = new Promise<void>((resolve) => {
			markStarted = resolve;
		});
		const engine: TurnEnginePort = {
			async *execute(request) {
				markStarted?.();
				try {
					await waitForAbort(request.signal);
				} catch {
					// Unwinding is not instantaneous in a real turn; take a few macrotasks so
					// the test can tell "waited for the turn" apart from "returned immediately".
					await new Promise((resolve) => setTimeout(resolve, 30));
				}
				yield { type: "completed", stopReason: "aborted" };
			},
		};
		const harness = await createHarness({ turnEngine: engine });
		const turn = harness.session.send({ message: userMessage("long running") });
		const settled = turn.catch(() => undefined);
		await started;

		// A bounded stop still leaves the session idle, so a user who types again
		// immediately gets a real turn — not a busy error, and not an input parked in
		// the queue that the cancellation just froze.
		await harness.session.cancel("stop", { waitMs: 2_000 });
		expect(harness.session.state).toBe("idle");
		await settled;

		const next = harness.session.send({ message: userMessage("next turn") });
		const outcome = await Promise.race([
			next.then(
				() => "settled" as const,
				(error: unknown) => error,
			),
			new Promise<"running">((resolve) => setTimeout(() => resolve("running"), 50)),
		]);
		expect(outcome).toBe("running");
		await harness.session.cancel("cleanup");
		await next.catch(() => undefined);
	});

	it("publishes the stored terminal fact when another process already ended the running turn", async () => {
		let markStarted: (() => void) | undefined;
		const started = new Promise<void>((resolve) => {
			markStarted = resolve;
		});
		let releaseModel: (() => void) | undefined;
		const modelReturned = new Promise<void>((resolve) => {
			releaseModel = resolve;
		});
		const engine: TurnEnginePort = {
			async *execute() {
				markStarted?.();
				await modelReturned;
				yield { type: "message", message: assistantMessage("late reply") };
				yield { type: "completed", stopReason: "stop" };
			},
		};
		const harness = await createHarness({ turnEngine: engine });
		const turn = harness.session.send({ message: userMessage("long task") });
		await started;

		// 第二个应用实例共用同一个会话存储：恢复会话时把仍在跑的回合按「中断」收尾。
		const otherProcess = new TurnPipeline({
			repository: harness.repository,
			snapshotProvider: new StaticRuntimeSnapshotProvider(snapshot(new RecordingContextStrategy())),
			turnEngine: engine,
			eventSink: new CollectingEventSink(),
			clock: new TestClock(),
			idGenerator: new TestIdGenerator(),
		});
		await resumeAgentSession({ id: "session-1", pipeline: otherProcess });
		releaseModel?.();

		await expect(turn).resolves.toMatchObject({ status: "failed" });
		expect(harness.session.state).toBe("idle");
		const stored = (await harness.repository.load("session-1")).events.at(-1);
		expect(stored).toMatchObject({ type: "turn.failed", turnId: "turn-1" });
		const liveEvents = (harness.eventSink as CollectingEventSink).events;
		expect(liveEvents.filter((event) => event.type === "turn.failed")).toEqual([stored]);
	});

	it("enters recovery_required when a terminal turn event cannot be persisted", async () => {
		let markStarted: (() => void) | undefined;
		const started = new Promise<void>((resolve) => {
			markStarted = resolve;
		});
		const engine: TurnEnginePort = {
			async *execute(request) {
				markStarted?.();
				await waitForAbort(request.signal);
				yield { type: "completed", stopReason: "aborted" };
			},
		};
		const harness = await createHarness({ turnEngine: engine, failTerminalAppend: true });
		const turn = harness.session.send({ message: userMessage("current input") });
		const turnError = turn.catch((error) => error);
		await started;

		const cancelError = harness.session.cancel("terminal persistence failure").catch((error) => error);
		await expect(cancelError).resolves.toMatchObject({ code: KERNEL_ERROR_CODES.TURN_PERSISTENCE });
		await expect(turnError).resolves.toMatchObject({ code: KERNEL_ERROR_CODES.TURN_PERSISTENCE });
		expect(harness.session.state).toBe("recovery_required");
		// 终态没能落盘，界面仍必须收到终态事件，否则会永久停在流式状态。
		expect((harness.eventSink as CollectingEventSink).events).toContainEqual(
			expect.objectContaining({ type: "turn.cancelled" }),
		);
		await expect(harness.session.send({ message: userMessage("must not start") })).rejects.toMatchObject({
			code: KERNEL_ERROR_CODES.TURN_PERSISTENCE,
		});
	});

	it("serializes runtime context after tool results and exposes it to the next external turn", async () => {
		const runtimeContext = new BufferedRuntimeSessionContext();
		let execution = 0;
		const engine: TurnEnginePort = {
			async *execute() {
				execution += 1;
				if (execution === 1) {
					runtimeContext.append([
						{
							type: "tool-hook-context",
							content: "remember this",
							modelVisible: true,
							display: false,
						},
					]);
					yield {
						type: "message",
						message: {
							role: "toolResult",
							toolCallId: "call-1",
							toolName: "test",
							content: [{ type: "text", text: "tool done" }],
							isError: false,
							timestamp: 2,
						},
					};
				}
				yield {
					type: "message",
					message: assistantMessage(`done-${execution}`),
				};
				yield { type: "completed", stopReason: "stop" };
			},
		};
		const contextStrategy = new RecordingContextStrategy();
		const harness = await createHarness({ contextStrategy, runtimeContext, turnEngine: engine });

		await harness.session.send({ message: userMessage("first") });
		const firstConversation = await harness.repository.load("session-1");
		expect(firstConversation.events.map(({ type }) => type)).toEqual([
			"turn.started",
			"message.appended",
			"message.appended",
			"context.appended",
			"message.appended",
			"turn.completed",
		]);
		expect(contextStrategy.inputs[0].map((message) => message.content)).not.toContain("remember this");

		await harness.session.send({ message: userMessage("second") });
		expect(contextStrategy.inputs[1].map((message) => message.content)).toContain("remember this");
	});

	it("starts a normal turn when streaming behavior is supplied while idle", async () => {
		const harness = await createHarness();

		const result = await harness.session.send({ message: userMessage("hello") }, { streamingBehavior: "followUp" });

		expect(result.status).toBe("completed");
		expect(harness.session.pendingMessageCount).toBe(0);
	});

	it("continues from stored context without appending a synthetic user message", async () => {
		const harness = await createHarness();

		await harness.session.send({ message: userMessage("hello") });
		const result = await harness.session.continue();

		expect(result.status).toBe("completed");
		expect((harness.contextStrategy as RecordingContextStrategy).inputs[1].map((message) => message.role)).toEqual([
			"user",
			"assistant",
		]);
		const conversation = await harness.repository.load("session-1");
		expect(conversation.messages.map((message) => message.role)).toEqual(["user", "assistant", "assistant"]);
		expect(conversation.events.filter((event) => event.type === "turn.started")).toHaveLength(2);
	});

	it("fails a turn when the engine omits its terminal event", async () => {
		const engine: TurnEnginePort = {
			async *execute() {
				yield {
					type: "message",
					message: assistantMessage("partial"),
				};
			},
		};
		const harness = await createHarness({ turnEngine: engine });
		const result = await harness.session.send({
			message: userMessage("hello"),
		});

		expect(result).toMatchObject({
			status: "failed",
			error: {
				code: KERNEL_ERROR_CODES.TURN_PROTOCOL,
			},
		});
		const conversation = await harness.repository.load("session-1");
		expect(conversation.events.at(-1)?.type).toBe("turn.failed");
	});

	it("persists a provider assistant error alongside turn.failed", async () => {
		const failure = {
			code: "AI_BILLING_REQUIRED",
			message: "余额不足",
			retryable: false,
			origin: "provider" as const,
			details: { statusCode: 401, provider: "opencode-go", modelId: "deepseek-v4-flash" },
		} as const;
		const engine: TurnEnginePort = {
			async *execute() {
				yield { type: "message", message: assistantMessage("rejected") };
				yield {
					type: "message",
					message: {
						...assistantMessage("rejected"),
						stopReason: "error" as const,
						errorMessage: failure.message,
						failure: {
							code: failure.code,
							message: failure.message,
							retryable: failure.retryable,
							statusCode: failure.details.statusCode,
							provider: failure.details.provider,
							modelId: failure.details.modelId,
						},
					},
				};
				yield { type: "completed", stopReason: "error" };
			},
		};
		const harness = await createHarness({ turnEngine: engine });
		const result = await harness.session.send({ message: userMessage("hello") });

		expect(result).toMatchObject({ status: "failed", error: failure });
		expect((harness.eventSink as CollectingEventSink).events).toContainEqual(
			expect.objectContaining({
				type: "turn.execution_failed",
				error: expect.objectContaining({ origin: "provider" }),
			}),
		);
		const conversation = await harness.repository.load("session-1");
		expect(conversation.messages.filter((message) => message.role === "assistant")).toHaveLength(2);
		expect(conversation.events.at(-2)).toMatchObject({ type: "message.appended", failure });
		expect(conversation.events.at(-1)).toMatchObject({ type: "turn.failed", error: failure });
	});

	it("publishes the provider failure before terminal persistence is attempted", async () => {
		const engine: TurnEnginePort = {
			async *execute() {
				yield {
					type: "message",
					message: {
						...assistantMessage("quota exhausted"),
						stopReason: "error" as const,
						errorMessage: "insufficient quota",
					},
				};
				yield { type: "completed", stopReason: "error" };
			},
		};
		const harness = await createHarness({ turnEngine: engine, failTerminalAppend: true });

		await expect(harness.session.send({ message: userMessage("hello") })).rejects.toMatchObject({
			code: KERNEL_ERROR_CODES.TURN_PERSISTENCE,
		});
		expect((harness.eventSink as CollectingEventSink).events).toContainEqual(
			expect.objectContaining({
				type: "turn.execution_failed",
				error: expect.objectContaining({
					message: "insufficient quota",
					origin: "provider",
					retryable: false,
				}),
			}),
		);
	});

	it("requires an explicit concurrent-input behavior and retains queued input on cancellation", async () => {
		let markStarted: (() => void) | undefined;
		const started = new Promise<void>((resolve) => {
			markStarted = resolve;
		});
		const engine: TurnEnginePort = {
			async *execute(request) {
				markStarted?.();
				await waitForAbort(request.signal);
				yield {
					type: "completed",
					stopReason: "stop",
				};
			},
		};
		const harness = await createHarness({ turnEngine: engine });
		const firstTurn = harness.session.send({
			message: userMessage("first"),
		});
		await started;

		await expect(
			harness.session.send({
				message: userMessage("second"),
			}),
		).rejects.toMatchObject({
			code: KERNEL_ERROR_CODES.SESSION_BUSY,
		});
		await expect(
			harness.session.send(
				{
					message: userMessage("steer"),
				},
				{ streamingBehavior: "steer" },
			),
		).resolves.toEqual({
			status: "queued",
			behavior: "steer",
			pendingCount: 1,
			id: expect.any(String),
		});
		await expect(
			harness.session.send(
				{
					message: userMessage("follow-up"),
				},
				{ streamingBehavior: "followUp" },
			),
		).resolves.toEqual({
			status: "queued",
			behavior: "followUp",
			pendingCount: 2,
			id: expect.any(String),
		});

		await harness.session.cancel("user cancelled");
		const result = await firstTurn;
		expect(result).toMatchObject({
			status: "cancelled",
			reason: "user cancelled",
		});
		expect(harness.session.state).toBe("idle");
		expect(harness.session.pendingMessageCount).toBe(2);
		expect(harness.session.getSteeringMessages().map((message) => message.content)).toEqual(["steer"]);
		expect(harness.session.getFollowUpMessages().map((message) => message.content)).toEqual(["follow-up"]);
		const conversation = await harness.repository.load("session-1");
		expect(conversation.events.at(-1)?.type).toBe("turn.cancelled");
	});

	it("persists the engine's partial assistant message when an active turn is cancelled", async () => {
		let markStarted: (() => void) | undefined;
		const started = new Promise<void>((resolve) => {
			markStarted = resolve;
		});
		const abortedAssistantMessage: AssistantMessage = {
			...assistantMessage("partial"),
			stopReason: "aborted",
		};
		const engine: TurnEnginePort = {
			async *execute(request) {
				yield {
					type: "observation",
					observation: {
						type: "assistant.event",
						modelCallIndex: 0,
						event: {
							type: "text_delta",
							contentIndex: 0,
							delta: "partial",
							partial: abortedAssistantMessage,
						},
						source: "agent",
					},
				};
				markStarted?.();
				await waitForAbort(request.signal).catch(() => undefined);
				yield {
					type: "observation",
					observation: {
						type: "lifecycle",
						phase: "turn_end",
						source: "runtime-core",
					},
				};
				yield { type: "message", message: abortedAssistantMessage };
				yield { type: "completed", stopReason: "aborted" };
			},
		};
		const harness = await createHarness({ turnEngine: engine });
		const turn = harness.session.send({ message: userMessage("hello") });
		await started;

		await harness.session.cancel("user cancelled");
		const result = await turn;

		expect(result).toMatchObject({
			status: "cancelled",
			messages: [abortedAssistantMessage],
		});
		const conversation = await harness.repository.load("session-1");
		expect(conversation.messages).toEqual([userMessage("hello"), abortedAssistantMessage]);
		expect(conversation.events.map(({ type }) => type)).toEqual([
			"turn.started",
			"message.appended",
			"message.appended",
			"turn.cancelled",
		]);
		expect(
			(harness.eventSink as CollectingEventSink).events.some(
				(event) =>
					event.type === "session.observation" &&
					event.observation.type === "lifecycle" &&
					event.observation.phase === "turn_end",
			),
		).toBe(true);
	});

	it("closes an active session by cancelling its turn", async () => {
		let markStarted: (() => void) | undefined;
		const started = new Promise<void>((resolve) => {
			markStarted = resolve;
		});
		const engine: TurnEnginePort = {
			async *execute(request) {
				markStarted?.();
				await waitForAbort(request.signal);
				yield {
					type: "completed",
					stopReason: "stop",
				};
			},
		};
		const harness = await createHarness({ turnEngine: engine });
		const turn = harness.session.send({
			message: userMessage("hello"),
		});
		await started;
		harness.session.followUp({ message: userMessage("discard on close") });

		await harness.session.close();
		const result = await turn;

		expect(result.status).toBe("cancelled");
		expect(harness.session.state).toBe("closed");
		expect(harness.session.pendingMessageCount).toBe(0);
		await expect(
			harness.session.send({
				message: userMessage("after close"),
			}),
		).rejects.toMatchObject({
			code: KERNEL_ERROR_CODES.SESSION_CLOSED,
		});
	});

	it("isolates observer and event sink failures from turn semantics", async () => {
		const contextStrategy = new RecordingContextStrategy();
		const runtimeSnapshot = snapshot(contextStrategy, {
			observers: [
				{
					id: "broken-observer",
					async observe() {
						throw new Error("observer failed");
					},
				},
			],
		});
		const eventSink: EventSink = {
			async publish() {
				throw new Error("sink failed");
			},
		};
		const harness = await createHarness({
			contextStrategy,
			runtimeSnapshot,
			eventSink,
		});

		const result = await harness.session.send({
			message: userMessage("hello"),
		});

		expect(result.status).toBe("completed");
		expect(harness.session.state).toBe("idle");
	});
});

describe("append version conflict recovery", () => {
	it("recovers from a stale state.version by reloading and retrying", async () => {
		// 模拟 turn 进行中后台写入者追加了一条记录，导致 state.version 滞后。
		// append 应在 VERSION_CONFLICT 时重新 load 最新版本并重试，而不是把 turn 放大成 failed。
		const repository = new InMemoryConversationRepository();
		const eventSink = new CollectingEventSink();
		const contextStrategy = new RecordingContextStrategy();
		let injected = false;
		const turnEngine: TurnEnginePort = {
			async *execute(request) {
				if (!injected) {
					injected = true;
					// 在 message.appended 之前偷偷追加一条记录，让 state.version 落后 1。
					const conversation = await repository.load(request.sessionId);
					await repository.append(request.sessionId, conversation.version, [
						{
							type: "context.appended",
							sessionId: request.sessionId,
							turnId: request.turnId,
							record: { type: "stale-context", content: "stale", modelVisible: false },
							timestamp: 1,
						},
					]);
				}
				yield { type: "message", message: assistantMessage("done") };
				yield { type: "completed", stopReason: "stop" };
			},
		};
		const pipeline = new TurnPipeline({
			repository,
			snapshotProvider: new StaticRuntimeSnapshotProvider(snapshot(contextStrategy)),
			turnEngine,
			eventSink,
			clock: new TestClock(),
			idGenerator: new TestIdGenerator(),
		});
		const session = await createAgentSession({ id: "session-1", pipeline });

		const result = await session.send({ message: userMessage("hello") });

		expect(result.status).toBe("completed");
		expect(session.state).toBe("idle");
		const failedEvents = eventSink.events.filter((event) => event.type === "turn.failed");
		expect(failedEvents).toHaveLength(0);
	});
});

function waitForAbort(signal: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal.aborted) {
			reject(abortError());
			return;
		}
		const onAbort = () => {
			signal.removeEventListener("abort", onAbort);
			reject(abortError());
		};
		signal.addEventListener("abort", onAbort, { once: true });
		void resolve;
	});
}

function abortError(): Error {
	const error = new Error("Aborted");
	error.name = "AbortError";
	return error;
}

const TEST_MODEL: Model<Api> = {
	id: "test-model",
	name: "Test Model",
	api: "openai-responses",
	provider: "test",
	baseUrl: "https://example.test",
	reasoning: false,
	input: ["text"],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	contextWindow: 8_000,
	maxTokens: 1_000,
};
