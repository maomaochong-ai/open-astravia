import type { PluginContext } from "@astravia-org/plugin-sdk";

interface LiveContext {
	readonly activationId: string;
	readonly ctx: PluginContext;
}

const live = new Map<string, LiveContext>();

/**
 * The `ctx` each plugin was activated with, for as long as that activation lives. A phone's
 * `plugin.call` runs on it so permissions and storage behave as for the plugin itself.
 * Returns the release; a newer activation that already replaced this one is left alone.
 */
export function registerLivePluginContext(pluginId: string, activationId: string, ctx: PluginContext): () => void {
	live.set(pluginId, { activationId, ctx });
	return () => {
		if (live.get(pluginId)?.activationId === activationId) live.delete(pluginId);
	};
}

export function getLivePluginContext(pluginId: string): PluginContext | undefined {
	return live.get(pluginId)?.ctx;
}
