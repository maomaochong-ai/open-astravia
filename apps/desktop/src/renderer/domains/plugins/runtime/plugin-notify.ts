import type { PluginNotifyOptions } from "@astravia-org/plugin-sdk";
import type { InstalledPlugin } from "@preload/api";
import { i18n } from "@shared/i18n";
import { showToast, type ToastAction } from "@shared/store/toast-atoms";
import { findPluginAiError, modelSetupAction } from "./plugin-ai-error";
import {
	copyTextToClipboard,
	formatPluginErrorDetail,
	formatPluginErrorSummary,
	resolvePluginDisplayText,
} from "./plugin-host-apis";
import { logPluginRuntimeError } from "./plugin-runtime-log";

function copyStackAction(detail: string): ToastAction {
	return {
		label: i18n.t("settings:pluginNotify.copyStack"),
		onClick: () => {
			void copyTextToClipboard(detail).then((ok) => {
				showToast({
					variant: ok ? "success" : "warning",
					message: i18n.t(ok ? "settings:pluginNotify.stackCopied" : "settings:pluginNotify.stackCopyFailed"),
					durationMs: 2500,
				});
			});
		},
	};
}

/** `ctx.ui.notify`：插件往宿主右下角推一条提示，带 `error` 时附上可复制的错误详情并写入日志。 */
export function createPluginNotify(
	plugin: InstalledPlugin,
	capabilitySessionId: string,
): (options: PluginNotifyOptions) => void {
	return (options) => {
		if (options == null || typeof options !== "object" || typeof options.message !== "string") {
			throw new Error("notify() requires { message: string }");
		}
		const message = options.message.trim();
		if (message.length === 0) {
			throw new Error("notify() message must be non-empty");
		}
		// 清单里的 name 通常是 `%plugin.name%` 这种 catalog 键，直接塞进 toast 会原样显示。
		const title = resolvePluginDisplayText(plugin, options.title?.trim() || plugin.name);
		if (options.error === undefined) {
			showToast({ variant: options.variant ?? "info", title, message, durationMs: options.durationMs });
			return;
		}
		const setupError = findPluginAiError(options.error);
		if (setupError) {
			// 缺的是配置而不是程序出错：说清原因、带用户去改。后台插件会反复触发，同一问题只留一条。
			showToast({
				key: `plugin-ai:${plugin.id}:${setupError.code}`,
				variant: "warning",
				title,
				message: message.includes(setupError.message) ? message : `${message}\n${setupError.message}`,
				durationMs: options.durationMs ?? 0,
				action: modelSetupAction(setupError, options.modelSettingsAction),
			});
		} else {
			// 失败原因直接进正文：此前只藏在「复制堆栈」里，用户看到的永远只有「拉取失败」这类标题。
			const reason = formatPluginErrorSummary(options.error);
			showToast({
				variant: options.variant ?? "error",
				title,
				message: reason && !message.includes(reason) ? `${message}：${reason}` : message,
				durationMs: options.durationMs ?? 0,
				action: copyStackAction(formatPluginErrorDetail(plugin, options.error)),
			});
		}
		logPluginRuntimeError(
			"plugin notification reported an error",
			{
				pluginId: plugin.id,
				pluginVersion: plugin.activeVersion,
				capabilitySessionId,
				stage: "notify",
			},
			options.error,
		);
	};
}
