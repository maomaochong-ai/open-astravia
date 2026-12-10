import type { ModelConfigIssue, ModelsDiagnosticsSnapshot } from "@preload/api";
import type { ShowToastInput } from "@shared/store/toast-atoms";

/** 主进程在一个可用模型都没有时建会话的报错原文（runtime-desktop backend-pool）。 */
const NO_AVAILABLE_MODEL = "requires at least one available model";

const OPEN_FAILURE_TOAST_MS = 8000;

export function isNoAvailableModelError(message: string): boolean {
	return message.includes(NO_AVAILABLE_MODEL);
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
