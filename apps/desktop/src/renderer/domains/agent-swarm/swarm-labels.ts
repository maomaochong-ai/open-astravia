import type {
	SwarmEndStageLabels,
	SwarmLabels,
	SwarmRestartStageLabels,
	SwarmSystemEvent,
	SwarmWorkerReplyCardLabels,
} from "@astravia-org/theme-ui/swarm";
import type { TFunction } from "i18next";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

type Translate = TFunction<"agent-swarm">;

/** 组件里用的蜂巢文案：随语言切换重建。 */
export function useSwarmLabels(): SwarmLabels {
	const { t } = useTranslation("agent-swarm");
	return useMemo(() => createSwarmLabels(t), [t]);
}

/** 把主题蜂巢视图所需的全部文案从 `agent-swarm` 语言包组装出来。 */
export function createSwarmLabels(t: TFunction<"agent-swarm">): SwarmLabels {
	const tr = t;
	return {
		state: {
			working: tr("state.working"),
			waiting: tr("state.waiting"),
			idle: tr("state.idle"),
			queued: tr("state.queued"),
			blocked: tr("state.blocked"),
			retired: tr("state.retired"),
			paused: tr("state.paused"),
		},
		coordinator: tr("coordinator.name"),
		coordinatorState: {
			thinking: tr("coordinator.thinking"),
			standby: tr("coordinator.standby"),
		},
		workerKind: {
			general: tr("workerKind.general"),
			readonly: tr("workerKind.readonly"),
			verifier: tr("workerKind.verifier"),
		},
		viewOverview: tr("view.overview"),
		viewBoard: tr("view.board"),
		viewHive: tr("view.hive"),
		viewLandings: tr("view.landings"),
		summary: (workers, busy, cost) => tr("summary.active", { workers, busy, cost }),
		summaryPaused: (workers) => tr("summary.paused", { workers }),
		summaryEnded: (workers) => tr("summary.ended", { workers }),
		overview: {
			all: tr("overview.all"),
			team: tr("overview.team"),
			goal: tr("overview.goal"),
			noGoal: tr("overview.noGoal"),
			tasks: tr("overview.tasks"),
			noTasks: tr("overview.noTasks"),
			steps: tr("overview.steps"),
			done: (done, total) => tr("overview.done", { done, total }),
			taskStatus: {
				pending: tr("overview.taskStatus.pending"),
				in_progress: tr("overview.taskStatus.in_progress"),
				done: tr("overview.taskStatus.done"),
				cancelled: tr("overview.taskStatus.cancelled"),
			},
			openRecord: tr("overview.openRecord"),
			sharedWorkspace: tr("overview.sharedWorkspace"),
			sharedWorkspaceHint: tr("overview.sharedWorkspaceHint"),
			ownedPaths: tr("overview.ownedPaths"),
		},
		retiredGroup: (count) => tr("retiredGroup", { count }),
		intent: {
			question: tr("intent.question"),
			reply: tr("intent.reply"),
			inform: tr("intent.inform"),
		},
		waitingDetail: (what, minutes) => tr("waitingDetail", { what, minutes }),
		retry: (attempt, max) => tr("retry", { attempt, max }),
		blockedConflict: (files) => tr("blocked.conflict", { count: files }),
		blockedRequestFailed: tr("blocked.requestFailed"),
		todo: (done, total) => tr("todo", { done, total }),
		unlanded: (files) => tr("unlanded", { count: files }),
		system: (event) => systemText(tr, event),
		newPosts: (count) => tr("board.newPosts", { count }),
		showMore: tr("board.showMore"),
		showLess: tr("board.showLess"),
		emptyBoard: tr("board.empty"),
		awaitingReply: (name) => tr("board.awaitingReply", { name }),
		openRecordHint: tr("hive.openRecordHint"),
		pauseSwarm: tr("pauseSwarm"),
		resumeSwarm: tr("resumeSwarm"),
		landSwarm: tr("landSwarm"),
		endSwarm: tr("endSwarm"),
		beeName: (name, state, detail) =>
			detail ? tr("a11y.beeDetail", { name, state, detail }) : tr("a11y.bee", { name, state }),
		cardBusy: (count) => tr("card.busy", { count }),
		cardBlocked: (count) => tr("card.blocked", { count }),
		cardUnlanded: (count) => tr("card.unlanded", { count }),
		cardTitle: tr("card.title"),
		cardMore: (count) => tr("card.more", { count }),
		cardMoreTasks: (count) => tr("card.moreTasks", { count }),
		excludesExternalCost: tr("card.excludesExternal"),
		openPanel: tr("card.open"),
	};
}

/** 结束舞台的文案：还有改动没落地时询问怎么处理。 */
export function createSwarmEndStageLabels(t: TFunction<"agent-swarm">): SwarmEndStageLabels {
	return {
		eyebrow: t("stage.end.eyebrow"),
		tag: t("stage.end.tag"),
		title: (count) => t("stage.end.title", { count }),
		description: t("stage.end.description"),
		files: (count) => t("stage.end.changes", { count }),
		landAll: t("stage.end.landAll"),
		reviewEach: t("stage.end.reviewEach"),
		discardAll: t("stage.end.discardAll"),
		keepRunning: t("stage.end.keepRunning"),
		close: t("stage.end.close"),
	};
}

/** 重启舞台的文案：应用重启中断蜂巢后询问继续还是结束。 */
export function createSwarmRestartStageLabels(t: TFunction<"agent-swarm">): SwarmRestartStageLabels {
	return {
		eyebrow: t("stage.restart.eyebrow"),
		tag: t("stage.restart.tag"),
		title: t("stage.restart.title"),
		unfinished: (count) => t("stage.restart.unfinished", { count }),
		description: t("stage.restart.description"),
		continue: t("stage.restart.continue"),
		end: t("stage.restart.end"),
		later: t("stage.restart.later"),
		close: t("stage.restart.close"),
	};
}

/** 对话末尾的工蜂直接回复卡片文案。 */
export function createSwarmReplyCardLabels(t: TFunction<"agent-swarm">): SwarmWorkerReplyCardLabels {
	return {
		title: (name) => t("reply.title", { name }),
		instruction: t("reply.instruction"),
		openRecord: t("reply.openRecord"),
	};
}

function systemText(tr: Translate, event: SwarmSystemEvent): string {
	switch (event.kind) {
		case "landed": {
			const key =
				event.verdict === "verified"
					? "system.landedVerified"
					: event.verdict === "outdated"
						? "system.landedOutdated"
						: "system.landed";
			return tr(key, { worker: event.worker, count: event.files });
		}
		case "discarded":
			return tr("system.discarded", { worker: event.worker });
		case "retired":
			return tr("system.retired", { worker: event.worker });
		case "conflict":
			return tr("system.conflict", { worker: event.worker, count: event.files });
		case "directive":
			return tr("system.directive", { worker: event.worker, excerpt: event.excerpt });
	}
}
