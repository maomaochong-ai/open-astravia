import { i18n } from "@shared/i18n";
import { persistCurrentSessionInputDraft, prefillNewSessionInputDraft } from "@shared/store/session-input-draft";

/** 把「帮我构建这个插件」预填到新会话的输入框，由用户自己发送；必须在跳转前调用。 */
export function prefillGitHubBuildChat(cwd: string, request: { name: string; url: string; directory?: string }): void {
	persistCurrentSessionInputDraft();
	prefillNewSessionInputDraft(
		cwd,
		i18n.t(request.directory ? "abilities:github.buildPromptDirectory" : "abilities:github.buildPrompt", request),
	);
}
