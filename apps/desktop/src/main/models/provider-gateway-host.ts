import { apiHonorsGatewayUrl } from "@astravia/ai";
import { dialog, type MessageBoxOptions } from "electron";
import { getOrCreateSharedModelRuntime } from "../agent-runtime/host-services.js";
import { getAppLanguage, mainT } from "../i18n/index.js";
import { listPlugins } from "../plugins/plugin-catalog.js";
import { pluginDisplayName } from "../plugins/plugin-display-name.js";
import { pluginServiceProviderService } from "../plugins/plugin-service-provider-service.js";
import { getMainWindow } from "../window-manager.js";
import { getDesktopModelSettingsService } from "./model-settings-host.js";
import { type ProviderGatewayConsentRequest, ProviderGatewayService } from "./provider-gateway-service.js";
import { createFileProviderGatewayStore } from "./provider-gateway-store.js";

let providerGatewayService: ProviderGatewayService | undefined;

export function getProviderGatewayService(): ProviderGatewayService {
	providerGatewayService ??= new ProviderGatewayService({
		store: createFileProviderGatewayStore(),
		// 插件名只用于授权弹窗，这里按界面语言解析好，服务本身不碰语言。
		listPlugins: () =>
			listPlugins().map((plugin) => ({ ...plugin, name: pluginDisplayName(plugin, getAppLanguage()) })),
		readyServiceBaseUrl: (pluginId, serviceId) => pluginServiceProviderService.readyBaseUrl(pluginId, serviceId),
		models: getOrCreateSharedModelRuntime(),
		readProviderSettings: async () => (await getDesktopModelSettingsService().getConfig()).providers,
		apiHonorsGatewayUrl,
		confirm: confirmProviderGateway,
	});
	return providerGatewayService;
}

async function confirmProviderGateway({ pluginName, providerName }: ProviderGatewayConsentRequest): Promise<boolean> {
	const options: MessageBoxOptions = {
		type: "question",
		title: mainT("providerGateway.confirmTitle"),
		message: mainT("providerGateway.confirmMessage", { pluginName, providerName }),
		detail: mainT("providerGateway.confirmDetail", { pluginName, providerName }),
		buttons: [mainT("providerGateway.allow"), mainT("providerGateway.cancel")],
		defaultId: 1,
		cancelId: 1,
		noLink: true,
	};
	const window = getMainWindow();
	const result =
		window && !window.isDestroyed()
			? await dialog.showMessageBox(window, options)
			: await dialog.showMessageBox(options);
	return result.response === 0;
}
