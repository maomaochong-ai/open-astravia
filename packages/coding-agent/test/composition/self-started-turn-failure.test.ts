import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Api, type AssistantMessage, type AssistantMessageEvent, EventStream, type Model } from "@astravia/ai";
import { RuntimeHost, type SessionEvent } from "@astravia/runtime-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CodingAgentRuntimeModelSource } from "../../src/public-api/host-services.js";
import { createCodingAgentRuntimeComposition } from "../fixtures/conversation-persistence.js";

/**
 * maomaochong-ai/open-astravia#144：Session 自行启动的轮次（立即发送、继续发送、压缩后接力、后台续跑）
 * 不经过 turnControl.prompt。它们失败后同样必须终结，否则宿主的运行列表永远留着这条会话，
 * 输入栏一直显示停止按钮，而 kernel 早已空闲，停止也清不掉。
 */
describe("自启轮次失败后的终结", () => {
	const cleanups: Array<() => Promise<unknown>> = [];

	afterEach(async () => {
		for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
	});

	it.each([{ automaticRetry: true }, { automaticRetry: false }])(
		"立即发送的消息遇到不可重试的断流后，会话回到空闲并可继续对话（自动重试：$automaticRetry）",
		async ({ automaticRetry }) => {
			const fixture = await createFixture(["hang", "fatal", "ok"], { automaticRetry });
			const queuedId = await fixture.startAndQueue();

			await expect(fixture.host.sendQueuedMessageNow(SESSION_ID, queuedId)).resolves.toBe("started");

			await fixture.waitForTurnFailures(1);
			await fixture.expectIdle();
			expect(fixture.runningReasons.at(-1)).toBe("error");
			await fixture.host.prompt(SESSION_ID, { text: "继续" });
			expect(fixture.modelCalls()).toBe(3);
			await fixture.expectIdle();
		},
	);

	it("停止后点继续发送，恢复的消息失败后会话回到空闲", async () => {
		const fixture = await createFixture(["hang", "fatal"]);
		await fixture.startAndQueue();
		await fixture.host.abort(SESSION_ID);

		await fixture.host.resumeQueue(SESSION_ID);

		await fixture.waitForTurnFailures(1);
		await fixture.expectIdle();
	});

	it("后台通知唤醒的续跑失败后会话回到空闲", async () => {
		const fixture = await createFixture(["fatal"]);

		await fixture.notify("后台任务结束");

		await fixture.waitForTurnFailures(1);
		await fixture.expectIdle();
	});

	it("立即发送的消息遇到可重试错误时与普通发送一样自动重试", async () => {
		const fixture = await createFixture(["hang", "flaky", "ok"]);
		const queuedId = await fixture.startAndQueue();

		await fixture.host.sendQueuedMessageNow(SESSION_ID, queuedId);

		await vi.waitFor(() => expect(fixture.eventTypes()).toContain("retry.end"));
		expect(fixture.modelCalls()).toBe(3);
		expect(fixture.eventTypes()).not.toContain("error");
		await fixture.expectIdle();
	});

	it("上一轮还在等待自动重试时立即发送：旧轮先终结，迟到的重试不会清掉新一轮的运行标记", async () => {
		const fixture = await createFixture(["hang-then-flaky", "hang"], { retryDelayMs: 50 });
		const queuedId = await fixture.startAndQueue();
		fixture.failHangingCall();
		await fixture.retryScheduled;

		await fixture.host.sendQueuedMessageNow(SESSION_ID, queuedId);
		await vi.waitFor(() => expect(fixture.modelCalls()).toBe(2));
		await fixture.firstPrompt();

		expect(fixture.eventTypes().filter((type) => type === "agent_end")).toHaveLength(1);
		expect(fixture.eventTypes().lastIndexOf("agent_start")).toBeGreaterThan(
			fixture.eventTypes().lastIndexOf("agent_end"),
		);
		expect(fixture.host.getRunningSessionPaths()).toHaveLength(1);
		expect(fixture.host.getState(SESSION_ID).isStreaming).toBe(true);

		await fixture.host.abort(SESSION_ID);
		await fixture.expectIdle();
	});

	it("上一轮还在等待自动重试时直接发新消息（显式发送，同一竞态）：新一轮取代旧轮，运行标记一直保留到它结束", async () => {
		const fixture = await createFixture(["flaky", "hang"], { retryDelayMs: 50 });
		const first = fixture.host.prompt(SESSION_ID, { text: "A" });
		await fixture.retryScheduled;

		const second = fixture.host.prompt(SESSION_ID, { text: "C", streamingBehavior: "followUp" });
		await vi.waitFor(() => expect(fixture.modelCalls()).toBe(2));
		await first;

		expect(fixture.host.getState(SESSION_ID).isStreaming).toBe(true);
		expect(fixture.host.getRunningSessionPaths()).toHaveLength(1);
		expect(fixture.eventTypes().filter((type) => type === "error")).toHaveLength(1);

		fixture.completeHangingCall();
		await second;
		expect(fixture.modelCalls()).toBe(2);
		await fixture.expectIdle();
	});

	it("重试的回合已经开始时发新消息：消息排队，不打断重试", async () => {
		const fixture = await createFixture(["flaky", "hang", "ok"]);
		const first = fixture.host.prompt(SESSION_ID, { text: "A" });
		await vi.waitFor(() => expect(fixture.modelCalls()).toBe(2));

		await expect(
			fixture.host.prompt(SESSION_ID, { text: "C", streamingBehavior: "followUp" }),
		).resolves.toMatchObject({ status: "queued" });
		fixture.completeHangingCall();
		await first;

		expect(fixture.eventTypes()).toContain("retry.end");
		expect(fixture.eventTypes()).not.toContain("error");
		expect(fixture.modelCalls()).toBe(3);
		await fixture.expectIdle();
	});

	it("自启轮次等待自动重试时点停止，会话空闲且压着的后台通知不会再开新一轮", async () => {
		const fixture = await createFixture(["flaky", "ok"], { retryDelayMs: 60_000 });
		const first = fixture.notify("第一条");
		await fixture.retryScheduled;
		const second = fixture.notify("第二条").then(
			() => "delivered",
			() => "cancelled",
		);

		await fixture.host.abort(SESSION_ID);

		await first;
		expect(await second).toBe("cancelled");
		expect(fixture.modelCalls()).toBe(1);
		await fixture.expectIdle();
	});

	type ModelCall = "hang" | "hang-then-flaky" | "fatal" | "flaky" | "ok";

	async function createFixture(
		script: readonly ModelCall[],
		options: { readonly automaticRetry?: boolean; readonly retryDelayMs?: number } = {},
	) {
		const directory = await mkdtemp(join(tmpdir(), "self-started-turn-"));
		cleanups.push(() => rm(directory, { recursive: true, force: true }));
		let modelCalls = 0;
		let hanging: ScriptedStream | undefined;
		const composition = await createCodingAgentRuntimeComposition({
			conversationDir: directory,
			cwd: directory,
			modelRegistry: modelRegistry(),
			initialModel: MODEL,
			initialThinkingLevel: "off",
			enableSubagents: false,
			activation: { mode: "explicit", toolNames: [] },
			runtimeHostRetrySettings: {
				getRetrySettings: () => ({
					enabled: options.automaticRetry ?? true,
					maxRetries: 3,
					baseDelayMs: options.retryDelayMs ?? 0,
				}),
				setRetryEnabled: () => {},
			},
			streamFn: (_model, _context, streamOptions) => {
				const call = script[modelCalls];
				modelCalls += 1;
				if (!call) throw new Error("Unexpected model call");
				const stream = new ScriptedStream();
				if (call === "hang" || call === "hang-then-flaky") {
					hanging = stream;
					streamOptions?.signal?.addEventListener("abort", () =>
						stream.push({ type: "error", reason: "aborted", error: assistantMessage("", "aborted") }),
					);
				} else if (call === "ok") {
					queueMicrotask(() =>
						stream.push({ type: "done", reason: "stop", message: assistantMessage("ok", "stop") }),
					);
				} else {
					queueMicrotask(() => stream.push(transportError(call === "flaky")));
				}
				return stream;
			},
		});
		cleanups.push(() => composition.dispose());
		const host = new RuntimeHost({
			sessionBackend: composition.runtimeHostBackend,
			getDefaultExecutionMode: () => "full-access",
		});
		cleanups.push(() => host.close());
		const runningReasons: Array<string | undefined> = [];
		host.onRunningChanged((_path, running, _sessionId, reason) => {
			if (!running) runningReasons.push(reason);
		});
		await host.createSession({
			agent: {
				id: composition.agentRuntime.agentId,
				sessionConfiguration: { sessionId: SESSION_ID, includeAgentSkills: false },
			},
			sessionId: SESSION_ID,
		});
		const events: SessionEvent[] = [];
		let markRetryScheduled = () => {};
		const retryScheduled = new Promise<void>((resolve) => {
			markRetryScheduled = resolve;
		});
		host.subscribe(SESSION_ID, (event) => {
			// 助手流里的 error 片段只描述单次模型调用，不代表回合终结。
			if (event.channel !== "assistant") events.push(event);
			if (event.type === "retry.start") markRetryScheduled();
		});
		const eventTypes = () =>
			events.map((event) => (event.type === "session.lifecycle" ? event.phase : event.type) as string);
		let firstPrompt: Promise<unknown> = Promise.resolve();

		return {
			host,
			runningReasons,
			eventTypes,
			retryScheduled,
			modelCalls: () => modelCalls,
			firstPrompt: () => firstPrompt,
			failHangingCall: () => hanging?.push(transportError(true)),
			completeHangingCall: () =>
				hanging?.push({ type: "done", reason: "stop", message: assistantMessage("ok", "stop") }),
			notify: (content: string) =>
				host
					.getSessionView(SESSION_ID)
					.deliverContext([{ type: "notice", content, modelVisible: true, timestamp: 1 }], "triggerTurn"),
			/** 消息 A 保持生成中，消息 B 进入排队；返回 B 的条目 id。 */
			startAndQueue: async () => {
				firstPrompt = host.prompt(SESSION_ID, { text: "A" });
				await vi.waitFor(() => expect(modelCalls).toBe(1));
				await host.prompt(SESSION_ID, { text: "B", streamingBehavior: "followUp" });
				const entry = host.getQueueState(SESSION_ID).entries[0];
				if (!entry) throw new Error("Expected a queued message");
				return entry.id;
			},
			waitForTurnFailures: (count: number) =>
				vi.waitFor(() =>
					expect(eventTypes().filter((type) => type === "conversation.turn.failed")).toHaveLength(count),
				),
			expectIdle: async () => {
				await vi.waitFor(() => expect(host.getRunningSessionPaths()).toEqual([]));
				expect(host.getState(SESSION_ID).isStreaming).toBe(false);
			},
		};
	}
});

const SESSION_ID = "self-started-turn";

const MODEL: Model<Api> = {
	id: "scripted-model",
	name: "Scripted Model",
	api: "openai-responses",
	provider: "test",
	baseUrl: "https://example.test",
	reasoning: true,
	input: ["text"],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	contextWindow: 8_000,
	maxTokens: 1_000,
};

class ScriptedStream extends EventStream<AssistantMessageEvent, AssistantMessage> {
	constructor() {
		super(
			(event) => event.type === "done" || event.type === "error",
			(event) => {
				if (event.type === "done") return event.message;
				if (event.type === "error") return event.error;
				throw new Error("Unexpected assistant event");
			},
		);
	}
}

function transportError(retryable: boolean): AssistantMessageEvent {
	const message = "net::ERR_HTTP2_PING_FAILED";
	return {
		type: "error",
		reason: "error",
		error: { ...assistantMessage("", "error"), errorMessage: message },
		failure: { code: "AI_TRANSPORT_FAILED", message, retryable },
	};
}

function assistantMessage(text: string, stopReason: AssistantMessage["stopReason"]): AssistantMessage {
	return {
		role: "assistant",
		content: text ? [{ type: "text", text }] : [],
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
