import { type BrowserWindow, dialog, type MessageBoxOptions } from "electron";
import { mainT } from "../i18n/index.js";
import type { PreviewConsentScope } from "./preview-consent.js";

/** 用系统对话框询问：渲染层里的插件和被预览的网页都无法替用户点同意。 */
export async function confirmPreviewConsent(
	scope: PreviewConsentScope,
	window: BrowserWindow | null,
): Promise<boolean> {
	const options: MessageBoxOptions = {
		type: "question",
		message: mainT(scope.kind === "folder" ? "previewConsent.folderMessage" : "previewConsent.fileMessage"),
		detail: mainT("previewConsent.detail", { path: scope.path }),
		buttons: [mainT("previewConsent.allow"), mainT("previewConsent.cancel")],
		defaultId: 0,
		cancelId: 1,
		noLink: true,
	};
	const { response } = await (window ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options));
	return response === 0;
}
