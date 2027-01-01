import { activeSessionRuntimeIdAtom } from "@shared/store/chat-atoms";
import { showToast } from "@shared/store/toast-atoms";
import { SwarmEndStageView, SwarmRestartStageView } from "@astravia-org/theme-ui/swarm";
import { useAtom, useAtomValue } from "jotai";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { swarmActionErrorMessage } from "./swarm-action-error";
import {
	createSwarmEndStageLabels,
	createSwarmRestartStageLabels,
} from "./swarm-labels";
import { useSwarmViewModel } from "./swarm-hooks";
import { swarmEndRequestAtom } from "./swarm-panel-state";
import { useOpenSwarmPanel } from "./useOpenSwarmPanel";
import { loadSwarmByCoordinator, useLiveSwarmSessions } from "./useLiveSwarmSessions";

/**
 * 蜂巢需要用户决定时弹出的舞台：还有改动没落地时的结束舞台（全部落地 / 逐个看 / 全部丢弃 / 先不结束），
 * 以及应用重启中断蜂巢后的重启舞台（继续 / 结束）。
 */
export function SwarmStages(): JSX.Element | null {
	const { t } = useTranslation("agent-swarm");
	const runtimeId = useAtomValue(activeSessionRuntimeIdAtom);
	const [endRequest, setEndRequest] = useAtom(swarmEndRequestAtom);
	const load = useCallback(
		() => (runtimeId ? loadSwarmByCoordinator(runtimeId) : Promise.resolve([])),
		[runtimeId],
	);
	const activeCoordinatorIds = useMemo(() => (runtimeId ? [runtimeId] : []), [runtimeId]);
	const active = useLiveSwarmSessions(load, runtimeId ?? "", activeCoordinatorIds);
	// 活动面板里点的「结束蜂群」可能属于工作区里另一个会话的蜂巢：单独加载并订阅它。
	const requestCoordinatorId = endRequest?.coordinatorSessionId ?? "";
	const loadRequest = useCallback(
		() => (requestCoordinatorId ? loadSwarmByCoordinator(requestCoordinatorId) : Promise.resolve([])),
		[requestCoordinatorId],
	);
	const requestCoordinatorIds = useMemo(
		() => (requestCoordinatorId ? [requestCoordinatorId] : []),
		[requestCoordinatorId],
	);
	const requested = useLiveSwarmSessions(
		loadRequest,
		requestCoordinatorId ? `end:${requestCoordinatorId}` : "",
		requestCoordinatorIds,
	);
	const session = endRequest
		? (requested.sessions.find((candidate) => candidate.id === endRequest.swarmId) ?? null)
		: (active.sessions[0] ?? null);
	const view = useSwarmViewModel(session);
	const [dismissed, setDismissed] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const openPanel = useOpenSwarmPanel(session?.cwd);
	const labels = useMemo(
		() => ({
			end: createSwarmEndStageLabels(t),
			restart: createSwarmRestartStageLabels(t),
		}),
		[t],
	);
	const endRequested = session !== null && endRequest?.swarmId === session.id;
	const stageActive = session
		? session.status === "ending" ||
			(session.status === "paused" && session.pauseReason === "app-restart") ||
			endRequested
		: false;
	useEffect(() => {
		// 只有会话确实离开舞台状态（继续运行/已结束）才清除「暂时关闭」；轮询时
		// 会话短暂缺席（session 为 null）不能把同一阶段的关闭状态冲掉。
		if (session && !stageActive) setDismissed(null);
	}, [session, stageActive]);

	if (!session || !view) return null;

	const phaseKey = `${session.id}:${session.status}:${session.pauseReason ?? ""}:${session.pausedAt ?? 0}`;
	const hidden = dismissed === phaseKey;
	const unlanded = view.workers.filter((worker) => worker.unlandedFiles > 0);
	const unfinished = session.workers.flatMap((worker, index) => {
		if (worker.state !== "paused" || !worker.unfinishedTurn) return [];
		const task = session.tasks.find((candidate) => candidate.assignedWorkerId === worker.id);
		const taskTitle = task?.title?.trim() || task?.objective?.trim();
		return [
			{
				id: worker.id,
				name: worker.handle,
				dispatchIndex: index,
				...(taskTitle ? { task: taskTitle } : {}),
			},
		];
	});
	const endOpen = (session.status === "ending" || endRequested) && !hidden;
	const restartOpen =
		!endRequested &&
		session.status === "paused" &&
		session.pauseReason === "app-restart" &&
		!hidden;
	if (!endOpen && !restartOpen) return null;

	const dismiss = (): void => {
		setDismissed(phaseKey);
		if (endRequested) setEndRequest(null);
	};
	const refreshAll = async (): Promise<void> => {
		await Promise.all([active.refresh(), requested.refresh()]);
	};
	const run = async (action: () => Promise<unknown>): Promise<void> => {
		setBusy(true);
		try {
			await action();
		} catch (error) {
			// 失败后重新露出舞台（即使刚才被用户关掉），并把原因说成可理解的提示。
			setDismissed(null);
			showToast({
				variant: "error",
				title: t("errors.actionFailed"),
				message: swarmActionErrorMessage(error, t),
			});
		} finally {
			setBusy(false);
			await refreshAll();
		}
	};
	const endWith = (choice: { readonly kind: "land-all" | "discard-all" | "continue" }): Promise<void> =>
		run(async () => {
			await window.astravia.agentSwarm.end(session.id, undefined, choice);
			if (endRequested) setEndRequest(null);
		});

	return (
		<>
			<SwarmEndStageView
				open={endOpen}
				workers={unlanded}
				labels={labels.end}
				busy={busy}
				onLandAll={() => void endWith({ kind: "land-all" })}
				onDiscardAll={() => void endWith({ kind: "discard-all" })}
				onReviewEach={() => {
					dismiss();
					openPanel();
				}}
				onClose={() => {
					// 动作在跑时先收起舞台，避免重复提交；失败会由 run 重新弹出并提示。
					if (session.status === "ending" && !busy) {
						void endWith({ kind: "continue" });
					} else {
						dismiss();
					}
				}}
			/>
			<SwarmRestartStageView
				open={restartOpen}
				unfinished={unfinished}
				labels={labels.restart}
				busy={busy}
				onContinue={() => void run(() => window.astravia.agentSwarm.resumeAfterRestart(session.id, "continue"))}
				onEnd={() => void run(() => window.astravia.agentSwarm.resumeAfterRestart(session.id, "end"))}
				onClose={dismiss}
			/>
		</>
	);
}
