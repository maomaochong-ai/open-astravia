import {
	type Api,
	type AssistantMessage,
	completeSimple,
	getAIErrorDetails,
	type ImageContent,
	isAIError,
	type Message,
	type Model,
	type SimpleStreamOptions,
	streamSimple,
	type Tool,
	type ToolCall,
	type Usage,
} from "@astravia/ai";
import { bindCapability, type CapabilityRegistry } from "@astravia/capability-runtime";
import {
	type AiChatInput,
	type AiChatMessage,
	type AiCompleteEvent,
	type AiCompleteInput,
	CAPABILITY_ERROR_CODES,
	CapabilityError,
	type Disposable,
	DOMAIN_AI_CAPABILITIES,
} from "@astravia-org/capability-sdk";
import { getOrCreateSharedModelRuntime } from "../agent-runtime/host-services.js";
import { getDesktopModelSettingsService } from "../models/model-settings-host.js";
import { AiModelConfigurationError } from "./ai-model-failure.js";

const DOMAIN_AI_PROVIDER_OWNER = "astravia.domain.ai";

function assertNotAborted(signal: AbortSignal): void {
	if (signal.aborted) {
		throw new CapabilityError(CAPABILITY_ERROR_CODES.ABORTED, "Capability invocation was aborted");
	}
}

function toModelKey(provider: string, modelId: string): string {
	return `${provider}/${modelId}`;
}

/** Zero usage for assistant turns replayed from a caller-held transcript. */
function emptyUsage(): Usage {
	return {
		input: 0,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: 0,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	};
}

/**
 * Rebuild provider-shaped messages from the caller-held chat transcript. Assistant turns
 * are synthesized against the currently selected model: the transport only needs role,
 * text and tool-call linkage to continue the conversation.
 */
function toProviderMessages(messages: readonly AiChatMessage[], model: Model<Api>): Message[] {
	const timestamp = Date.now();
	return messages.map((message): Message => {
		if (message.role === "user") {
			return { role: "user", content: message.content, timestamp };
		}
		if (message.role === "assistant") {
			const toolCalls: ToolCall[] = (message.toolCalls ?? []).map((call) => ({
				type: "toolCall",
				id: call.id,
				name: call.name,
				arguments: call.arguments,
			}));
			return {
				role: "assistant",
				content: [
					...(message.content.length > 0 ? [{ type: "text" as const, text: message.content }] : []),
					...toolCalls,
				],
				api: model.api,
				provider: model.provider,
				model: model.id,
				usage: emptyUsage(),
				stopReason: toolCalls.length > 0 ? "toolUse" : "stop",
				timestamp,
			};
		}
		return {
			role: "toolResult",
			toolCallId: message.toolCallId,
			toolName: message.toolName,
			content: [{ type: "text", text: message.content }],
			isError: message.isError === true,
			timestamp,
		};
	});
}

interface ResolvedAiModel {
	modelKey: string;
	model: Model<Api>;
	apiKey: string;
}

function parseImageDataUrl(value: string): ImageContent {
	const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\r\n]+)$/i.exec(value.trim());
	if (!match || !match[2]) {
		throw new CapabilityError(
			CAPABILITY_ERROR_CODES.INVALID_INPUT,
			"AI image input must be a base64 png, jpeg or webp data URL",
		);
	}
	return { type: "image", mimeType: match[1]!.toLowerCase(), data: match[2].replace(/[\r\n]/g, "") };
}

async function resolveRequestedModel(
	requestedModelKey: string | undefined,
	options: { readonly requiresImage?: boolean } = {},
): Promise<ResolvedAiModel> {
	const models = getDesktopModelSettingsService();
	const modelRegistry = getOrCreateSharedModelRuntime();
	const modelKey = requestedModelKey ?? (await models.list()).defaultModel;
	if (!modelKey) {
		throw new AiModelConfigurationError(CAPABILITY_ERROR_CODES.NOT_FOUND, "No default AI model is configured", {
			code: "model-not-configured",
		});
	}
	const matches = (entry: Model<Api>): boolean =>
		entry.input.includes("text") &&
		(!options.requiresImage || entry.input.includes("image")) &&
		toModelKey(entry.provider, entry.id) === modelKey;
	const model = modelRegistry.getAvailable().find(matches);
	// 没有凭据的内置服务商不在可用列表里；先分清是缺凭据还是模型没了，用户要去的地方不同。
	const known = model ?? modelRegistry.getAll().find(matches);
	if (!known) {
		throw new AiModelConfigurationError(CAPABILITY_ERROR_CODES.NOT_FOUND, `AI model is not available: ${modelKey}`, {
			code: "model-unavailable",
			modelKey,
		});
	}
	const apiKey = model && (await modelRegistry.getApiKey(model));
	if (!model || !apiKey) {
		throw new AiModelConfigurationError(
			CAPABILITY_ERROR_CODES.PROVIDER_FAILED,
			`AI model credentials are unavailable: ${modelKey}`,
			{ code: "credentials-missing", modelKey, provider: known.provider },
		);
	}
	return { modelKey, model, apiKey };
}

function toSimpleStreamOptions(
	input: Pick<AiChatInput | AiCompleteInput, "temperature" | "maxTokens" | "reasoning">,
	model: Model<Api>,
	apiKey: string,
	signal: AbortSignal,
): SimpleStreamOptions {
	return {
		apiKey,
		signal,
		...(input.temperature === undefined ? {} : { temperature: input.temperature }),
		...(input.maxTokens === undefined
			? {}
			: { maxTokens: model.maxTokens === undefined ? input.maxTokens : Math.min(input.maxTokens, model.maxTokens) }),
		...(input.reasoning === undefined || !model.reasoning ? {} : { reasoning: input.reasoning }),
	};
}

async function runCompletion(
	model: Model<Api>,
	context: Parameters<typeof completeSimple>[1],
	options: SimpleStreamOptions,
	emit?: (event: AiCompleteEvent) => void,
): Promise<AssistantMessage> {
	try {
		if (emit === undefined) return await completeSimple(model, context, options);
		const stream = streamSimple(model, context, options);
		for await (const event of stream) {
			if (event.type === "text_delta" && event.delta.length > 0) {
				emit({ type: "text_delta", delta: event.delta });
			}
		}
		return await stream.result();
	} catch (error) {
		if (!isAIError(error)) throw error;
		const details = getAIErrorDetails(error);
		throw new CapabilityError(
			CAPABILITY_ERROR_CODES.PROVIDER_FAILED,
			details.message,
			{ cause: error },
			{ ...details },
		);
	}
}

function assertSuccessfulStop(
	response: AssistantMessage,
	allowed: readonly ("stop" | "length" | "toolUse")[],
): asserts response is AssistantMessage & { stopReason: "stop" | "length" | "toolUse" } {
	if ((allowed as readonly string[]).includes(response.stopReason)) return;
	throw new CapabilityError(
		response.stopReason === "aborted" ? CAPABILITY_ERROR_CODES.ABORTED : CAPABILITY_ERROR_CODES.PROVIDER_FAILED,
		response.errorMessage ?? `AI completion stopped with reason: ${response.stopReason}`,
		undefined,
		response.failure === undefined ? undefined : { ...response.failure },
	);
}

function textOf(response: AssistantMessage): string {
	return response.content
		.filter((content) => content.type === "text")
		.map((content) => content.text)
		.join("");
}

function usageOf(response: AssistantMessage): { inputTokens: number; outputTokens: number; totalTokens: number } {
	return {
		inputTokens: response.usage.input,
		outputTokens: response.usage.output,
		totalTokens: response.usage.totalTokens,
	};
}

export function registerDesktopAiProviders(registry: CapabilityRegistry): Disposable {
	const models = getDesktopModelSettingsService();
	const modelRegistry = getOrCreateSharedModelRuntime();

	return registry.registerOwner(DOMAIN_AI_PROVIDER_OWNER, [
		bindCapability(DOMAIN_AI_CAPABILITIES.LIST_MODELS, {
			execute: async (_input, context) => {
				assertNotAborted(context.signal);
				const availableModels = modelRegistry.getAvailable().filter((model) => model.input.includes("text"));
				const configuredDefault = (await models.list()).defaultModel;
				const defaultModel = availableModels.some(
					(model) => toModelKey(model.provider, model.id) === configuredDefault,
				)
					? configuredDefault
					: null;
				return {
					defaultModel,
					models: availableModels.map((model) => ({
						modelKey: toModelKey(model.provider, model.id),
						provider: model.provider,
						id: model.id,
						name: model.name,
						api: model.api,
						reasoning: model.reasoning,
						input: [...model.input],
						contextWindow: model.contextWindow,
						...(model.maxTokens === undefined ? {} : { maxTokens: model.maxTokens }),
					})),
				};
			},
		}),
		bindCapability(DOMAIN_AI_CAPABILITIES.COMPLETE, {
			execute: async (input, context) => {
				assertNotAborted(context.signal);
				const images = (input.images ?? []).map(parseImageDataUrl);
				const { modelKey, model, apiKey } = await resolveRequestedModel(input.modelKey, {
					requiresImage: images.length > 0,
				});
				const userContent =
					images.length > 0 ? [{ type: "text" as const, text: input.prompt }, ...images] : input.prompt;
				const response = await runCompletion(
					model,
					{
						...(input.systemPrompt === undefined ? {} : { systemPrompt: input.systemPrompt }),
						messages: [{ role: "user", content: userContent, timestamp: Date.now() }],
					},
					toSimpleStreamOptions(input, model, apiKey, context.signal),
					context.emit,
				);
				assertNotAborted(context.signal);
				assertSuccessfulStop(response, ["stop", "length"]);
				return {
					modelKey,
					text: textOf(response),
					stopReason: response.stopReason as "stop" | "length",
					usage: usageOf(response),
				};
			},
		}),
		bindCapability(DOMAIN_AI_CAPABILITIES.CHAT, {
			execute: async (input, context) => {
				assertNotAborted(context.signal);
				const { modelKey, model, apiKey } = await resolveRequestedModel(input.modelKey);
				const tools: Tool[] | undefined = input.tools?.map((tool) => ({
					name: tool.name,
					description: tool.description,
					parameters: tool.parameters as Tool["parameters"],
				}));
				const response = await runCompletion(
					model,
					{
						...(input.systemPrompt === undefined ? {} : { systemPrompt: input.systemPrompt }),
						messages: toProviderMessages(input.messages, model),
						...(tools === undefined || tools.length === 0 ? {} : { tools }),
					},
					toSimpleStreamOptions(input, model, apiKey, context.signal),
				);
				assertNotAborted(context.signal);
				assertSuccessfulStop(response, ["stop", "length", "toolUse"]);
				return {
					modelKey,
					text: textOf(response),
					toolCalls: response.content
						.filter((content): content is ToolCall => content.type === "toolCall")
						.map((call) => ({ id: call.id, name: call.name, arguments: call.arguments })),
					stopReason: response.stopReason as "stop" | "length" | "toolUse",
					usage: usageOf(response),
				};
			},
		}),
	]);
}
