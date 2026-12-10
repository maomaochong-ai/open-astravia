import { RouterProvider } from "@tanstack/react-router";
import { ThemeHostProvider } from "@astravia-org/theme-sdk";
import { StrictMode } from "react";
import type { Root } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { router } from "./router";
import { i18n, initI18n } from "./shared/i18n";
import { initializeHostedRoutes } from "./initialize-hosted-routes";
import { desktopThemeHost } from "./shared/theme/desktopThemeHost";
import { ThemeRuntimeProvider } from "./shared/theme/runtime";
import { ThemeColorOverrideBridge } from "./shared/theme/ThemeColorOverrideBridge";
import { ThemeController } from "./shared/theme/ThemeController";
import { initializeProductAnalytics } from "./telemetry/product-analytics";
import { PluginFilePreviewProvider } from "./domains/plugins/components/PluginFilePreviewProvider";
import { PluginMarkdownProvider } from "./domains/plugins/components/PluginMarkdownProvider";

export function renderApp(root: Root): void {
	initializeProductAnalytics();
	initI18n();
	initializeHostedRoutes();

	root.render(
		<StrictMode>
			<I18nextProvider i18n={i18n}>
				<ThemeHostProvider host={desktopThemeHost}>
					<ThemeRuntimeProvider>
						<ThemeController />
						<ThemeColorOverrideBridge />
						<PluginMarkdownProvider>
							<PluginFilePreviewProvider>
								<RouterProvider router={router} />
							</PluginFilePreviewProvider>
						</PluginMarkdownProvider>
					</ThemeRuntimeProvider>
				</ThemeHostProvider>
			</I18nextProvider>
		</StrictMode>,
	);
}
