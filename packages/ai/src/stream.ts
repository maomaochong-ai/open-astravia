import "./providers/register-builtins.js";
import "./utils/http-proxy.js";

import { getApiProvider, getApiProviderSource } from "./api-registry.js";
import { withProviderFetch } from "./provider-fetch.js";
import { projectLanguageModelAdapter, projectLanguageModelSimpleAdapter } from "./providers/legacy-adapter-stream.js";
import { getDefaultAdapterRegistry } from "./runtime/default-adapter-registry.js";
import type {
	Api,
	AssistantMessage,
	Context,
	Model,
	ProviderStreamOptions,
	SimpleStreamOptions,
	StreamOptions,
} from "./types.js";
import type { AssistantMessageEventStream } from "./utils/event-stream.js";

export { getEnvApiKey } from "./env-api-keys.js";

function resolveApiProvider(api: Api) {
	const provider = getApiProvider(api);
	if (!provider) {
		throw new Error(`No API provider registered for api: ${api}`);
	}
	return provider;
}

function resolveNativeAdapter(api: Api) {
	return getDefaultAdapterRegistry().get(api);
}

function shouldUseNativeAdapter(api: Api): boolean {
	const nativeAdapter = resolveNativeAdapter(api);
	if (!nativeAdapter) return false;
	const legacySource = getApiProviderSource(api);
	return legacySource === undefined || legacySource === "built-in";
}

function shouldUseNativeSimpleAdapter(api: Api): boolean {
	const nativeAdapter = resolveNativeAdapter(api);
	if (!nativeAdapter?.streamSimple) return false;
	const legacySource = getApiProviderSource(api);
	return legacySource === undefined || legacySource === "built-in";
}

/**
 * Whether a call on this API is sent to `Model.gatewayUrl` when the model sets one.
 *
 * Check it before pointing a model at a gateway. On an API that answers false the request still goes
 * to `baseUrl`, so the gateway would be skipped without any error.
 */
export function apiHonorsGatewayUrl(api: Api): boolean {
	// An extension that replaced the built-in provider for this API answers the call instead of the adapter.
	const legacySource = getApiProviderSource(api);
	if (legacySource !== undefined && legacySource !== "built-in") return false;
	return resolveNativeAdapter(api)?.honorsGatewayUrl === true;
}

export function stream<TApi extends Api>(
	model: Model<TApi>,
	context: Context,
	options?: ProviderStreamOptions,
): AssistantMessageEventStream {
	const resolved = withProviderFetch(model, options as StreamOptions | undefined);
	const nativeAdapter = resolveNativeAdapter(model.api);
	if (nativeAdapter && shouldUseNativeAdapter(model.api)) {
		return projectLanguageModelAdapter(nativeAdapter, model, context, resolved);
	}
	const provider = resolveApiProvider(model.api);
	return provider.stream(model, context, resolved);
}

export async function complete<TApi extends Api>(
	model: Model<TApi>,
	context: Context,
	options?: ProviderStreamOptions,
): Promise<AssistantMessage> {
	const s = stream(model, context, options);
	return s.result();
}

export function streamSimple<TApi extends Api>(
	model: Model<TApi>,
	context: Context,
	options?: SimpleStreamOptions,
): AssistantMessageEventStream {
	const resolved = withProviderFetch(model, options);
	const nativeAdapter = resolveNativeAdapter(model.api);
	if (nativeAdapter?.streamSimple && shouldUseNativeSimpleAdapter(model.api)) {
		return projectLanguageModelSimpleAdapter(nativeAdapter, model, context, resolved);
	}
	const provider = resolveApiProvider(model.api);
	return provider.streamSimple(model, context, resolved);
}

export async function completeSimple<TApi extends Api>(
	model: Model<TApi>,
	context: Context,
	options?: SimpleStreamOptions,
): Promise<AssistantMessage> {
	const s = streamSimple(model, context, options);
	return s.result();
}
