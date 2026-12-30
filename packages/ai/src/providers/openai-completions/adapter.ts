import type { ChatCompletionChunk } from "openai/resources/chat/completions.js";
import { getEnvApiKey } from "../../env-api-keys.js";
import { calculateCost } from "../../models.js";
import {
	AIAbortedError,
	AIError,
	type Api,
	createAssistantMessage as createProtocolAssistantMessage,
} from "../../protocol/index.js";
import {
	EmptyProviderStreamError,
	MalformedToolCallTracker,
	requireProviderCredential,
	TruncatedProviderStreamError,
	validateWirePayload,
} from "../../provider-kit/index.js";
import {
	failLanguageModelStream,
	type LanguageModelAdapter,
	LanguageModelStream,
	type ModelCallRequest,
	type ModelStreamResponse,
} from "../../runtime/language-model-adapter.js";
import { createModelCallMetadata, type ModelCallMetadata } from "../../runtime/model-call-result.js";
import type {
	AssistantMessage,
	Model,
	SimpleStreamOptions,
	StopReason,
	TextContent,
	ThinkingContent,
	ToolCall,
} from "../../types.js";
import { parseStreamingJson, parseToolArgumentsStrict } from "../../utils/json-parse.js";
import { createLinkedAbortSignal } from "../../utils/linked-abort-signal.js";
import { normalizeOpenAISdkError } from "../sdk-connection-errors.js";
import { buildBaseOptions } from "../simple-options.js";
import { type ThinkingTagSegment, ThinkingTagSplitter } from "../thinking-tag-splitter.js";
import type { OpenAICompletionsOptions } from "./options.js";
import { buildOpenAICompletionsParams, createOpenAICompletionsClient } from "./request.js";
import { openAIChatCompletionChunkSchema } from "./response-schema.js";

/**
 * 默认流空闲看门狗：连接已打开但连续 5 分钟没有任何 chunk（含 keep-alive）时，
 * 判定该流已死。长思考模型的 chunk 间隔远低于此值；超限意味着传输层或服务端
 * 挂起，继续等待只会让 UI 停在「正在回复…」永远收不到终态。
 */
const DEFAULT_STREAM_IDLE_TIMEOUT_MS = 5 * 60 * 1000;
/** finish_reason 之后等待尾随 usage chunk / 连接关闭的宽限；超时按正常完成收尾。 */
const POST_FINISH_GRACE_MS = 1_000;

class StreamIdleTimeoutError extends AIError {
	constructor(idleMs: number) {
		super("AI_TIMEOUT", `Provider stream produced no events for ${Math.round(idleMs / 1000)}s`, {
			retryable: true,
			metadata: { reason: "stream_idle_timeout" },
		});
		this.name = "StreamIdleTimeoutError";
	}
}

/**
 * 逐 chunk 重置的空闲看门狗。返回 [迭代器, 解除]；解除必须在流结束后调用，
 * 否则最后一个 chunk 之后仍会挂一个定时器直到超时。
 */
function createStreamIdleWatchdog(
	source: AsyncIterable<ChatCompletionChunk>,
	idleMs: number,
	onTimeout: () => void,
): [AsyncIterable<ChatCompletionChunk>, () => void] {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const arm = (): void => {
		clearTimeout(timer);
		timer = setTimeout(onTimeout, idleMs);
	};
	const disarm = (): void => {
		clearTimeout(timer);
		timer = undefined;
	};
	const innerIterator = source[Symbol.asyncIterator]();
	return [
		{
			[Symbol.asyncIterator]() {
				return {
					next: async () => {
						arm();
						try {
							return await innerIterator.next();
						} catch (error) {
							disarm();
							throw error;
						}
					},
					return: async (value?: unknown) => {
						disarm();
						return innerIterator.return?.(value as never) ?? { done: true, value: undefined };
					},
					throw: async (error?: unknown) => {
						disarm();
						if (innerIterator.throw) return innerIterator.throw(error as never);
						throw error;
					},
				};
			},
		},
		disarm,
	];
}

type PartialToolCall = ToolCall & { partialArgs?: string };
type CompatibleDelta = ChatCompletionChunk.Choice.Delta & {
	reasoning_content?: string;
	reasoning?: string;
	reasoning_text?: string;
	reasoning_details?: Array<{ type?: string; id?: string; data?: string }>;
};

export type OpenAICompatibleModelMapper<TApi extends Api> = (model: Model<TApi>) => Model<"openai-completions">;

export const openAICompletionsAdapter = createOpenAICompatibleAdapter("openai-completions", (model) => model);

export function createOpenAICompatibleAdapter<TApi extends Api>(
	api: TApi,
	mapModel: OpenAICompatibleModelMapper<TApi>,
): LanguageModelAdapter<TApi, OpenAICompletionsOptions> {
	return {
		api,
		capabilities: {
			streaming: true,
			tools: true,
			structuredOutput: false,
			parallelToolCalls: true,
		},
		// Every mapped model keeps its gatewayUrl and reaches createOpenAICompletionsClient.
		honorsGatewayUrl: true,
		async streamSimple(request: ModelCallRequest<TApi, SimpleStreamOptions>) {
			const { model, context, options } = request;
			const apiKey = requireProviderCredential(model, options?.apiKey || getEnvApiKey(model.provider));
			const base = buildBaseOptions(model, options, apiKey);
			return createOpenAICompletionsResponse({
				model: mapModel(model),
				context,
				options: {
					...base,
					reasoningEffort: options?.reasoning,
				},
			});
		},
		async stream(request) {
			return createOpenAICompletionsResponse({
				model: mapModel(request.model),
				context: request.context,
				options: request.options,
			});
		},
	};
}

function createOpenAICompletionsResponse(
	request: ModelCallRequest<"openai-completions", OpenAICompletionsOptions>,
): ModelStreamResponse {
	const stream = new LanguageModelStream();
	let resolveMetadata!: (metadata: ModelCallMetadata) => void;
	const metadata = new Promise<ModelCallMetadata>((resolve) => {
		resolveMetadata = resolve;
	});
	void produceOpenAICompletions(request, stream, resolveMetadata);
	return { events: stream, result: stream.result(), metadata };
}

async function produceOpenAICompletions(
	request: ModelCallRequest<"openai-completions", OpenAICompletionsOptions>,
	stream: LanguageModelStream,
	resolveMetadata: (metadata: ModelCallMetadata) => void,
): Promise<void> {
	const { model, context, options } = request;
	const output = createAssistantMessage(model);
	const requestAbort = createLinkedAbortSignal(options?.signal);
	// 看门狗必须能独立 abort 传输：createLinkedAbortSignal 只从父向子传播，
	// 且没有用户 signal 时 requestAbort.signal 是 undefined，超时将无处可打。
	const watchdogAbort = new AbortController();
	let idleTimedOut = false;
	let rawFinishReason: string | undefined;
	let responseId: string | undefined;
	let systemFingerprint: string | undefined;
	// catch/finally 要读这些变量，声明必须与 try/catch/finally 同级。
	let disarmWatchdog: (() => void) | undefined;
	const idleTimeoutMs =
		options?.streamIdleTimeoutMs === 0 ? undefined : (options?.streamIdleTimeoutMs ?? DEFAULT_STREAM_IDLE_TIMEOUT_MS);
	try {
		const apiKey = requireProviderCredential(model, options?.apiKey || getEnvApiKey(model.provider));
		const client = await createOpenAICompletionsClient(
			model,
			context,
			apiKey,
			options?.headers,
			options?.fetch,
			options?.maxRetries,
			options?.sessionId,
		);
		const params = buildOpenAICompletionsParams(model, context, options);
		options?.onPayload?.(params);
		// AbortSignal.any 在 Node 20+/主流浏览器可用；退化环境（旧 Node）跳过 watchdog。
		const requestSignal =
			requestAbort.signal && typeof AbortSignal.any === "function"
				? AbortSignal.any([requestAbort.signal, watchdogAbort.signal])
				: (requestAbort.signal ?? watchdogAbort.signal);
		const response = await client.chat.completions.create(params, { signal: requestSignal });
		stream.push({ type: "start", partial: output });

		let currentBlock: TextContent | ThinkingContent | PartialToolCall | null = null;
		const blocks = output.content;
		const blockIndex = () => blocks.length - 1;
		const toolCallByIndex = new Map<number, PartialToolCall>();
		const malformedToolCalls = new MalformedToolCallTracker();
		const finishCurrentBlock = (block?: typeof currentBlock) => {
			if (!block) return;
			const contentIndex = blocks.indexOf(block as (typeof blocks)[number]);
			if (block.type === "text") {
				stream.push({ type: "text_end", contentIndex, content: block.text, partial: output });
			} else if (block.type === "thinking") {
				stream.push({ type: "thinking_end", contentIndex, content: block.thinking, partial: output });
			} else {
				const parsed = parseToolArgumentsStrict(block.partialArgs);
				if (parsed.ok) {
					block.arguments = parsed.value;
				} else {
					block.arguments = parseStreamingJson(block.partialArgs);
					malformedToolCalls.record(contentIndex);
				}
				delete block.partialArgs;
				stream.push({ type: "toolcall_end", contentIndex, toolCall: block, partial: output });
			}
		};

		const contentSplitter = new ThinkingTagSplitter();
		const emitContentSegment = (segment: ThinkingTagSegment) => {
			if (segment.kind === "thinking") {
				if (!currentBlock || currentBlock.type !== "thinking") {
					finishCurrentBlock(currentBlock);
					currentBlock = { type: "thinking", thinking: "" };
					blocks.push(currentBlock);
					stream.push({ type: "thinking_start", contentIndex: blockIndex(), partial: output });
				}
				currentBlock.thinking += segment.text;
				stream.push({ type: "thinking_delta", contentIndex: blockIndex(), delta: segment.text, partial: output });
				return;
			}

			if (!currentBlock || currentBlock.type !== "text") {
				finishCurrentBlock(currentBlock);
				currentBlock = { type: "text", text: "" };
				blocks.push(currentBlock);
				stream.push({ type: "text_start", contentIndex: blockIndex(), partial: output });
			}
			currentBlock.text += segment.text;
			stream.push({ type: "text_delta", contentIndex: blockIndex(), delta: segment.text, partial: output });
		};

		let receivedProviderChunk = false;
		let streamSource: AsyncIterable<ChatCompletionChunk> = response;
		if (idleTimeoutMs !== undefined) {
			const watchdog = createStreamIdleWatchdog(response, idleTimeoutMs, () => {
				// 超时后 abort 传输（让底层 socket 快速失败），让 for-await 尽快出循环。
				idleTimedOut = true;
				watchdogAbort.abort(new StreamIdleTimeoutError(idleTimeoutMs));
			});
			streamSource = watchdog[0];
			disarmWatchdog = watchdog[1];
		}
		// 某些中转在 finish_reason 之后不关闭连接，也不发 [DONE]；旧逻辑会一直等到空闲看门狗
		// 超时，再把已完成的回复误判成可重试错误，触发整轮重跑与重复压缩。收到 finish_reason 后
		// 只留一小段宽限给尾随 usage chunk，随后主动结束并按正常完成收尾。
		let finishGraceTimer: ReturnType<typeof setTimeout> | undefined;
		let finishGraceTimedOut = false;
		const scheduleFinishGrace = (): void => {
			if (finishGraceTimer !== undefined) return;
			finishGraceTimer = setTimeout(() => {
				finishGraceTimedOut = true;
				watchdogAbort.abort(new Error("OpenAI-completions stream stayed open after finish_reason"));
			}, POST_FINISH_GRACE_MS);
		};
		try {
			for await (const chunk of streamSource) {
				receivedProviderChunk = true;
				responseId ??= chunk.id;
				systemFingerprint ??= chunk.system_fingerprint ?? undefined;
				validateWirePayload(openAIChatCompletionChunkSchema, chunk, {
					provider: model.provider,
					payloadType: "OpenAI chat completion chunk",
				});
				if (chunk.usage) updateUsage(output, model, chunk);
				const choice = chunk.choices[0];
				if (!choice) continue;
				if (choice.finish_reason) {
					rawFinishReason = choice.finish_reason;
					output.stopReason = mapStopReason(choice.finish_reason);
					scheduleFinishGrace();
				}
				if (!choice.delta) continue;

				if (choice.delta.content) {
					for (const segment of contentSplitter.push(choice.delta.content)) emitContentSegment(segment);
				}

				const delta = choice.delta as CompatibleDelta;
				const reasoningField = findReasoningField(delta);
				if (reasoningField) {
					if (!currentBlock || currentBlock.type !== "thinking") {
						finishCurrentBlock(currentBlock);
						currentBlock = { type: "thinking", thinking: "", thinkingSignature: reasoningField };
						output.content.push(currentBlock);
						stream.push({ type: "thinking_start", contentIndex: blockIndex(), partial: output });
					}
					const reasoningDelta = delta[reasoningField];
					if (currentBlock.type === "thinking" && reasoningDelta) {
						currentBlock.thinking += reasoningDelta;
						stream.push({
							type: "thinking_delta",
							contentIndex: blockIndex(),
							delta: reasoningDelta,
							partial: output,
						});
					}
				}

				if (choice.delta.tool_calls) {
					for (const toolCall of choice.delta.tool_calls) {
						const protocolIndex = typeof toolCall.index === "number" ? toolCall.index : -1;
						let block = protocolIndex >= 0 ? toolCallByIndex.get(protocolIndex) : undefined;
						if (!block) {
							const hasPayload = !!(toolCall.id || toolCall.function?.name || toolCall.function?.arguments);
							if (!hasPayload) continue;
							finishCurrentBlock(currentBlock);
							block = {
								type: "toolCall",
								id: toolCall.id || "",
								name: toolCall.function?.name || "",
								arguments: {},
								partialArgs: "",
							};
							output.content.push(block);
							if (protocolIndex >= 0) toolCallByIndex.set(protocolIndex, block);
							currentBlock = block;
							stream.push({ type: "toolcall_start", contentIndex: blockIndex(), partial: output });
						} else if (currentBlock !== block) {
							finishCurrentBlock(currentBlock);
							currentBlock = block;
						}

						if (toolCall.id) block.id = toolCall.id;
						if (toolCall.function?.name) block.name = toolCall.function.name;
						let argumentsDelta = "";
						if (toolCall.function?.arguments) {
							argumentsDelta = toolCall.function.arguments;
							block.partialArgs = (block.partialArgs ?? "") + argumentsDelta;
							block.arguments = parseStreamingJson(block.partialArgs);
						}
						stream.push({
							type: "toolcall_delta",
							contentIndex: blocks.indexOf(block),
							delta: argumentsDelta,
							partial: output,
						});
					}
				}

				for (const detail of delta.reasoning_details ?? []) {
					if (detail.type === "reasoning.encrypted" && detail.id && detail.data) {
						const matchingToolCall = output.content.find(
							(block) => block.type === "toolCall" && block.id === detail.id,
						);
						if (matchingToolCall?.type === "toolCall") matchingToolCall.thoughtSignature = JSON.stringify(detail);
					}
				}
			}
		} catch (error) {
			if (!finishGraceTimedOut || rawFinishReason === undefined) throw error;
		} finally {
			if (finishGraceTimer !== undefined) clearTimeout(finishGraceTimer);
		}
		if (!receivedProviderChunk) throw new EmptyProviderStreamError();

		for (const segment of contentSplitter.flush()) emitContentSegment(segment);
		finishCurrentBlock(currentBlock);
		if (rawFinishReason === undefined && malformedToolCalls.size > 0) {
			throw new TruncatedProviderStreamError("Stream ended without finish_reason while a tool call was incomplete", {
				provider: model.provider,
				modelId: model.id,
			});
		}
		malformedToolCalls.assertSettled(output, model);
		if (options?.signal?.aborted) throw new AIAbortedError();
		if (output.stopReason === "aborted" || output.stopReason === "error") {
			throw new Error("An unknown error occurred");
		}
		resolveMetadata(
			createModelCallMetadata({ unified: output.stopReason, raw: rawFinishReason }, output.usage, {
				response: responseId ? { responseId } : undefined,
				providerMetadata: {
					openai: {
						...(responseId ? { responseId } : {}),
						...(systemFingerprint ? { systemFingerprint } : {}),
					},
				},
			}),
		);
		stream.push({ type: "done", reason: output.stopReason, message: output });
	} catch (error) {
		// 空闲看门狗超时：SDK 会把内部 abort 包成 APIUserAbortError 抹掉 reason，
		// 因此以 idleTimedOut 标记为准；不能走 signal.aborted 的归类把它当「用户中止」，
		// 否则永远不可重试且 UI 不提示。
		const idleTimeout = idleTimedOut ? new StreamIdleTimeoutError(idleTimeoutMs ?? 0) : undefined;
		const normalized = idleTimeout
			? idleTimeout
			: options?.signal?.aborted
				? new AIAbortedError(undefined, { cause: error })
				: normalizeOpenAISdkError(error, model);
		resolveMetadata({
			finishReason: { unified: normalized.code === "AI_ABORTED" ? "aborted" : "error" },
			response: responseId ? { responseId } : undefined,
		});
		failLanguageModelStream(stream, model, normalized, normalized.code === "AI_ABORTED" ? "aborted" : "error", {
			...output,
			stopReason: normalized.code === "AI_ABORTED" ? "aborted" : "error",
			errorMessage: normalized instanceof Error ? normalized.message : String(normalized),
		});
	} finally {
		disarmWatchdog?.();
		requestAbort.dispose();
	}
}

function createAssistantMessage(model: Model<"openai-completions">): AssistantMessage {
	return createProtocolAssistantMessage({ api: model.api, provider: model.provider, model: model.id });
}

function updateUsage(output: AssistantMessage, model: Model<"openai-completions">, chunk: ChatCompletionChunk): void {
	if (!chunk.usage) return;
	const reportedCachedTokens = chunk.usage.prompt_tokens_details?.cached_tokens;
	const cachedTokens = reportedCachedTokens || 0;
	const input = (chunk.usage.prompt_tokens || 0) - cachedTokens;
	// `completion_tokens_details` 与 `prompt_tokens_details` 一样是"细分"而非"附加"：
	// reasoning_tokens 已经计入 completion_tokens（正如 cached_tokens 已计入
	// prompt_tokens，所以上面是减法）。再加一次会让推理模型的输出量与费用翻倍。
	const outputTokens = chunk.usage.completion_tokens || 0;
	output.usage = {
		input,
		output: outputTokens,
		cacheRead: cachedTokens,
		cacheWrite: 0,
		totalTokens: input + outputTokens + cachedTokens,
		cacheUsageReporting: reportedCachedTokens === undefined ? "unavailable" : "read-only",
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	};
	calculateCost(model, output.usage);
}

function findReasoningField(delta: CompatibleDelta): "reasoning_content" | "reasoning" | "reasoning_text" | null {
	for (const field of ["reasoning_content", "reasoning", "reasoning_text"] as const) {
		if (delta[field]) return field;
	}
	return null;
}

// Compatible endpoints emit vendor-specific finish reasons outside the OpenAI enum; an unknown
// terminal reason must end the turn normally rather than abort it.
function mapStopReason(reason: string | null | undefined): StopReason {
	switch (reason) {
		case "length":
			return "length";
		case "function_call":
		case "tool_calls":
			return "toolUse";
		case "content_filter":
			return "error";
		default:
			return "stop";
	}
}
