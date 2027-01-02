import {
	getCombinedQueueForSession,
	guidedQueueItemIdsBySessionAtom,
	isQueuePausedForSession,
	messageQueueBySessionAtom,
	messageQueuePausedBySessionAtom,
	pruneGuidedQueueItemsForSessionAtom,
	type QueuedMessage,
	setQueueForSessionAtom,
	setQueuePausedAtom,
	stashedRecalledBySessionAtom,
} from "@shared/store/message-queue-atoms";
import { useAtomValue, useSetAtom } from "jotai";
import { useEffect, useMemo } from "react";

interface QueueEntry {
	readonly id: string;
	readonly displayText: string;
	readonly behavior: "steer" | "followUp";
	readonly kind?: "message" | "context_compaction";
	readonly messageId?: string;
}

function toQueuedMessages(entries: readonly QueueEntry[]): QueuedMessage[] {
	return entries.map((entry) => ({
		id: entry.id,
		displayText: entry.displayText,
		behavior: entry.behavior,
		kind: entry.kind ?? "message",
		...(entry.messageId ? { messageId: entry.messageId } : {}),
	}));
}

/**
 * Kernel 输入队列在团队会话里的镜像。
 *
 * 团队会话不走 activeSession，`useInputBarQueueSource` 订阅的是「当前会话」，团队
 * 那边恒为空。这里改为显式订阅协调 Runtime：它和其他会话住在同一个 RuntimeHost，
 * `queue.changed` 与队列操作 IPC 都按 runtimeId 生效，所以团队输入框能拿到与普通
 * 会话同款的抽屉条目、暂停态和「立即发送」。
 */
export function useTeamQueueSource(runtimeId: string | null | undefined) {
	const queueMap = useAtomValue(messageQueueBySessionAtom);
	const stashedMap = useAtomValue(stashedRecalledBySessionAtom);
	const pausedMap = useAtomValue(messageQueuePausedBySessionAtom);
	const guidedMap = useAtomValue(guidedQueueItemIdsBySessionAtom);
	const setQueue = useSetAtom(setQueueForSessionAtom);
	const setPaused = useSetAtom(setQueuePausedAtom);
	const pruneGuided = useSetAtom(pruneGuidedQueueItemsForSessionAtom);

	useEffect(() => {
		if (!runtimeId) return;
		let disposed = false;
		let unsubscribe: (() => void) | undefined;
		const apply = (state: { readonly paused: boolean; readonly entries: readonly QueueEntry[] }): void => {
			setQueue({ runtimeId, items: toQueuedMessages(state.entries) });
			pruneGuided({ runtimeId, presentIds: new Set(state.entries.map((entry) => entry.id)) });
			setPaused({ runtimeId, paused: state.paused });
		};
		// 首次挂载时按快照对齐一次：订阅只推后续变化，排队中的条目否则要等下一次入队才出现。
		void window.astravia.session
			.getQueueState(runtimeId)
			.then((state) => {
				if (!disposed && state) apply(state);
			})
			.catch((cause: unknown) => {
				// 协调 Runtime 尚未建立（新会话还没发出第一条）时这里会失败，属正常状态。
				console.debug("[agent-team] queue state unavailable", { runtimeId, cause });
			});
		void window.astravia.session
			.subscribe(runtimeId, (event) => {
				if (disposed || event.type !== "queue.changed") return;
				apply(event);
			})
			.then((cancel) => {
				if (disposed) cancel();
				else unsubscribe = cancel;
			})
			.catch((cause: unknown) => {
				console.warn("[agent-team] queue subscription failed", { runtimeId, cause });
			});
		return () => {
			disposed = true;
			unsubscribe?.();
		};
	}, [pruneGuided, runtimeId, setPaused, setQueue]);

	return {
		items: useMemo(
			() => getCombinedQueueForSession(queueMap, stashedMap, runtimeId ?? null, guidedMap.get(runtimeId ?? "")),
			[guidedMap, queueMap, runtimeId, stashedMap],
		),
		paused: isQueuePausedForSession(pausedMap, runtimeId ?? null),
	};
}
