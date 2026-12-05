import { i18n } from "@shared/i18n";
import {
	loadSessionInputDraft,
	newSessionInputDraftKey,
	persistCurrentSessionInputDraft,
	prefillNewSessionInputDraft,
} from "@shared/store/session-input-draft";

/**
 * 把清理请求预填到新会话页的输入框，由用户自己发送；必须在跳转前调用。
 * 文本里的 `@skill:` 标记让 Astravia 按内置清理技能的流程执行。用户没发出的草稿保留在后面。
 */
export function prefillStorageCleanupChat(cwd: string): void {
	const request = i18n.t("settings:storage.assistMessage");
	persistCurrentSessionInputDraft();
	const draft = loadSessionInputDraft(newSessionInputDraftKey(cwd)).text;
	if (draft.includes(request)) return;
	prefillNewSessionInputDraft(cwd, draft.trim() ? `${request}\n\n${draft}` : request);
}
