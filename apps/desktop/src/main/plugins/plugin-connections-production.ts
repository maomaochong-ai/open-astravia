import { net } from "electron";
import { PLUGIN_HOST_EVENTS } from "../../shared/plugin-host-ipc.js";
import { getDesktopCredentialVault } from "../credentials/desktop-credential-vault.js";
import { getAppLanguage } from "../i18n/index.js";
import { openExternalUrl } from "../open-external.js";
import { listPlugins } from "./plugin-catalog.js";
import { PluginConnectionService } from "./plugin-connection-service.js";
import { pluginDisplayName } from "./plugin-display-name.js";
import { broadcastPluginHostEvent } from "./plugin-host-events.js";
import { openOAuthCallbackServer } from "./plugin-oauth-callback.js";

let service: PluginConnectionService | undefined;

function requirePlugin(pluginId: string) {
	const plugin = listPlugins().find((candidate) => candidate.id === pluginId);
	if (!plugin) throw new Error(`Plugin not found: ${pluginId}`);
	return plugin;
}

export function getPluginConnectionService(): PluginConnectionService {
	service ??= new PluginConnectionService({
		vault: getDesktopCredentialVault(),
		resolveProvider: (pluginId, providerId) => {
			const provider = requirePlugin(pluginId).oauthProviders?.find((candidate) => candidate.id === providerId);
			if (!provider) throw new Error(`OAuth provider not declared: ${pluginId}/${providerId}`);
			return provider;
		},
		resolveLabel: (pluginId, provider) => {
			const { locales, defaultLocale } = requirePlugin(pluginId);
			return pluginDisplayName({ id: provider.id, name: provider.label, locales, defaultLocale }, getAppLanguage());
		},
		// Chromium 网络栈：跟随系统代理，与插件的其他请求一致。
		fetch: (url, init) => net.fetch(url, init),
		openBrowser: openExternalUrl,
		openCallbackServer: openOAuthCallbackServer,
		onChanged: (pluginId, providerId) =>
			broadcastPluginHostEvent(PLUGIN_HOST_EVENTS.CONNECTION_CHANGED, { pluginId, providerId }),
	});
	return service;
}

/** 插件详情页列出的账号：只含用户配置过或连接过的。 */
export function listPluginConnections(pluginId: string) {
	const connections = getPluginConnectionService();
	return (requirePlugin(pluginId).oauthProviders ?? [])
		.map((provider) => connections.status(pluginId, provider.id))
		.filter((status) => status.connected || status.needsReauth);
}
