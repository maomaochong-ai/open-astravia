/**
 * IPC between the renderer and main for phones rendering plugin tool-call views.
 * The renderer owns the list of tool-call slots; main only caches it and forwards a phone's
 * `plugin.call` back to the renderer, where the plugin's live `ctx` is.
 */
export const PLUGIN_REMOTE_VIEW_CHANNELS = {
	/** renderer -> main (invoke): the tool-call slots the loaded plugins registered, whenever they change. */
	SET_SLOTS: "astravia:plugins:remote-view-slots-set",
	/** main -> renderer (send): run one `plugin.call` against a plugin's live context. */
	CALL_REQUEST: "astravia:plugins:remote-call-request",
	/** renderer -> main (invoke): the outcome of a `CALL_REQUEST`. */
	CALL_RESPONSE: "astravia:plugins:remote-call-response",
} as const;

/** One tool whose call row a plugin replaces with its own component. */
export interface PluginRemoteViewSlot {
	readonly toolName: string;
	readonly pluginId: string;
}

/** The only `ctx` methods a phone's view host may reach. */
export const PLUGIN_REMOTE_CALL_METHODS = ["storage.list", "storage.readFile", "storage.writeFile"] as const;
export type PluginRemoteCallMethod = (typeof PLUGIN_REMOTE_CALL_METHODS)[number];

export function isPluginRemoteCallMethod(value: unknown): value is PluginRemoteCallMethod {
	return PLUGIN_REMOTE_CALL_METHODS.some((method) => method === value);
}

export interface PluginRemoteCallRequest {
	readonly requestId: string;
	readonly pluginId: string;
	readonly method: PluginRemoteCallMethod;
	readonly args: readonly unknown[];
}

/** `inactive`: the plugin has no live activation in the renderer (retry later); `failed`: its `ctx` threw. */
export type PluginRemoteCallResult =
	| { readonly ok: true; readonly value: unknown }
	| { readonly ok: false; readonly code: "inactive" | "failed"; readonly message: string };
