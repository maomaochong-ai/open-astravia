import type { QueueCardItem, QueueCardPausedBanner, QueueCardViewLabels } from "@astravia-org/theme-ui/chat";
import { createConversationUserMessage } from "@shared/conversation";
import {
	activeInputDraftKeyAtom,
	activeSessionAtom,
	confirmDialogAtom,
	conversationFeedAtom,
	isCompactingAtom,
} from "@shared/store/atoms";
import {
	getQueueForSession,
	getStashedRecalledForSession,
	guidedQueueItemIdsBySessionAtom,
	isQueuePausedForSession,
	markQueueItemGuidedForSessionAtom,
	messageQueueBySessionAtom,
	messageQueuePausedBySessionAtom,
	type RecalledComposerDraft,
	removeQueueItemForSessionAtom,
	type StashedRecalledMessage,
	setQueueForSessionAtom,
	setStashedRecalledForSessionAtom,
	stashedRecalledBySessionAtom,
} from "@shared/store/message-queue-atoms";
import { useAtomValue, useSetAtom, useStore } from "jotai";
import { useCallback, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { dispatchConversationFeed } from "../services/conversation-feed-store";
import {
	applyRecalledDraftToComposer,
	buildRecalledComposerDraft,
	composerDraftChangedSince,
	composerDraftSnapshot,
	composerHasDraft,
	saveRecalledDraftToSession,
} from "../services/queue-recall";

export interface QueueCardModel {
	items: QueueCardItem[];
	labels: QueueCardViewLabels;
	onReorder: (orderedIds: readonly string[]) => void;
	/** 撤回输入框：条目出队，完整内容回到编辑器里可继续改。 */
	onEdit: (id: string) => void;
	/** 引导：条目出队后立即作为 steer 注入当前回合，不打断正在跑的回答。 */
	onGuide: (id: string) => void;
	onRemove: (id: string) => void;
	paused: QueueCardPausedBanner | undefined;
}

interface RecallOriginScope {
	readonly runtimeId: string;
	readonly hadActiveSession: boolean;
	readonly originDraftKey: string;
}

function captureRecallOriginScope(runtimeId: string, store: ReturnType<typeof useStore>): RecallOriginScope | null {
	const originSession = store.get(activeSessionAtom);
	if (originSession && originSession.runtimeId !== runtimeId) return null;
	return {
		runtimeId,
		hadActiveSession: originSession !== null,
		originDraftKey: originSession?.sessionPath ?? store.get(activeInputDraftKeyAtom) ?? "",
	};
}

function isWithinRecallOriginScope(scope: RecallOriginScope, store: ReturnType<typeof useStore>): boolean {
	const currentSession = store.get(activeSessionAtom);
	if (scope.hadActiveSession && currentSession === null) return false;
	if (currentSession !== null && currentSession.runtimeId !== scope.runtimeId) return false;
	const currentDraftKey = store.get(activeInputDraftKeyAtom);
	if (scope.originDraftKey) {
		return currentDraftKey === null || currentDraftKey === scope.originDraftKey;
	}
	return currentDraftKey === null;
}

/**
 * 撤回内容的落地处。团队会话的草稿不在全局输入框 atom 里，由调用方接管写入。
 * 不提供时走默认路径（写回当前活跃输入框并聚焦）。
 */
export interface QueueRecallTarget {
	hasDraft: () => boolean;
	applyDraft: (draft: RecalledComposerDraft) => void;
}

/**
 * 队列抽屉数据模型。队列属主在主进程 kernel：本地 atom 只是镜像，
 * 增删排序与撤回修改全部走 IPC；镜像同时做乐观更新，等 queue.changed 回流校正。
 */
export function useQueueCardModel(runtimeId: string, recallTarget?: QueueRecallTarget): QueueCardModel {
	const { t } = useTranslation("chat");
	const store = useStore();
	const queueMap = useAtomValue(messageQueueBySessionAtom);
	const stashedMap = useAtomValue(stashedRecalledBySessionAtom);
	const setQueue = useSetAtom(setQueueForSessionAtom);
	const setStashedForSession = useSetAtom(setStashedRecalledForSessionAtom);
	const removeQueueItem = useSetAtom(removeQueueItemForSessionAtom);
	const markQueueItemGuided = useSetAtom(markQueueItemGuidedForSessionAtom);
	const setConfirmDialog = useSetAtom(confirmDialogAtom);
	const guidedIds = useAtomValue(guidedQueueItemIdsBySessionAtom).get(runtimeId);
	const fullItems = useMemo(
		() => getQueueForSession(queueMap, runtimeId).filter((item) => !guidedIds?.has(item.id)),
		[guidedIds, queueMap, runtimeId],
	);
	const stashedItems = getStashedRecalledForSession(stashedMap, runtimeId);
	const isCompacting = useAtomValue(isCompactingAtom);
	// 单飞锁：同一会话一次只允许一条撤回在途，避免连续点两条不同消息互相覆盖。
	const recallingRef = useRef(false);
	// 当前输入框里是否已有内容。团队会话由调用方判断自己的草稿。
	const hasComposerDraft = useCallback(
		() => (recallTarget ? recallTarget.hasDraft() : composerHasDraft(store)),
		[recallTarget, store],
	);
	const applyRecalledDraft = useCallback(
		(draft: RecalledComposerDraft) => {
			if (recallTarget) recallTarget.applyDraft(draft);
			else applyRecalledDraftToComposer(draft, store);
		},
		[recallTarget, store],
	);
	// 团队会话不写全局 activeSession，所以「用户是否已切走」要按它自己的 runtime 判断。
	const withinScope = useCallback(
		(scope: RecallOriginScope) => (recallTarget ? true : isWithinRecallOriginScope(scope, store)),
		[recallTarget, store],
	);

	const items = useMemo<QueueCardItem[]>(() => {
		const compactionIndex = fullItems.findIndex((item) => item.kind === "context_compaction");
		const kernelIds = new Set(fullItems.map((item) => item.id));
		const kernelRows: QueueCardItem[] = fullItems.map((item, index) => ({
			id: item.id,
			kind: item.kind,
			behavior: item.behavior,
			...(item.messageId ? { messageId: item.messageId } : {}),
			displayText: item.kind === "context_compaction" ? t("inputBar.drawer.contextCompaction") : item.displayText,
			canSendNow: item.kind === "message" && !isCompacting && (compactionIndex < 0 || index < compactionIndex),
		}));
		// 撤回后被暂存的条目已经离开 kernel 队列，但仍要出现在抽屉里，等待用户重试或删除。
		const stashedRows: QueueCardItem[] = stashedItems
			.filter((item) => !kernelIds.has(item.id))
			.map((item) => ({
				id: item.id,
				kind: "message",
				behavior: "followUp",
				displayText: item.displayText,
				canSendNow: false,
			}));
		return stashedRows.length === 0 ? kernelRows : [...kernelRows, ...stashedRows];
	}, [fullItems, isCompacting, stashedItems, t]);

	const onReorder = useCallback(
		(orderedIds: readonly string[]) => {
			const kernelById = new Map(fullItems.map((item) => [item.id, item]));
			const kernelOrderedIds = orderedIds.filter((id) => kernelById.has(id));
			if (kernelOrderedIds.length > 0 || fullItems.length > 0) {
				const next = kernelOrderedIds.map((id) => kernelById.get(id)).filter((item) => item !== undefined);
				setQueue({ runtimeId, items: next });
				void window.astravia.session.reorderQueuedMessages(runtimeId, kernelOrderedIds).catch((err) => {
					console.warn("[useQueueCardModel] reorder failed", err);
				});
			}
			if (stashedItems.length > 0) {
				const stashedById = new Map(stashedItems.map((item) => [item.id, item]));
				const nextStashed = orderedIds.map((id) => stashedById.get(id)).filter((item) => item !== undefined);
				setStashedForSession({ runtimeId, items: nextStashed });
			}
		},
		[fullItems, runtimeId, setQueue, setStashedForSession, stashedItems],
	);

	const onRemove = useCallback(
		(id: string) => {
			if (stashedItems.some((item) => item.id === id)) {
				setStashedForSession({ runtimeId, items: stashedItems.filter((item) => item.id !== id) });
				return;
			}
			setQueue({ runtimeId, items: fullItems.filter((item) => item.id !== id) });
			void window.astravia.session.removeQueuedMessage(runtimeId, id).catch((err) => {
				console.warn("[useQueueCardModel] remove failed", err);
			});
		},
		[fullItems, runtimeId, setQueue, setStashedForSession, stashedItems],
	);

	const onGuide = useCallback(
		(id: string) => {
			// 压缩屏障不是用户写的话，没有可引导的内容（按钮也不渲染，这是模型层的防御）。
			const target = fullItems.find((item) => item.id === id);
			if (!target || target.kind === "context_compaction" || target.behavior === "steer") return;
			void window.astravia.session.guideQueuedMessage(runtimeId, id).then(
				(status) => {
					// 条目原样进 steering（空闲时直接开回合），没有出队再重发，附图与上下文不会丢。
					// missing 表示条目已被本回合消费或正在取消：不做乐观移除，等 queue.changed 回流校正。
					if (status === "missing") return;
					// 引导成功即视为发入当前对话：立即移出队列，用同一 messageId 在对话区乐观上屏；
					// 内核在下一个工具间隙消费并追加真实消息时按 id 合并，不需要等消费才出现气泡。
					const snapshot = target.messageId
						? store.get(conversationFeedAtom).queuedUsers.find((user) => user.id === target.messageId)
						: undefined;
					const guidedMessage = snapshot
						? { ...snapshot, deliveryPhase: "pending" as const, guidePending: true }
						: createConversationUserMessage({
								id: target.messageId ?? `guided:${target.id}`,
								deliveryPhase: "pending",
								guidePending: true,
								text: target.displayText,
								timestamp: Date.now(),
							});
					dispatchConversationFeed({ type: "user.guided", runtimeId, message: guidedMessage });
					markQueueItemGuided({ runtimeId, id });
					removeQueueItem({ runtimeId, id });
				},
				(error: unknown) => {
					console.warn("[useQueueCardModel] guide failed", error);
				},
			);
		},
		[fullItems, markQueueItemGuided, removeQueueItem, runtimeId, store],
	);

	const stashRecalledDraft = useCallback(
		(id: string, displayText: string, draft: RecalledComposerDraft) => {
			const latest = getStashedRecalledForSession(store.get(stashedRecalledBySessionAtom), runtimeId).filter(
				(item) => item.id !== id,
			);
			setStashedForSession({
				runtimeId,
				items: [...latest, { id, displayText, draft }],
			});
		},
		[runtimeId, setStashedForSession, store],
	);

	const performRecall = useCallback(
		async (id: string, originScope: RecallOriginScope) => {
			if (recallingRef.current) return;
			const originDisplayText =
				getQueueForSession(store.get(messageQueueBySessionAtom), runtimeId).find((item) => item.id === id)
					?.displayText ?? "";
			const beforeSnapshot = composerDraftSnapshot(store);
			recallingRef.current = true;
			try {
				const recalled = await window.astravia.session.recallQueuedMessage(runtimeId, id);
				if (!recalled) return;
				const latestQueue = getQueueForSession(store.get(messageQueueBySessionAtom), runtimeId);
				setQueue({ runtimeId, items: latestQueue.filter((item) => item.id !== id) });
				const draft = buildRecalledComposerDraft(runtimeId, recalled, store);

				if (!withinScope(originScope)) {
					// 用户已在 IPC 飞行期间切走会话（含新建会话页）：不污染新界面输入框，保存到原会话草稿桶。
					saveRecalledDraftToSession(originScope.originDraftKey, draft, store);
					return;
				}
				if (
					recallTarget
						? recallTarget.hasDraft()
						: composerDraftChangedSince(beforeSnapshot, store) && composerHasDraft(store)
				) {
					// IPC 飞行期间用户在输入框新敲了内容：不静默覆盖，弹确认框让用户决定；
					// 若用户取消/Esc，将已撤回内容暂存到抽屉可恢复条目，防止消息丢失。
					setConfirmDialog({
						title: t("messageList.edit.overwriteDraftTitle"),
						message: t("inputBar.drawer.queueEditOverwriteBody"),
						confirmLabel: t("messageList.edit.overwriteDraftConfirm"),
						cancelLabel: t("messageList.interrupt.cancel"),
						onConfirm: () => {
							if (!withinScope(originScope)) {
								saveRecalledDraftToSession(originScope.originDraftKey, draft, store);
								return;
							}
							applyRecalledDraft(draft);
						},
						onCancel: () => {
							stashRecalledDraft(recalled.id, originDisplayText || draft.text || recalled.text, draft);
						},
					});
					return;
				}
				applyRecalledDraft(draft);
			} catch (err) {
				console.warn("[useQueueCardModel] recall failed", err);
			} finally {
				recallingRef.current = false;
			}
		},
		[
			runtimeId,
			setConfirmDialog,
			setQueue,
			stashRecalledDraft,
			store,
			t,
			applyRecalledDraft,
			recallTarget,
			withinScope,
		],
	);

	const applyOrSaveStashed = useCallback(
		(stashed: StashedRecalledMessage, originScope: RecallOriginScope) => {
			const latest = getStashedRecalledForSession(store.get(stashedRecalledBySessionAtom), runtimeId).filter(
				(item) => item.id !== stashed.id,
			);
			setStashedForSession({ runtimeId, items: latest });
			if (!withinScope(originScope)) {
				saveRecalledDraftToSession(originScope.originDraftKey, stashed.draft, store);
				return;
			}
			applyRecalledDraft(stashed.draft);
		},
		[runtimeId, setStashedForSession, store, applyRecalledDraft, withinScope],
	);

	const onEdit = useCallback(
		(id: string) => {
			if (recallingRef.current) return;
			const originScope = recallTarget
				? { runtimeId, hadActiveSession: false, originDraftKey: "" }
				: captureRecallOriginScope(runtimeId, store);
			if (!originScope) return;
			const stashed = stashedItems.find((item) => item.id === id);
			if (stashed) {
				if (hasComposerDraft()) {
					setConfirmDialog({
						title: t("messageList.edit.overwriteDraftTitle"),
						message: t("inputBar.drawer.queueEditOverwriteBody"),
						confirmLabel: t("messageList.edit.overwriteDraftConfirm"),
						cancelLabel: t("messageList.interrupt.cancel"),
						onConfirm: () => applyOrSaveStashed(stashed, originScope),
					});
					return;
				}
				applyOrSaveStashed(stashed, originScope);
				return;
			}
			const start = (): void => {
				if (!withinScope(originScope)) return;
				void performRecall(id, originScope);
			};
			if (hasComposerDraft()) {
				setConfirmDialog({
					title: t("messageList.edit.overwriteDraftTitle"),
					message: t("inputBar.drawer.queueEditOverwriteBody"),
					confirmLabel: t("messageList.edit.overwriteDraftConfirm"),
					cancelLabel: t("messageList.interrupt.cancel"),
					onConfirm: start,
				});
				return;
			}
			start();
		},
		[
			applyOrSaveStashed,
			hasComposerDraft,
			performRecall,
			runtimeId,
			recallTarget,
			setConfirmDialog,
			stashedItems,
			store,
			t,
			withinScope,
		],
	);

	const labels = useMemo<QueueCardViewLabels>(
		() => ({
			empty: t("inputBar.drawer.queueEmpty"),
			sendNow: t("inputBar.drawer.queueSendNow"),
			edit: t("inputBar.drawer.queueEdit"),
			delete: t("inputBar.drawer.queueDelete"),
			guide: t("inputBar.drawer.queueGuide"),
			guideActive: t("inputBar.drawer.queueGuideActive"),
			blocked: t("inputBar.drawer.queueBlocked"),
		}),
		[t],
	);

	const pausedMap = useAtomValue(messageQueuePausedBySessionAtom);
	const isPaused = isQueuePausedForSession(pausedMap, runtimeId);
	const paused = useMemo<QueueCardPausedBanner | undefined>(
		() =>
			isPaused
				? {
						label: t("inputBar.drawer.queuePaused"),
						resumeLabel: t("inputBar.drawer.queueResume"),
						onResume: () => {
							void window.astravia.session.resumeQueue(runtimeId).catch((err) => {
								console.warn("[useQueueCardModel] resumeQueue failed", err);
							});
						},
					}
				: undefined,
		[isPaused, runtimeId, t],
	);

	return { items, labels, onEdit, onGuide, onReorder, onRemove, paused };
}
