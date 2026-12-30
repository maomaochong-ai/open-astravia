import type Anthropic from "@anthropic-ai/sdk";
import type { BedrockRuntimeClient, ConverseStreamCommand } from "@aws-sdk/client-bedrock-runtime";
import type { GoogleGenAI } from "@google/genai";

import type OpenAI from "openai";
import type { AzureOpenAI } from "openai";

interface OpenAISdkModule {
	readonly default: typeof OpenAI;
	readonly AzureOpenAI: typeof AzureOpenAI;
}

interface AnthropicSdkModule {
	readonly default: typeof Anthropic;
}

interface GoogleGenAISdkModule {
	readonly GoogleGenAI: typeof GoogleGenAI;
}

interface BedrockRuntimeSdkModule {
	readonly BedrockRuntimeClient: typeof BedrockRuntimeClient;
	readonly ConverseStreamCommand: typeof ConverseStreamCommand;
}

let loadedOpenAI: OpenAISdkModule | undefined;
let openAIPromise: Promise<OpenAISdkModule> | undefined;

let loadedAnthropic: AnthropicSdkModule | undefined;
let anthropicPromise: Promise<AnthropicSdkModule> | undefined;

let googleGenAIPromise: Promise<GoogleGenAISdkModule> | undefined;
let bedrockRuntimePromise: Promise<BedrockRuntimeSdkModule> | undefined;

/**
 * Lazily imports heavy provider SDKs on first actual request so cold start and
 * single-provider processes do not parse or retain unused provider SDK graphs.
 */
export function loadOpenAISdk(): Promise<OpenAISdkModule> {
	if (loadedOpenAI) return Promise.resolve(loadedOpenAI);
	openAIPromise ??= import("openai").then((mod) => {
		loadedOpenAI = mod;
		return mod;
	});
	return openAIPromise;
}

export function getLoadedOpenAISdk(): OpenAISdkModule | undefined {
	return loadedOpenAI;
}

export function loadAnthropicSdk(): Promise<AnthropicSdkModule> {
	if (loadedAnthropic) return Promise.resolve(loadedAnthropic);
	anthropicPromise ??= import("@anthropic-ai/sdk").then((mod) => {
		loadedAnthropic = mod;
		return mod;
	});
	return anthropicPromise;
}

export function getLoadedAnthropicSdk(): AnthropicSdkModule | undefined {
	return loadedAnthropic;
}

export function loadGoogleGenAISdk(): Promise<GoogleGenAISdkModule> {
	googleGenAIPromise ??= import("@google/genai");
	return googleGenAIPromise;
}

export function loadBedrockRuntimeSdk(): Promise<BedrockRuntimeSdkModule> {
	bedrockRuntimePromise ??= import("@aws-sdk/client-bedrock-runtime");
	return bedrockRuntimePromise;
}
