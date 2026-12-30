import type { PluginActionService } from "../plugins/plugin-action-service.js";
import { registerPluginContributionIpc } from "./plugin-contributions.js";
import { registerPluginExecutionIpc } from "./plugin-execution.js";
import { registerPluginHostIpc } from "./plugin-host.js";
import { registerPluginManagementIpc } from "./plugin-management.js";
import { type RemotePluginViewsIpcDependencies, registerRemotePluginViewsIpc } from "./remote-plugin-views.js";

export function registerPluginsIpc(
	pluginActionService: PluginActionService,
	remotePluginViews: RemotePluginViewsIpcDependencies,
): () => void {
	const unregister = [
		registerPluginManagementIpc(pluginActionService),
		registerPluginExecutionIpc(),
		registerPluginContributionIpc(pluginActionService),
		registerPluginHostIpc(),
		registerRemotePluginViewsIpc(remotePluginViews),
	];

	return () => {
		for (const teardown of unregister) teardown();
	};
}
