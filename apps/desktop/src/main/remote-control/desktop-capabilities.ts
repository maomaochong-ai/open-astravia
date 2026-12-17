import type { RemoteCapabilities } from "@astravia/remote-control";

/**
 * What this desktop tells every phone in its handshake, on the LAN and through
 * the relay alike. A phone only sends `file.*` requests when `fileRead` is set,
 * because older desktops drop the link on a method they do not know;
 * likewise `screen.subscribe` only when `screen` is set, and
 * `tool.result` only when `toolResult` is set, and `action.run` only when `actions` is set.
 * because older desktops drop the link on a method they do not know (ADR-0139);
 * likewise `screen.subscribe` only when `screen` is set (ADR-0140), and
 * `tool.result` only when `toolResult` is set, `action.run` only when `actions` is set, and
 * `plugin.views`, `plugin.asset`, `tool.call` and `plugin.call` only when `pluginViews` is set (ADR-0173).
 */
export const DESKTOP_REMOTE_CAPABILITIES: RemoteCapabilities = {
	chat: true,
	sessionRead: true,
	fileRead: true,
	screen: true,
	toolResult: true,
	actions: true,
	pluginViews: true,
};
