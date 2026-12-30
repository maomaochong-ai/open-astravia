import { AIAbortedError, AIError, isAIError } from "../protocol/index.js";
import { normalizeProviderError } from "../provider-kit/index.js";
import type { Api, Model } from "../types.js";
import { getLoadedAnthropicSdk, getLoadedOpenAISdk } from "./sdk-loaders.js";

function hasPrototypeConstructorName(error: unknown, target: string): boolean {
	if (!error || typeof error !== "object") return false;
	let proto: unknown = Object.getPrototypeOf(error);
	while (proto && typeof proto === "object") {
		const ctor = (proto as { constructor?: { name?: unknown } }).constructor;
		if (ctor?.name === target) return true;
		proto = Object.getPrototypeOf(proto);
	}
	return false;
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** SDK errors inherit Error.name; identify them before crossing the provider boundary. */
export function normalizeOpenAISdkError<TApi extends Api>(error: unknown, model: Model<TApi>): AIError {
	if (isAIError(error)) return error;
	const options = { provider: model.provider, modelId: model.id, cause: error };
	const OpenAI = getLoadedOpenAISdk()?.default;
	if (
		(OpenAI && error instanceof OpenAI.APIUserAbortError) ||
		hasPrototypeConstructorName(error, "APIUserAbortError")
	) {
		return new AIAbortedError(errorMessage(error), options);
	}
	if (
		(OpenAI && error instanceof OpenAI.APIConnectionTimeoutError) ||
		hasPrototypeConstructorName(error, "APIConnectionTimeoutError")
	) {
		return new AIError("AI_TIMEOUT", errorMessage(error), { ...options, retryable: true });
	}
	if (
		(OpenAI && error instanceof OpenAI.APIConnectionError) ||
		hasPrototypeConstructorName(error, "APIConnectionError")
	) {
		return new AIError("AI_TRANSPORT_FAILED", errorMessage(error), { ...options, retryable: true });
	}
	return normalizeProviderError(error, model);
}

export function normalizeAnthropicSdkError<TApi extends Api>(error: unknown, model: Model<TApi>): AIError {
	if (isAIError(error)) return error;
	const options = { provider: model.provider, modelId: model.id, cause: error };
	const Anthropic = getLoadedAnthropicSdk()?.default;
	if (
		(Anthropic && error instanceof Anthropic.APIUserAbortError) ||
		hasPrototypeConstructorName(error, "APIUserAbortError")
	) {
		return new AIAbortedError(errorMessage(error), options);
	}
	if (
		(Anthropic && error instanceof Anthropic.APIConnectionTimeoutError) ||
		hasPrototypeConstructorName(error, "APIConnectionTimeoutError")
	) {
		return new AIError("AI_TIMEOUT", errorMessage(error), { ...options, retryable: true });
	}
	if (
		(Anthropic && error instanceof Anthropic.APIConnectionError) ||
		hasPrototypeConstructorName(error, "APIConnectionError")
	) {
		return new AIError("AI_TRANSPORT_FAILED", errorMessage(error), { ...options, retryable: true });
	}
	return normalizeProviderError(error, model);
}
