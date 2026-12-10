import { type AssistantMessage, LanguageModelStream } from "@astravia/ai";
import { describe, expect, it } from "vitest";
import { runAgentTurn } from "../src/engine/run-agent-turn.js";
import type { AgentTurnRequest } from "../src/engine/types.js";

/**
 * 中断挽救（连带修复）：abort 发生在模型流中途时，provider 会在同一
 * signal 上收尾并以 stopReason=aborted 的部分 assistant 消息 resolve result。
 * 引擎必须在宽限期内把它取回、放进 run 结果的 messages —— 否则已流出的内容
 * 既不发 assistant_message 事件也不落盘，UI 上先显示后被历史重放吞掉。
 */
describe("runAgentTurn abort salvage", () => {
	it("abort 中途取回 stopReason=aborted 的部分回复并计入 messages", async () => {
		const partial = abortedAssistant("部分回复");
		const stream = new LanguageModelStream();
		const controller = new AbortController();

		const run = runAgentTurn({
			messages: [{ role: "user", content: "start", timestamp: 1 }],
			resolveModelCall: async () => ({
				callId: "call-1",
				snapshotId: "snapshot-1",
				response: { events: stream, result: stream.result() },
			}),
			resolveTools: async () => [],
			toolPolicy: { authorize: async () => undefined },
			limits: { maxModelCalls: 10, maxToolCalls: 10, maxRecoveryAttempts: 2, checkpointTimeoutMs: 50 },
			signal: controller.signal,
			observer: (event) => {
				if (event.type === "model_event" && event.event.type === "start") {
					// 模拟用户中断：abort 后 provider 才交回部分消息（真实时序）。
					controller.abort("user interrupted");
					setTimeout(() => {
						stream.push({ type: "done", reason: "aborted", message: partial } as never);
					}, 10);
				}
			},
		} satisfies AgentTurnRequest);

		stream.push({ type: "start", partial } as never);

		const result = await run.result;
		expect(result.status).toBe("aborted");
		const salvaged = result.messages.find((message) => message.role === "assistant");
		expect(salvaged).toBeDefined();
		expect(salvaged && "stopReason" in salvaged ? salvaged.stopReason : undefined).toBe("aborted");
	});

	it("provider abort 时直接 reject（生产路径）：从事件流累积的 partial 挽救部分回复", async () => {
		// 模拟真实 adapter：reducer 持续 mutate 同一个 partial 对象，abort 时 stream.fail()。
		const partial = abortedAssistant("");
		(partial as { stopReason: string }).stopReason = "stop";
		const stream = new LanguageModelStream();
		const controller = new AbortController();

		const run = runAgentTurn({
			messages: [{ role: "user", content: "start", timestamp: 1 }],
			resolveModelCall: async () => ({
				callId: "call-1",
				snapshotId: "snapshot-1",
				response: { events: stream, result: stream.result() },
			}),
			resolveTools: async () => [],
			toolPolicy: { authorize: async () => undefined },
			limits: { maxModelCalls: 10, maxToolCalls: 10, maxRecoveryAttempts: 2, checkpointTimeoutMs: 50 },
			signal: controller.signal,
			observer: (event) => {
				if (event.type === "model_event" && event.event.type === "text_delta") {
					controller.abort("user interrupted");
					// provider 在同一 signal 上中止请求并 reject result——不交回消息。
					setTimeout(() => stream.fail(new Error("aborted by provider")), 0);
				}
			},
		} satisfies AgentTurnRequest);

		stream.push({ type: "start", partial } as never);
		partial.content.push({ type: "text", text: "部分回复" });
		stream.push({ type: "text_delta", partial, contentIndex: 0, delta: "部分回复" } as never);

		const result = await run.result;
		expect(result.status).toBe("aborted");
		const salvaged = result.messages.find((message) => message.role === "assistant");
		expect(salvaged).toBeDefined();
		expect(salvaged && "stopReason" in salvaged ? salvaged.stopReason : undefined).toBe("aborted");
		const text =
			salvaged && Array.isArray(salvaged.content)
				? salvaged.content
						.filter((part): part is { type: "text"; text: string } => part.type === "text")
						.map((part) => part.text)
						.join("")
				: "";
		expect(text).toBe("部分回复");
	});

	it("中断在工具调用参数流式途中时，挽救的消息不带 provider 的流式暂存字段", async () => {
		const partial = abortedAssistant("");
		(partial as { stopReason: string }).stopReason = "stop";
		const stream = new LanguageModelStream();
		const controller = new AbortController();

		const run = runAgentTurn({
			messages: [{ role: "user", content: "start", timestamp: 1 }],
			resolveModelCall: async () => ({
				callId: "call-1",
				snapshotId: "snapshot-1",
				response: { events: stream, result: stream.result() },
			}),
			resolveTools: async () => [],
			toolPolicy: { authorize: async () => undefined },
			limits: { maxModelCalls: 10, maxToolCalls: 10, maxRecoveryAttempts: 2, checkpointTimeoutMs: 50 },
			signal: controller.signal,
			observer: (event) => {
				if (event.type === "model_event" && event.event.type === "toolcall_delta") {
					controller.abort("user interrupted");
					setTimeout(() => stream.fail(new Error("aborted by provider")), 0);
				}
			},
		} satisfies AgentTurnRequest);

		stream.push({ type: "start", partial } as never);
		// openai-completions 的 reducer 在参数收齐前把原始 JSON 挂在 partialArgs 上。
		partial.content.push({
			type: "toolCall",
			id: "call-1",
			name: "bash",
			arguments: { command: "curl" },
			partialArgs: '{"command":"curl',
		} as never);
		stream.push({ type: "toolcall_delta", partial, contentIndex: 0, delta: '{"command":"curl' } as never);

		const result = await run.result;
		const salvaged = result.messages.find((message) => message.role === "assistant");
		const toolCall = salvaged && Array.isArray(salvaged.content) ? salvaged.content[0] : undefined;
		expect(toolCall).toEqual({ type: "toolCall", id: "call-1", name: "bash", arguments: { command: "curl" } });
	});

	it("abort 后不再向 observer 转发事件流中已经积压的 delta", async () => {
		const partial = abortedAssistant("部分回复");
		(partial as { stopReason: string }).stopReason = "stop";
		const stream = new LanguageModelStream();
		const controller = new AbortController();
		const observedDeltas: string[] = [];

		const run = runAgentTurn({
			messages: [{ role: "user", content: "start", timestamp: 1 }],
			resolveModelCall: async () => ({
				callId: "call-1",
				snapshotId: "snapshot-1",
				response: { events: stream, result: stream.result() },
			}),
			resolveTools: async () => [],
			toolPolicy: { authorize: async () => undefined },
			limits: { maxModelCalls: 10, maxToolCalls: 10, maxRecoveryAttempts: 2, checkpointTimeoutMs: 50 },
			signal: controller.signal,
			observer: (event) => {
				if (event.type !== "model_event" || event.event.type !== "text_delta") return;
				observedDeltas.push(event.event.delta);
				if (event.event.delta === "first") controller.abort("user interrupted");
			},
		} satisfies AgentTurnRequest);

		stream.push({ type: "start", partial } as never);
		stream.push({ type: "text_delta", partial, contentIndex: 0, delta: "first" } as never);
		stream.push({ type: "text_delta", partial, contentIndex: 0, delta: "queued-after-abort" } as never);
		stream.fail(new Error("aborted by provider"));

		await run.result;
		await Promise.resolve();
		expect(observedDeltas).toEqual(["first"]);
	});

	it("provider 宽限期内不 resolve 时按原语义终止（不产生 assistant 消息）", async () => {
		const stream = new LanguageModelStream();
		const controller = new AbortController();

		const run = runAgentTurn({
			messages: [{ role: "user", content: "start", timestamp: 1 }],
			resolveModelCall: async () => ({
				callId: "call-1",
				snapshotId: "snapshot-1",
				response: { events: stream, result: stream.result() },
			}),
			resolveTools: async () => [],
			toolPolicy: { authorize: async () => undefined },
			limits: { maxModelCalls: 10, maxToolCalls: 10, maxRecoveryAttempts: 2, checkpointTimeoutMs: 50 },
			signal: controller.signal,
			observer: (event) => {
				if (event.type === "model_event" && event.event.type === "start") {
					controller.abort("user interrupted");
					// provider 永不收尾：宽限超时后放弃挽救。
				}
			},
		} satisfies AgentTurnRequest);

		stream.push({ type: "start", partial: abortedAssistant("") } as never);

		const result = await run.result;
		expect(result.status).toBe("aborted");
		expect(result.messages.some((message) => message.role === "assistant")).toBe(false);
	}, 10_000);
});

function abortedAssistant(text: string): AssistantMessage {
	return {
		role: "assistant",
		content: text ? [{ type: "text", text }] : [],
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
		stopReason: "aborted",
		timestamp: 1,
	} as AssistantMessage;
}
