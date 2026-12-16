import { isSshProjectUri } from "@astravia/ssh-transport/project-uri";
import type { StagedAttachmentResult } from "@preload/api";
import { i18n } from "@shared/i18n";
import { pathBasename } from "@shared/lib/utils";
import { showToast } from "@shared/store/toast-atoms";

const DRAFT_BUCKET = "draft";

const REJECTION_MESSAGE_KEYS = {
	directory: "chat:inputBar.remoteAttachment.directory",
	"too-large": "chat:inputBar.remoteAttachment.tooLarge",
	unreadable: "chat:inputBar.remoteAttachment.unreadable",
} as const;

export interface LocalAttachmentContext {
	/** 输入框所属项目的 cwd；远程项目是 `ssh://` URI。 */
	readonly cwd: string | null | undefined;
	/** 缓存按会话分目录；还没有会话（新会话页）时落进草稿目录。 */
	readonly sessionId: string | null | undefined;
}

/**
 * 用户从本机附加的文件（选文件、拖入、从访达粘贴）在交给输入框之前过一遍这里。
 *
 * 本地项目原样返回。远程项目的工具跑在远端，读不到本机任意路径，只读得到 Astravia 的会话
 * 缓存，所以先由主进程复制进去，条目改指向副本；文件夹、过大或读不到的条目去掉，并按原因
 * 各提示一次。
 */
export async function prepareLocalAttachments<T extends { readonly path: string }>(
	items: readonly T[],
	context: LocalAttachmentContext,
): Promise<T[]> {
	if (items.length === 0 || !context.cwd || !isSshProjectUri(context.cwd)) return [...items];
	const results = await window.astravia.dialog
		.stageLocalAttachments(
			context.sessionId || DRAFT_BUCKET,
			items.map((item) => item.path),
		)
		.catch((error: unknown): StagedAttachmentResult[] => {
			console.error("[remote-attachments] stage local attachments failed:", error);
			return items.map((item) => ({ sourcePath: item.path, status: "rejected", reason: "unreadable" }));
		});
	const staged: T[] = [];
	const rejected = new Map<keyof typeof REJECTION_MESSAGE_KEYS, string[]>();
	results.forEach((result, index) => {
		const item = items[index];
		if (!item) return;
		if (result.status === "staged") {
			staged.push({ ...item, path: result.path });
			return;
		}
		rejected.set(result.reason, [...(rejected.get(result.reason) ?? []), pathBasename(item.path)]);
	});
	for (const [reason, names] of rejected) {
		showToast({ variant: "warning", message: i18n.t(REJECTION_MESSAGE_KEYS[reason], { names: names.join(", ") }) });
	}
	return staged;
}
