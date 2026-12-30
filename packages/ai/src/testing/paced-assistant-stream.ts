import type { Api, AssistantMessage, Model, ToolCall } from "../types.js";
import { AssistantMessageEventStream } from "../utils/event-stream.js";

export interface PacedAssistantTurn {
	readonly text?: string;
	readonly toolCalls?: readonly Omit<ToolCall, "type">[];
	/** 这一轮回复的花费（美元），默认 0。 */
	readonly costTotal?: number;
}

export interface PacedStreamTiming {
	/** 首个事件前的等待，模拟首 token 延迟。 */
	readonly firstEventMs: number;
	/** 文本与工具参数的输出速度。 */
	readonly charsPerSecond: number;
	/** 每个 delta 事件携带的字符数。 */
	readonly chunkChars: number;
}

/**
 * 按真实节奏流式输出的模型回复，供压测与时序相关的测试使用。
 * 与真实 provider 一样只维护一个 partial 对象并原地更新，事件之间用定时器隔开。
 */
export function createPacedAssistantStream(
	model: Model<Api>,
	turn: PacedAssistantTurn,
	timing: PacedStreamTiming,
	signal?: AbortSignal,
): AssistantMessageEventStream {
	const stream = new AssistantMessageEventStream();
	const toolCalls = turn.toolCalls ?? [];
	const partial: AssistantMessage = {
		role: "assistant",
		content: [],
		api: model.api,
		provider: model.provider,
		model: model.id,
		usage: {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 0,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: turn.costTotal ?? 0 },
		},
		stopReason: toolCalls.length > 0 ? "toolUse" : "stop",
		timestamp: Date.now(),
	};
	const steps = planSteps(partial, turn, toolCalls, timing.chunkChars);
	const chunkDelayMs = (timing.chunkChars / timing.charsPerSecond) * 1000;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let index = 0;

	const onAbort = () => {
		if (timer) clearTimeout(timer);
		partial.stopReason = "aborted";
		stream.push({ type: "error", reason: "aborted", error: partial });
	};
	if (signal?.aborted) {
		queueMicrotask(onAbort);
		return stream;
	}
	signal?.addEventListener("abort", onAbort, { once: true });

	const next = () => {
		const step = steps[index++];
		if (!step) return;
		step.run(stream);
		if (index >= steps.length) {
			signal?.removeEventListener("abort", onAbort);
			return;
		}
		timer = setTimeout(next, step.delta ? chunkDelayMs : 0);
	};
	timer = setTimeout(next, timing.firstEventMs);
	return stream;
}

interface Step {
	readonly delta: boolean;
	run(stream: AssistantMessageEventStream): void;
}

function planSteps(
	partial: AssistantMessage,
	turn: PacedAssistantTurn,
	toolCalls: readonly Omit<ToolCall, "type">[],
	chunkChars: number,
): Step[] {
	const steps: Step[] = [{ delta: false, run: (s) => s.push({ type: "start", partial }) }];
	if (turn.text) {
		const text = turn.text;
		const contentIndex = partial.content.length;
		const block = { type: "text" as const, text: "" };
		steps.push({
			delta: false,
			run: (s) => {
				partial.content.push(block);
				s.push({ type: "text_start", contentIndex, partial });
			},
		});
		for (const chunk of chunks(text, chunkChars)) {
			steps.push({
				delta: true,
				run: (s) => {
					block.text += chunk;
					s.push({ type: "text_delta", contentIndex, delta: chunk, partial });
				},
			});
		}
		steps.push({ delta: false, run: (s) => s.push({ type: "text_end", contentIndex, content: text, partial }) });
	}
	toolCalls.forEach((call, offset) => {
		const contentIndex = (turn.text ? 1 : 0) + offset;
		const toolCall: ToolCall = { type: "toolCall", id: call.id, name: call.name, arguments: {} };
		steps.push({
			delta: false,
			run: (s) => {
				partial.content.push(toolCall);
				s.push({ type: "toolcall_start", contentIndex, partial });
			},
		});
		for (const chunk of chunks(JSON.stringify(call.arguments), chunkChars)) {
			steps.push({
				delta: true,
				run: (s) => s.push({ type: "toolcall_delta", contentIndex, delta: chunk, partial }),
			});
		}
		steps.push({
			delta: false,
			run: (s) => {
				toolCall.arguments = call.arguments;
				s.push({ type: "toolcall_end", contentIndex, toolCall, partial });
			},
		});
	});
	steps.push({
		delta: false,
		run: (s) => {
			const reason = partial.stopReason === "toolUse" ? "toolUse" : "stop";
			s.push({ type: "done", reason, message: partial });
		},
	});
	return steps;
}

function chunks(text: string, size: number): string[] {
	const out: string[] = [];
	for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
	return out;
}
