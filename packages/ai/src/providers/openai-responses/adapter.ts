import { getEnvApiKey } from "../../env-api-keys.js";
import {
	AIAbortedError,
	AIStreamProtocolError,
	type Api,
	type AssistantMessage,
	createAssistantMessage as createProtocolAssistantMessage,
} from "../../protocol/index.js";
import { normalizeProviderError, requireProviderCredential } from "../../provider-kit/index.js";
import {
	failLanguageModelStream,
	type LanguageModelAdapter,
	LanguageModelStream,
	type ModelCallRequest,
	type ModelStreamResponse,
} from "../../runtime/language-model-adapter.js";
import { createModelCallMetadataFromMessage } from "../../runtime/model-call-result.js";
import type { Context, Model, StreamOptions } from "../../types.js";
import { normalizeOpenAISdkError } from "../sdk-connection-errors.js";
import type { ResponsesEventSink } from "./events.js";
import { processResponsesStream } from "./events.js";
import type { OpenAIResponsesOptions } from "./options.js";
import {
	applyServiceTierPricing,
	buildOpenAIResponsesParams,
	createOpenAIResponsesClient,
	resolveOpenAIResponsesHeaders,
} from "./request.js";
import { acquireResponsesWebSocket, readResponsesWebSocketEvents, resolveResponsesWebSocketUrl } from "./websocket.js";

export interface ResponsesAdapterExecutionContext<
	TApi extends Api = Api,
	TOptions extends StreamOptions = StreamOptions,
> {
	readonly request: ModelCallRequest<TApi, TOptions>;
	readonly output: AssistantMessage;
	readonly stream: ResponsesEventSink;
	readonly signal: AbortSignal | undefined;
	start(): void;
}

function buildWebSocketHeaders(
	model: Model<"openai-responses">,
	context: Context,
	apiKey: string,
	options?: OpenAIResponsesOptions,
): Record<string, string> {
	return { ...resolveOpenAIResponsesHeaders(model, context, options), Authorization: `Bearer ${apiKey}` };
}

export type ResponsesAdapterExecutor<TApi extends Api, TOptions extends StreamOptions> = (
	context: ResponsesAdapterExecutionContext<TApi, TOptions>,
) => Promise<void>;

const openAIResponsesExecutorAdapter = createResponsesAdapter<"openai-responses", OpenAIResponsesOptions>(
	"openai-responses",
	async ({ request, output, stream, signal, start }) => {
		const { model, context, options } = request;
		const apiKey = requireProviderCredential(
			model,
			options?.apiKey || getEnvApiKey(model.provider),
			"OpenAI API key is required. Set OPENAI_API_KEY environment variable or pass it as an argument.",
		);
		const params = buildOpenAIResponsesParams(model, context, options);
		options?.onPayload?.(params);
		const streamOptions = {
			serviceTier: options?.serviceTier,
			applyServiceTierPricing,
		};

		const transport = options?.transport ?? "sse";
		if (transport !== "sse") {
			let webSocketStarted = false;
			try {
				const { socket, release } = await acquireResponsesWebSocket(
					resolveResponsesWebSocketUrl(model.gatewayUrl || model.baseUrl),
					buildWebSocketHeaders(model, context, apiKey, options),
					options?.sessionId,
					signal,
				);
				let keepConnection = true;
				try {
					socket.send(JSON.stringify({ type: "response.create", ...params }));
					webSocketStarted = true;
					start();
					await processResponsesStream(
						readResponsesWebSocketEvents(socket, model.provider, signal),
						output,
						stream,
						model,
						streamOptions,
					);
					if (signal?.aborted) keepConnection = false;
				} catch (error) {
					keepConnection = false;
					throw error;
				} finally {
					release({ keep: keepConnection });
				}
				return;
			} catch (error) {
				// auto：WS 未开始产出前失败则回退 SSE；已开始或显式 websocket 时如实抛出。
				if (transport === "websocket" || webSocketStarted) throw error;
			}
		}

		const client = await createOpenAIResponsesClient(model, context, apiKey, options);
		const providerStream = await client.responses.create(params, signal ? { signal } : undefined);
		start();
		await processResponsesStream(providerStream, output, stream, model, streamOptions);
	},
	normalizeOpenAISdkError,
);

/** Azure and Codex reuse `createResponsesAdapter` with executors that build the endpoint from `baseUrl` alone. */
export const openAIResponsesAdapter: LanguageModelAdapter<"openai-responses", OpenAIResponsesOptions> = {
	...openAIResponsesExecutorAdapter,
	honorsGatewayUrl: true,
};

export function createResponsesAdapter<TApi extends Api, TOptions extends StreamOptions>(
	api: TApi,
	execute: ResponsesAdapterExecutor<TApi, TOptions>,
	normalizeError: typeof normalizeProviderError = normalizeProviderError,
): LanguageModelAdapter<TApi, TOptions> {
	return {
		api,
		capabilities: {
			streaming: true,
			tools: true,
			structuredOutput: true,
			reasoning: true,
			parallelToolCalls: true,
		},
		async stream(request) {
			return createResponsesModelStream(request, execute, normalizeError);
		},
	};
}

function createResponsesModelStream<TApi extends Api, TOptions extends StreamOptions>(
	request: ModelCallRequest<TApi, TOptions>,
	execute: ResponsesAdapterExecutor<TApi, TOptions>,
	normalizeError: typeof normalizeProviderError,
): ModelStreamResponse {
	const stream = new LanguageModelStream();
	void produceResponses(request, execute, stream, normalizeError);
	const result = stream.result();
	return { events: stream, result, metadata: result.then(createModelCallMetadataFromMessage, () => ({})) };
}

async function produceResponses<TApi extends Api, TOptions extends StreamOptions>(
	request: ModelCallRequest<TApi, TOptions>,
	execute: ResponsesAdapterExecutor<TApi, TOptions>,
	stream: LanguageModelStream,
	normalizeError: typeof normalizeProviderError,
): Promise<void> {
	const { model, options } = request;
	const output = createAssistantMessage(model);
	const signal = options?.signal;
	let started = false;
	try {
		if (signal?.aborted) throw new AIAbortedError();
		await execute({
			request,
			output,
			stream,
			signal,
			start() {
				if (started) return;
				started = true;
				stream.push({ type: "start", partial: output });
			},
		});
		if (signal?.aborted) throw new AIAbortedError();
		if (!started) throw new AIStreamProtocolError("Provider stream started without publishing its lifecycle start");
		if (output.stopReason === "error" || output.stopReason === "aborted") {
			throw new Error("Provider returned a failed response status");
		}
		stream.push({ type: "done", reason: output.stopReason, message: output });
	} catch (error) {
		const normalizedError = signal?.aborted
			? new AIAbortedError(undefined, { provider: model.provider, modelId: model.id, cause: error })
			: normalizeError(error, model);
		failLanguageModelStream(
			stream,
			model,
			normalizedError,
			normalizedError.code === "AI_ABORTED" ? "aborted" : "error",
			{
				...output,
				stopReason: normalizedError.code === "AI_ABORTED" ? "aborted" : "error",
				errorMessage: normalizedError.message,
			},
		);
	}
}

function createAssistantMessage<TApi extends Api>(model: Model<TApi>): AssistantMessage {
	return createProtocolAssistantMessage({ api: model.api, provider: model.provider, model: model.id });
}
