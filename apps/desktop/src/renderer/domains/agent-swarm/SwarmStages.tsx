import { activeSessionRuntimeIdAtom } from "@shared/store/chat-atoms";
import { showToast } from "@shared/store/toast-atoms";
import { SwarmEndStageView, SwarmRestartStageView } from "@astravia-org/theme-ui/swarm";
import { useAtomValue } from "jotai";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	createSwarmEndStageLabels,
	createSwarmRestartStageLabels,
} from "./swarm-labels";
import { swarmViewModelFromDocument } from "./swarm-view-model-mapping";
import { useOpenSwarmPanel } from "./useOpenSwarmPanel";
import { loadSwarmByCoordinator, useLiveSwarmSessions } from "./useLiveSwarmSessions";

/**
 * 蜂巢需要用户决定时弹出的舞台：还有改动没落地时的结束舞台（全部落地 / 逐个看 / 全部丢弃 / 先不结束），
 * 以及应用重启中断蜂巢后的重启舞台（继续 / 结束）。
 */
export function SwarmStages(): JSX.Element | null {
	const { t } = useTranslation("agent-swarm");
	const runtimeId = useAtomValue(activeSessionRuntimeIdAtom);
	const load = useCallback(
		() => (runtimeId ? loadSwarmByCoordinator(runtimeId) : Promise.resolve([])),
		[runtimeId],
	);
	const { sessions } = useLiveSwarmSessions(load, runtimeId ?? "");
	const session = sessions[0] ?? null;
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
	const stageActive = session
		? session.status === "ending" || (session.status === "paused" && session.pauseReason === "app-restart")
		: false;
	useEffect(() => {
		// 舞台消失（继续运行/已结束）后清除“暂时关闭”，下次再进入结束或重启阶段仍会弹出。
		if (!stageActive) setDismissed(null);
	}, [stageActive]);

	if (!session) return null;

	const phaseKey = `${session.id}:${session.status}:${session.pauseReason ?? ""}:${session.pausedAt ?? 0}`;
	const hidden = dismissed === phaseKey;
	const view = swarmViewModelFromDocument(session);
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
	const endOpen = session.status === "ending" && !hidden;
	const restartOpen = session.status === "paused" && session.pauseReason === "app-restart" && !hidden;
	if (!endOpen && !restartOpen) return null;

	const dismiss = (): void => setDismissed(phaseKey);
	const run = async (action: () => Promise<unknown>): Promise<void> => {
		setBusy(true);
		try {
			await action();
		} catch (error) {
			showToast({
				variant: "error",
				title: t("errors.actionFailed"),
				message: error instanceof Error ? error.message : String(error),
			});
		} finally {
			setBusy(false);
		}
	};
	const endWith = (choice: { readonly kind: "land-all" | "discard-all" | "continue" }): Promise<void> =>
		run(() => window.astravia.agentSwarm.end(session.id, undefined, choice));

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
					if (session.status === "ending") {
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
