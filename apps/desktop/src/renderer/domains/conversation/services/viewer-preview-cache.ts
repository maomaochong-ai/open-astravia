import type { ChatConversationItem } from "@shared/store/atoms";
import { fullHistoryToChat } from "./chat-service";

const MAX_CACHED_VIEWERS = 6;

interface ViewerPreview {
	readonly messages: ChatConversationItem[];
	/** 尾部预览已经覆盖整份文件，不需要再整份重读。 */
	readonly complete: boolean;
}

const previews = new Map<string, ViewerPreview>();
const inflight = new Map<string, Promise<void>>();

/** 上次打开过的子代理记录首屏；用于进入记录页的同一帧直接有内容可画，不闪空屏。 */
export function getViewerPreview(path: string): ChatConversationItem[] | undefined {
	return previews.get(path)?.messages;
}

/** 缓存的首屏是否就是整份历史（未截断）；是的话打开记录页不必再整份重读。 */
export function isViewerPreviewComplete(path: string): boolean {
	return previews.get(path)?.complete === true;
}

export function setViewerPreview(
	path: string,
	messages: ChatConversationItem[],
	options: { readonly complete?: boolean } = {},
): void {
	previews.delete(path);
	previews.set(path, { messages, complete: options.complete ?? true });
	while (previews.size > MAX_CACHED_VIEWERS) {
		const oldest = previews.keys().next().value;
		if (oldest === undefined) break;
		previews.delete(oldest);
	}
}

/** 测试用：清空首屏缓存与在途预取。 */
export function clearViewerPreviewCache(): void {
	previews.clear();
	inflight.clear();
}

/**
 * 先读会话文件尾部缓存首屏（并让视图页代码开始加载），再跳去查看记录。
 * 同一条记录同时触发多次预取时共用一次读盘。
 */
export function prefetchViewerPreview(path: string): Promise<void> {
	if (previews.has(path)) return Promise.resolve();
	const pending = inflight.get(path);
	if (pending) return pending;
	const task = (async () => {
		try {
			const preview = await window.astravia.session.openViewerTail(path);
			if (preview.truncated || preview.history.length > 0) {
				setViewerPreview(path, fullHistoryToChat(preview.history), { complete: !preview.truncated });
			}
		} catch {
			// 预取失败时查看页仍会正常加载并显示真实错误。
		} finally {
			inflight.delete(path);
		}
	})();
	inflight.set(path, task);
	return task;
}
