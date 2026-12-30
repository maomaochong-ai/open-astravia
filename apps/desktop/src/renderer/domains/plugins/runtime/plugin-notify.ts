import type { PluginNotification, PluginNotifyOptions } from "@astravia-org/plugin-sdk";
import type { InstalledPlugin } from "@preload/api";
import { desktopHostedRouteService } from "@shared/hosted-routes/hosted-route-service";
import { i18n } from "@shared/i18n";
import { dismissToast, isToastVisible, showToast, type ToastAction } from "@shared/store/toast-atoms";
import { findPluginAiError, modelSetupAction } from "./plugin-ai-error";
import {
	copyTextToClipboard,
	formatPluginErrorDetail,
	formatPluginErrorSummary,
	resolvePluginDisplayText,
} from "./plugin-host-apis";
import { pluginWorkspaceRoute } from "./plugin-hosted-route-capability";
import { createPluginPermissionApi } from "./plugin-permissions";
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

function viewAction(plugin: InstalledPlugin, view: NonNullable<PluginNotifyOptions["openView"]>): ToastAction {
	return {
		label: i18n.t("settings:pluginNotify.view"),
		onClick: () => {
			void desktopHostedRouteService
				.open(pluginWorkspaceRoute(plugin.id, view.viewId, view.params))
				.catch((error: unknown) => console.warn("Plugin view open failed", error));
		},
	};
}

/** `ctx.ui.notify`：插件往宿主右下角推一条提示，带 `error` 时附上可复制的错误详情并写入日志。 */
export function createPluginNotify(
	plugin: InstalledPlugin,
	capabilitySessionId: string,
	disposers: Array<() => void> = [],
): (options: PluginNotifyOptions) => PluginNotification {
	/** 不会自动消失的进度提示：插件停用后没人再更新它，要跟着收掉。报错不收，用户还要看。 */
	const permissions = createPluginPermissionApi(plugin);
	const pending = new Set<string>();
	disposers.push(() => {
		for (const id of pending) dismissToast(id);
		pending.clear();
	});

	const present = (options: PluginNotifyOptions, key: string): string => {
		if (options == null || typeof options !== "object" || typeof options.message !== "string") {
			throw new Error("notify() requires { message: string }");
		}
		const message = options.message.trim();
		if (message.length === 0) {
			throw new Error("notify() message must be non-empty");
		}
		// 清单里的 name 通常是 `%plugin.name%` 这种 catalog 键，直接塞进 toast 会原样显示。
		const title = resolvePluginDisplayText(plugin, options.title?.trim() || plugin.name);
		const { openView } = options;
		if (options.error === undefined) {
			const id = showToast({
				key,
				variant: options.variant ?? "info",
				title,
				message,
				durationMs: options.durationMs,
				action: openView ? viewAction(plugin, openView) : undefined,
			});
			if (options.durationMs === 0) pending.add(id);
			else pending.delete(id);
			return id;
		}
		const setupError = findPluginAiError(options.error);
		let id: string;
		if (setupError) {
			// 缺的是配置而不是程序出错：说清原因、带用户去改。后台插件会反复触发，同一问题只留一条。
			id = showToast({
				key,
				variant: "warning",
				title,
				message: message.includes(setupError.message) ? message : `${message}\n${setupError.message}`,
				durationMs: options.durationMs ?? 0,
				action: modelSetupAction(setupError, options.modelSettingsAction),
			});
		} else {
			// 失败原因直接进正文：此前只藏在「复制堆栈」里，用户看到的永远只有「拉取失败」这类标题。
			const reason = formatPluginErrorSummary(options.error);
			id = showToast({
				key,
				variant: options.variant ?? "error",
				title,
				message: reason && !message.includes(reason) ? `${message}：${reason}` : message,
				durationMs: options.durationMs ?? 0,
				action: copyStackAction(formatPluginErrorDetail(plugin, options.error)),
			});
		}
		pending.delete(id);
		return id;
	};

	const notifySystem = (options: PluginNotifyOptions): void => {
		void window.astravia.pluginHost
			.showSystemNotification(capabilitySessionId, {
				title: resolvePluginDisplayText(plugin, options.title?.trim() || plugin.name),
				message: options.message.trim(),
				...(options.openView ? { openView: options.openView } : {}),
			})
			.catch((error: unknown) => console.warn("Plugin system notification failed", error));
	};

	const logError = (error: unknown): void => {
		if (error === undefined) return;
		logPluginRuntimeError(
			"plugin notification reported an error",
			{
				pluginId: plugin.id,
				pluginVersion: plugin.activeVersion,
				capabilitySessionId,
				stage: "notify",
			},
			error,
		);
	};

	return (options) => {
		if (options?.system) permissions.require("notifications.system");
		let current = options;
		// 模型没配好不是程序出错：后台插件会反复触发，同一问题只留一条。
		const setupError = findPluginAiError(options?.error);
		const key = setupError
			? `plugin-ai:${plugin.id}:${setupError.code}`
			: `plugin-notify:${plugin.id}:${crypto.randomUUID()}`;
		const id = present(current, key);
		logError(options.error);
		if (options.system) notifySystem(options);
		return {
			update: (patch) => {
				if (patch.system) permissions.require("notifications.system");
				if (!isToastVisible(id)) return false;
				const next = { ...current, ...patch };
				present(next, key);
				current = next;
				logError(patch.error);
				if (patch.system) notifySystem(next);
				return true;
			},
			close: () => {
				pending.delete(id);
				dismissToast(id);
			},
		};
	};
}
