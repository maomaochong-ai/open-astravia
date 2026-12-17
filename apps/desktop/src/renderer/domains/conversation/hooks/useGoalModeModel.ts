import type { CodingAgentGoalState } from "@astravia/coding-agent/session-extensions";
import {
	activeInputDraftKeyAtom,
	activeSessionAtom,
	applySessionInputDraft,
	captureSessionInputDraft,
	clearCurrentSessionInputDraft,
	goalStateBySessionAtom,
	inputValueAtom,
	isSessionInputDraftEmpty,
	persistSessionInputDraft,
	pushSessionInputHistory,
} from "@shared/store/atoms";
import { showToast } from "@shared/store/toast-atoms";
import { getDefaultStore, useAtomValue, useSetAtom, useStore } from "jotai";
import { useCallback, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { StartNewSessionGoal } from "../services/goal-mode-entry";

export interface GoalModeModel {
	readonly state: CodingAgentGoalState | null;
	/** 主输入框的下一次发送会创建目标，而不是发送普通消息。 */
	readonly composing: boolean;
	/** 当前是否允许创建新目标。未结束的目标存在时只能先管理该目标。 */
	readonly canCompose: boolean;
	readonly busy: boolean;
	readonly onToggleCompose: () => void;
	/** 读取主输入框的即时快照并提交；成功时才消费该份草稿。 */
	readonly submitDraft: (overrideText?: string) => Promise<boolean>;
	readonly pause: () => Promise<boolean>;
	readonly resume: () => Promise<boolean>;
	readonly clear: () => Promise<boolean>;
}

export function useGoalModeModel(startNewSessionGoal?: StartNewSessionGoal): GoalModeModel {
	const { t } = useTranslation("chat");
	const store = useStore();
	const runtimeId = useAtomValue(activeSessionAtom)?.runtimeId;
	const states = useAtomValue(goalStateBySessionAtom);
	const setStates = useSetAtom(goalStateBySessionAtom);
	const [composeDraft, setComposeDraft] = useState(false);
	const [busy, setBusy] = useState(false);
	const busyRef = useRef(false);
	const state = runtimeId ? (states[runtimeId] ?? null) : null;
	const canCompose = !state || state.status === "complete";
	const composing = canCompose && composeDraft;

	const run = useCallback(
		async (operation: () => Promise<CodingAgentGoalState | null>): Promise<boolean> => {
			if (!runtimeId || busyRef.current) return false;
			busyRef.current = true;
			setBusy(true);
			const updates = trackGoalUpdates(store);
			try {
				const next = await operation();
				setStates((previous) => {
					if (updates.changed(runtimeId)) return previous;
					const updated = { ...previous };
					if (next) updated[runtimeId] = next;
					else delete updated[runtimeId];
					return updated;
				});
				return true;
			} catch (error) {
				console.error("[GoalMode] goal operation failed:", error);
				showToast({ variant: "error", message: t("goalMode.operationFailed") });
				return false;
			} finally {
				updates.dispose();
				busyRef.current = false;
				setBusy(false);
			}
		},
		[runtimeId, setStates, store, t],
	);

	const start = useCallback(
		async (objective: string): Promise<boolean> => {
			if (busyRef.current) return false;
			if (runtimeId) {
				return run(() => window.astravia.session.startGoal(runtimeId, objective));
			}
			if (!startNewSessionGoal) return false;
			busyRef.current = true;
			setBusy(true);
			const updates = trackGoalUpdates(store);
			try {
				const started = await startNewSessionGoal(objective);
				if (!started) return false;
				setStates((previous) =>
					updates.changed(started.sessionId) ? previous : { ...previous, [started.sessionId]: started.state },
				);
				return true;
			} catch (error) {
				console.error("[GoalMode] new-session goal start failed:", error);
				showToast({ variant: "error", message: t("goalMode.operationFailed") });
				return false;
			} finally {
				updates.dispose();
				busyRef.current = false;
				setBusy(false);
			}
		},
		[run, runtimeId, setStates, startNewSessionGoal, store, t],
	);
	const submitDraft = useCallback(
		async (overrideText?: string): Promise<boolean> => {
			if (!composing || busyRef.current) return false;
			const defaultStore = getDefaultStore();
			const rawDraft = defaultStore.get(inputValueAtom);
			const hasOverride = typeof overrideText === "string" && overrideText.trim().length > 0;
			const objective = (hasOverride ? overrideText : rawDraft).trim();
			if (!objective) return false;

			// 在创建会话/启动目标前先清空草稿并退出撰写态，避免从欢迎页跳到对话页时
			// 把已提交的目标文本一并迁入输入框；启动失败且输入框为空时再恢复。
			const capturedDraft = hasOverride ? null : captureSessionInputDraft();
			const draftKey = defaultStore.get(activeInputDraftKeyAtom);
			if (!hasOverride) clearCurrentSessionInputDraft();
			setComposeDraft(false);

			const started = await start(objective);
			if (!started) {
				setComposeDraft(true);
				if (capturedDraft) {
					const activeKey = defaultStore.get(activeInputDraftKeyAtom);
					if (isSessionInputDraftEmpty(captureSessionInputDraft())) {
						applySessionInputDraft(capturedDraft);
						if (activeKey) persistSessionInputDraft(activeKey, capturedDraft);
					} else if (draftKey && draftKey !== activeKey) {
						persistSessionInputDraft(draftKey, capturedDraft);
					}
				}
				return false;
			}
			if (!hasOverride) {
				pushSessionInputHistory(defaultStore.get(activeInputDraftKeyAtom) ?? draftKey, rawDraft);
			}
			return true;
		},
		[composing, start],
	);
	const pause = useCallback(
		() => (state ? run(() => window.astravia.session.pauseGoal(runtimeId!, state.goalId)) : Promise.resolve(false)),
		[run, runtimeId, state],
	);
	const resume = useCallback(
		() => (state ? run(() => window.astravia.session.resumeGoal(runtimeId!, state.goalId)) : Promise.resolve(false)),
		[run, runtimeId, state],
	);
	const clear = useCallback(
		() => (state ? run(() => window.astravia.session.clearGoal(runtimeId!, state.goalId)) : Promise.resolve(false)),
		[run, runtimeId, state],
	);
	const onToggleCompose = useCallback(() => {
		if (!canCompose || busyRef.current) return;
		setComposeDraft((previous) => !previous);
	}, [canCompose]);

	return useMemo(
		() => ({ state, composing, canCompose, busy, onToggleCompose, submitDraft, pause, resume, clear }),
		[state, composing, canCompose, busy, onToggleCompose, submitDraft, pause, resume, clear],
	);
}

function trackGoalUpdates(store: ReturnType<typeof useStore>) {
	let previous = store.get(goalStateBySessionAtom);
	const changedSessions = new Set<string>();
	// Command replies can contain the pre-execution snapshot. Observe until the
	// reply settles, including clears and navigation that unmounts the caller.
	const unsubscribe = store.sub(goalStateBySessionAtom, () => {
		const next = store.get(goalStateBySessionAtom);
		for (const sessionId of new Set([...Object.keys(previous), ...Object.keys(next)])) {
			if (previous[sessionId] !== next[sessionId]) changedSessions.add(sessionId);
		}
		previous = next;
	});
	return { changed: (sessionId: string) => changedSessions.has(sessionId), dispose: unsubscribe };
}
