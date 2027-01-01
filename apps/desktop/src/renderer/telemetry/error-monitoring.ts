import type * as SentryRendererModule from "@sentry/electron/renderer";
import type { ErrorInfo } from "react";
import { redactSensitiveText, redactUrl } from "../../shared/sentry-privacy";
import type { TelemetryContext } from "../../shared/telemetry";
import { rememberReactComponentStack } from "../shared/lib/react-error-details";

type SentryModule = typeof SentryRendererModule;

let sentry: SentryModule | null = null;
let initialized = false;
let pendingContext: TelemetryContext | undefined;
const pendingErrors: Array<{ error: unknown; componentStack: string | null | undefined }> = [];

function applyTelemetryContext(module: SentryModule, context: TelemetryContext): void {
	try {
		module.setUser({ id: context.userId ?? context.distinctId });
		module.setContext("telemetry", {
			app_session_id: context.appSessionId,
			posthog_session_id: context.posthogSessionId,
		});
		module.setTag("app_session_id", context.appSessionId);
		if (context.posthogSessionId) module.setTag("posthog_session_id", context.posthogSessionId);
	} catch {
		// Telemetry must not affect renderer state.
	}
}

function captureSentryError(module: SentryModule, error: unknown, componentStack: string | null | undefined): void {
	try {
		module.withScope((scope) => {
			scope.setContext("react", { component_stack: componentStack });
			module.captureException(error);
		});
	} catch {
		// Error reporting must not replace the original React error flow.
	}
}

export function initializeRendererErrorMonitoring(rendererName: string): void {
	if (initialized || process.env.ASTRAVIA_SENTRY_ENABLED !== "true") return;
	initialized = true;
	void import("@sentry/electron/renderer")
		.then((module) => {
			try {
				module.init({
					beforeBreadcrumb(breadcrumb) {
						return {
							...breadcrumb,
							message: breadcrumb.message ? redactSensitiveText(breadcrumb.message) : breadcrumb.message,
							data: redactBreadcrumbData(breadcrumb.data),
						};
					},
					beforeSend(event) {
						return {
							...event,
							message: event.message ? redactSensitiveText(event.message) : event.message,
							exception: event.exception
								? {
										...event.exception,
										values: event.exception.values?.map((value) => ({
											...value,
											value: value.value ? redactSensitiveText(value.value) : value.value,
										})),
									}
								: undefined,
							request: event.request
								? {
										...event.request,
										cookies: undefined,
										data: undefined,
										headers: undefined,
										query_string: undefined,
										url: redactUrl(event.request.url),
									}
								: undefined,
							user: event.user?.id ? { id: event.user.id } : undefined,
						};
					},
				});
				module.setTags({ process: "renderer", renderer: rendererName });
				sentry = module;
				if (pendingContext) applyTelemetryContext(module, pendingContext);
				for (const pending of pendingErrors.splice(0)) {
					captureSentryError(module, pending.error, pending.componentStack);
				}
			} catch {
				sentry = null;
				initialized = false;
			}
		})
		.catch(() => {
			initialized = false;
		});
}

export function setRendererTelemetryContext(context: TelemetryContext): void {
	pendingContext = context;
	if (!sentry) return;
	applyTelemetryContext(sentry, context);
}

export function captureReactError(error: unknown, errorInfo: ErrorInfo): void {
	// Sentry 默认关闭（ASTRAVIA_SENTRY_ENABLED），而组件栈是 React #185 这类错误唯一能指认
	// 循环组件的信息。先记住它给错误页用，再落到渲染日志（renderer console 会被主进程落盘）。
	rememberReactComponentStack(error, errorInfo.componentStack);
	logReactError(error, errorInfo.componentStack);
	if (sentry) {
		captureSentryError(sentry, error, errorInfo.componentStack);
	} else if (initialized && pendingErrors.length < 5) {
		pendingErrors.push({ error, componentStack: errorInfo.componentStack });
	}
}

/**
 * 把 React 捕获到的错误连同组件栈写进 console —— 渲染进程 console 由主进程落盘到
 * `desktop-app/logs/render/*.log`。生产构建的 React 只给编号（#185 之类），组件栈是唯一能
 * 指出「哪个组件在循环」的信息，不能只送给默认关闭的 Sentry。
 *
 * 组件栈只说「谁在树里」，说不了「谁在改状态」。#185 是在 `getRootForUpdatedFiber`
 * （dev 构建里叫 checkForNestedUpdates）里抛的，而它只能从 dispatchSetState →
 * enqueueConcurrentHookUpdate 这条同步路径达到，所以 JS 栈里 dispatchSetState 上面那帧
 * 就是发起更新的调用点。两段用途不同，分开放。
 */
function logReactError(error: unknown, componentStack: string | null | undefined): void {
	try {
		const reason = error instanceof Error ? error.message : String(error);
		const stack = componentStack?.trim();
		// 非 Error 值不造伪栈：拼接 String(error) 只会伪造一个不存在的调用点。
		const jsStack = error instanceof Error ? error.stack?.trim() : undefined;
		console.error(
			"[react error]",
			reason,
			stack ? `\ncomponent stack:${stack}` : "",
			// 栈被压缩/裁空时不输出空段，避免在日志里制造噪音。
			...(jsStack ? [`\njs stack:${jsStack}`] : []),
		);
	} catch {
		// Logging must never change the error path.
	}
}

function redactBreadcrumbData(data: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
	if (!data) return data;
	const result: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(data)) {
		if (/authorization|cookie|secret|token/i.test(key)) continue;
		if (typeof value !== "string") {
			result[key] = value;
			continue;
		}
		result[key] = key.toLowerCase().includes("url") ? redactUrl(value) : redactSensitiveText(value);
	}
	return result;
}
