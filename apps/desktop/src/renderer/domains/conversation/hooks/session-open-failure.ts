import type { ModelConfigIssue, ModelsDiagnosticsSnapshot } from "@preload/api";
import type { ShowToastInput } from "@shared/store/toast-atoms";

/** 主进程在一个可用模型都没有时建会话的报错原文（runtime-desktop backend-pool）。 */
const NO_AVAILABLE_MODEL = "requires at least one available model";

const OPEN_FAILURE_TOAST_MS = 8000;

export function isNoAvailableModelError(message: string): boolean {
	return message.includes(NO_AVAILABLE_MODEL);
}

/**
 * 会话恢复时文件已被删除或不再归本 Runtime 管理；调起方应把它当成失效位置清掉并退回，
 * 不当作可行动的错误提示。IPC 只把异常的 message 带到渲染进程，所以按文案识别。
 */
const MISSING_SESSION_PATTERNS = [
	"No RuntimeHost session backend owns",
	"Session file does not exist",
	"Session path is not a file",
	"Session path is not owned by this runtime",
] as const;

export function isMissingSessionError(message: string): boolean {
	return MISSING_SESSION_PATTERNS.some((pattern) => message.includes(pattern));
}

export type SessionOpenFailureTextKey =
	| "chat:sessionOpenFailed.title"
	| "chat:sessionOpenFailed.noModel"
	| "chat:sessionOpenFailed.invalidModelConfig"
	| "chat:sessionOpenFailed.allProvidersDisabled"
	| "chat:sessionOpenFailed.openModelSettings";

export interface SessionOpenFailureToastOptions {
	readonly message: string;
	readonly diagnostics?: ModelsDiagnosticsSnapshot | null;
	readonly t: (key: SessionOpenFailureTextKey, params?: { reason?: string }) => string;
	readonly openModelSettings: () => void;
}

function formatPrimaryIssue(issue: ModelConfigIssue): string {
	if (issue.scope === "provider" && issue.provider) {
		return issue.message.startsWith(`Provider ${issue.provider}`)
			? issue.message
			: `${issue.provider}: ${issue.message}`;
	}
	return issue.message;
}

/**
 * 打开会话失败后给用户的提示。
 *
 * 失败时会话流里追加的错误会随退回欢迎页一起清掉，用户只觉得「点了没反应」，
 * 所以改用跨页面留存的 toast 说清原因；没有可用模型时按诊断区分「未配置」「已配置但配置无效」与「全部停用」，
 * 并附一个去模型设置的入口。
 */
export function sessionOpenFailureToast({
	message,
	diagnostics,
	t,
	openModelSettings,
}: SessionOpenFailureToastOptions): ShowToastInput {
	if (isNoAvailableModelError(message)) {
		const primaryIssue = diagnostics?.issues[0];
		const toastMessage = primaryIssue
			? t("chat:sessionOpenFailed.invalidModelConfig", { reason: formatPrimaryIssue(primaryIssue) })
			: diagnostics && diagnostics.configuredProviderCount > 0 && diagnostics.enabledProviderCount === 0
				? t("chat:sessionOpenFailed.allProvidersDisabled")
				: t("chat:sessionOpenFailed.noModel");
		return {
			variant: "error",
			title: t("chat:sessionOpenFailed.title"),
			message: toastMessage,
			durationMs: OPEN_FAILURE_TOAST_MS,
			action: { label: t("chat:sessionOpenFailed.openModelSettings"), onClick: openModelSettings },
		};
	}
	return {
		variant: "error",
		title: t("chat:sessionOpenFailed.title"),
		message,
		durationMs: OPEN_FAILURE_TOAST_MS,
	};
}
