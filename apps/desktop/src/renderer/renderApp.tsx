import { RouterProvider } from "@tanstack/react-router";
import { ThemeHostProvider } from "@astravia-org/theme-sdk";
import { StrictMode } from "react";
import type { Root } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { PluginFilePreviewProvider } from "./domains/plugins/components/PluginFilePreviewProvider";
import { PluginMarkdownProvider } from "./domains/plugins/components/PluginMarkdownProvider";
import { initializeHostedRoutes } from "./initialize-hosted-routes";
import { installRendererSuspendGuard } from "./shared/lib/renderer-suspend-guard";
import { router } from "./router";
import { ensureI18nReady, i18n, initI18n, isLocaleBundleLoaded, readInitialLanguage } from "./shared/i18n";
import { desktopThemeHost } from "./shared/theme/desktopThemeHost";
import { FileIconThemeBridge } from "./shared/theme/FileIconThemeBridge";
import { PluginAppearanceBridge } from "./shared/theme/PluginAppearanceBridge";
import { ThemeRuntimeProvider } from "./shared/theme/runtime";
import { ThemeColorOverrideBridge } from "./shared/theme/ThemeColorOverrideBridge";
import { ThemeController } from "./shared/theme/ThemeController";
import { initializeProductAnalytics } from "./telemetry/product-analytics";

// 模块加载期立即拉取当前激活语言的单个翻译包，与主进程 appReady + 启动骨架绘制并行完成。
const initialI18nPromise = ensureI18nReady();

function mountApp(root: Root): void {
	initializeProductAnalytics();
	initI18n();
	initializeHostedRoutes();
	installRendererSuspendGuard();

	root.render(
		<StrictMode>
			<I18nextProvider i18n={i18n}>
				<ThemeHostProvider host={desktopThemeHost}>
					<ThemeRuntimeProvider>
						<ThemeController />
						<PluginAppearanceBridge />
						<ThemeColorOverrideBridge />
						<PluginMarkdownProvider>
							<PluginFilePreviewProvider>
								<FileIconThemeBridge>
									<RouterProvider router={router} />
								</FileIconThemeBridge>
							</PluginFilePreviewProvider>
						</PluginMarkdownProvider>
					</ThemeRuntimeProvider>
				</ThemeHostProvider>
			</I18nextProvider>
		</StrictMode>,
	);
}

export function renderApp(root: Root): void {
	if (isLocaleBundleLoaded(readInitialLanguage())) {
		mountApp(root);
		return;
	}
	void initialI18nPromise
		.then(() => ensureI18nReady())
		.catch((error: unknown) => {
			console.error("Failed to preload initial i18n bundle", error);
		})
		.finally(() => {
			mountApp(root);
		});
}
