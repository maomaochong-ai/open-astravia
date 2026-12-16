import { getPluginHostBridgeRuntimeState } from "./plugin-host-bridge-runtime-state.js";

/** Set by useSessionManager so sendPrompt reuses the full send path. */
export const pluginSendMessageRef = getPluginHostBridgeRuntimeState().sendMessageRef;
