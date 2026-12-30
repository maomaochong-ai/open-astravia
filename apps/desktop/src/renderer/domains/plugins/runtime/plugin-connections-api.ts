import type { PluginConnectionsApi } from "@astravia-org/plugin-sdk";
import type { InstalledPlugin } from "@preload/api";
import { createPluginPermissionApi } from "./plugin-permissions";

/** `ctx.connections`：授权流程、令牌保存与刷新都在主进程，这里只做权限检查与转发。 */
export function createPluginConnectionsApi(
	plugin: InstalledPlugin,
	sessionId: string,
	disposers: Array<() => void>,
): PluginConnectionsApi {
	const host = window.astravia.pluginHost;
	const permissions = createPluginPermissionApi(plugin);
	const requireAccess = (): void => permissions.require("connections.manage");
	return {
		getStatus: async (providerId) => {
			requireAccess();
			return host.getConnectionStatus(sessionId, providerId);
		},
		setClient: async (providerId, client) => {
			requireAccess();
			await host.setConnectionClient(sessionId, providerId, client);
		},
		authorize: async (providerId, options) => {
			requireAccess();
			return host.authorizeConnection(sessionId, providerId, options?.scopes);
		},
		getAccessToken: async (providerId, options) => {
			requireAccess();
			return host.getConnectionAccessToken(sessionId, providerId, options?.forceRefresh === true);
		},
		disconnect: async (providerId) => {
			requireAccess();
			await host.disconnectConnection(sessionId, providerId);
		},
		onDidChange: (listener) => {
			requireAccess();
			let active = true;
			const unsubscribe = host.onConnectionChanged((event) => {
				if (event.pluginId !== plugin.id) return;
				void host
					.getConnectionStatus(sessionId, event.providerId)
					.then((status) => {
						if (active) listener(status);
					})
					.catch((error: unknown) => console.warn("Plugin connection status failed", error));
			});
			const dispose = (): void => {
				active = false;
				unsubscribe();
			};
			disposers.push(dispose);
			return { dispose };
		},
	};
}
