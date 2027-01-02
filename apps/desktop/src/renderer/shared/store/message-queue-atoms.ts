import { atom } from "jotai";
import type { BrowserCapture } from "../../../shared/browser-capture";
import type { InputSegment } from "../lib/input-tokens";
import type { AppshotAttachment, AttachedImage, MentionedFile } from "./chat-atoms";

/**
 * kernel 输入队列的渲染端镜像条目。队列唯一属主是主进程 kernel 的
 * SessionInputQueue；渲染端只消费 queue.changed 事件与 getQueueState 快照，
 * 所有修改（移除/重排/立即发送/撤回/继续/清空）都走 IPC 回 kernel。
 */
export interface QueuedMessage {
	id: string;
	displayText: string;
	behavior: "steer" | "followUp";
	kind: "message" | "context_compaction";
	/** 与队列条目对应的用户消息身份，引导后在对话区按同一 id 上屏。 */
	messageId?: string;
}

/** 撤回排队消息时暂存的输入框内容，可与用户正在写的草稿互相替换而不丢失。 */
export interface RecalledComposerDraft {
	readonly text: string;
	readonly segments: InputSegment[];
	readonly attachedImages: AttachedImage[];
	readonly mentionedFiles: MentionedFile[];
	readonly appshot: AppshotAttachment | null;
	readonly browserCaptures: BrowserCapture[];
}

export interface StashedRecalledMessage {
	readonly id: string;
	readonly displayText: string;
	readonly draft: RecalledComposerDraft;
}

/** Map<runtimeId, QueuedMessage[]>，按 session 的 runtimeId 隔离的队列镜像。 */
export const messageQueueBySessionAtom = atom<Map<string, QueuedMessage[]>>(new Map());

/** 已点击「引导」的队列条目：队列抽屉立即隐藏，避免重新被 queue.changed 带回队列展示。 */
export const guidedQueueItemIdsBySessionAtom = atom<Map<string, ReadonlySet<string>>>(new Map());

/**
 * 已从 kernel 队列原子移出，但因用户在覆盖确认框中选择取消而暂存的可恢复条目。
 * 保持在抽屉中可见，用户可随时再次点击「撤回修改」或「删除」，避免消息丢失。
 */
export const stashedRecalledBySessionAtom = atom<Map<string, StashedRecalledMessage[]>>(new Map());

/** abort/error 后 kernel 队列进入 paused（pause-on-terminal），UI 据此提示「继续发送」。 */
export const messageQueuePausedBySessionAtom = atom<Map<string, boolean>>(new Map());

export function getQueueForSession(
	map: Map<string, QueuedMessage[]>,
	runtimeId: string | null | undefined,
): QueuedMessage[] {
	if (!runtimeId) return [];
	return map.get(runtimeId) ?? [];
}

export function getStashedRecalledForSession(
	map: Map<string, StashedRecalledMessage[]>,
	runtimeId: string | null | undefined,
): StashedRecalledMessage[] {
	if (!runtimeId) return [];
	return map.get(runtimeId) ?? [];
}

export function getCombinedQueueForSession(
	queueMap: Map<string, QueuedMessage[]>,
	stashedMap: Map<string, StashedRecalledMessage[]>,
	runtimeId: string | null | undefined,
	guidedIds?: ReadonlySet<string>,
): QueuedMessage[] {
	const kernelItems = getQueueForSession(queueMap, runtimeId).filter((item) => !guidedIds?.has(item.id));
	const stashed = getStashedRecalledForSession(stashedMap, runtimeId);
	if (stashed.length === 0) return kernelItems;
	const kernelIds = new Set(kernelItems.map((item) => item.id));
	const stashedAsQueue: QueuedMessage[] = stashed
		.filter((item) => !kernelIds.has(item.id) && !guidedIds?.has(item.id))
		.map((item) => ({
			id: item.id,
			displayText: item.displayText,
			behavior: "followUp",
			kind: "message",
		}));
	return stashedAsQueue.length === 0 ? kernelItems : [...kernelItems, ...stashedAsQueue];
}

export function isQueuePausedForSession(map: Map<string, boolean>, runtimeId: string | null | undefined): boolean {
	if (!runtimeId) return false;
	return map.get(runtimeId) ?? false;
}

export const setQueueForSessionAtom = atom(
	null,
	(get, set, { runtimeId, items }: { runtimeId: string; items: QueuedMessage[] }) => {
		const prev = get(messageQueueBySessionAtom);
		const next = new Map(prev);
		if (items.length === 0) next.delete(runtimeId);
		else next.set(runtimeId, items);
		set(messageQueueBySessionAtom, next);
	},
);

/** 按内核真实队列快照清理已不存在的 guided 条目，避免集合无限增长。 */
export const pruneGuidedQueueItemsForSessionAtom = atom(
	null,
	(get, set, { runtimeId, presentIds }: { runtimeId: string; presentIds: ReadonlySet<string> }) => {
		const prev = get(guidedQueueItemIdsBySessionAtom);
		const current = prev.get(runtimeId);
		if (!current) return;
		const remaining = new Set([...current].filter((id) => presentIds.has(id)));
		if (remaining.size === current.size) return;
		const next = new Map(prev);
		if (remaining.size === 0) next.delete(runtimeId);
		else next.set(runtimeId, remaining);
		set(guidedQueueItemIdsBySessionAtom, next);
	},
);

/** 引导成功后标记条目已离开队列展示；后续 queue.changed 仍会回传同一条 steering，但 UI 不再展示。 */
export const markQueueItemGuidedForSessionAtom = atom(
	null,
	(get, set, { runtimeId, id }: { runtimeId: string; id: string }) => {
		const prev = get(guidedQueueItemIdsBySessionAtom);
		const current = prev.get(runtimeId);
		if (current?.has(id)) return;
		const next = new Map(prev);
		next.set(runtimeId, new Set([...(current ?? []), id]));
		set(guidedQueueItemIdsBySessionAtom, next);
	},
);

/**
 * 按 id 从当前镜像里摘掉一条。
 *
 * 需要等 IPC 回执才移除时必须用这个，不能用 `setQueueForSessionAtom` 写回你渲染时
 * 捕获的数组：往返期间新入队的条目会连同旧快照一起被覆盖掉，界面上凭空消失一条
 * 消息（kernel 里还在，要等下一次 queue.changed 才回来）。
 */
export const removeQueueItemForSessionAtom = atom(
	null,
	(get, set, { runtimeId, id }: { runtimeId: string; id: string }) => {
		const prev = get(messageQueueBySessionAtom);
		const items = prev.get(runtimeId);
		if (!items || !items.some((item) => item.id === id)) return;
		const next = new Map(prev);
		const remaining = items.filter((item) => item.id !== id);
		if (remaining.length === 0) next.delete(runtimeId);
		else next.set(runtimeId, remaining);
		set(messageQueueBySessionAtom, next);
	},
);

export const setQueuePausedAtom = atom(
	null,
	(get, set, { runtimeId, paused }: { runtimeId: string; paused: boolean }) => {
		const prev = get(messageQueuePausedBySessionAtom);
		if ((prev.get(runtimeId) ?? false) === paused) return;
		const next = new Map(prev);
		if (paused) next.set(runtimeId, true);
		else next.delete(runtimeId);
		set(messageQueuePausedBySessionAtom, next);
	},
);

export const setStashedRecalledForSessionAtom = atom(
	null,
	(get, set, { runtimeId, items }: { runtimeId: string; items: StashedRecalledMessage[] }) => {
		const prev = get(stashedRecalledBySessionAtom);
		const next = new Map(prev);
		if (items.length === 0) next.delete(runtimeId);
		else next.set(runtimeId, items);
		set(stashedRecalledBySessionAtom, next);
	},
);

export const clearQueueAtom = atom(null, (get, set, runtimeId: string) => {
	const prev = get(messageQueueBySessionAtom);
	if (prev.has(runtimeId)) {
		const next = new Map(prev);
		next.delete(runtimeId);
		set(messageQueueBySessionAtom, next);
	}
	const prevStashed = get(stashedRecalledBySessionAtom);
	if (prevStashed.has(runtimeId)) {
		const nextStashed = new Map(prevStashed);
		nextStashed.delete(runtimeId);
		set(stashedRecalledBySessionAtom, nextStashed);
	}
	const prevPaused = get(messageQueuePausedBySessionAtom);
	if (prevPaused.has(runtimeId)) {
		const nextPaused = new Map(prevPaused);
		nextPaused.delete(runtimeId);
		set(messageQueuePausedBySessionAtom, nextPaused);
	}
});
