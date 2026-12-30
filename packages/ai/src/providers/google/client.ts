import type { GoogleGenAI } from "@google/genai";
import { getEnvApiKey } from "../../env-api-keys.js";
import { requireProviderCredential } from "../../provider-kit/index.js";
import type { ModelCallRequest } from "../../runtime/language-model-adapter.js";
import { buildOpenCodeHeaders } from "../opencode-headers.js";
import { resolveProviderMaxRetries } from "../retry-policy.js";
import { loadGoogleGenAISdk } from "../sdk-loaders.js";
import type { GoogleOptions } from "./options.js";

export async function createGoogleClient(
	request: ModelCallRequest<"google-generative-ai", GoogleOptions>,
): Promise<GoogleGenAI> {
	const { model, options } = request;
	const httpOptions: {
		baseUrl?: string;
		apiVersion?: string;
		headers?: Record<string, string>;
	} = {};
	// Validate here even though retries run at our adapter boundary. @google/genai's
	// retry wrapper discards the final status and response body before parsing it.
	resolveProviderMaxRetries(options?.maxRetries);
	if (model.baseUrl) {
		httpOptions.baseUrl = model.baseUrl;
		httpOptions.apiVersion = "";
	}
	const openCodeHeaders = buildOpenCodeHeaders(model, options?.sessionId, options?.headers);
	if (model.headers || options?.headers || Object.keys(openCodeHeaders).length > 0) {
		httpOptions.headers = { ...openCodeHeaders, ...model.headers, ...options?.headers };
	}
	const apiKey = requireProviderCredential(model, options?.apiKey ?? getEnvApiKey(model.provider));
	const { GoogleGenAI } = await loadGoogleGenAISdk();
	return new GoogleGenAI({
		apiKey,
		httpOptions,
	});
}
