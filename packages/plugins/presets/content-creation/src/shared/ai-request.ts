import type { PluginAiApi, PluginAiCompleteRequest, PluginAiCompleteResult } from "@astravia-org/plugin-sdk";

/** Host AI surface used by content-creation helpers; `stream` is only needed when cancellation is requested. */
export type ContentAiClient = Pick<PluginAiApi, "complete"> & Partial<Pick<PluginAiApi, "stream">>;

/**
 * Runs one host completion. `complete()` has no cancellation channel, so an abortable request goes
 * through `stream()` and keeps the same final result contract.
 */
export async function completeContentText(
	ai: ContentAiClient,
	request: PluginAiCompleteRequest,
	signal?: AbortSignal,
): Promise<PluginAiCompleteResult> {
	if (signal && typeof ai.stream === "function") {
		return await ai.stream(request, { signal });
	}
	return await ai.complete(request);
}
