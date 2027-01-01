import { appendBoardMessage } from "./board.js";
import type {
	SwarmBoardPost,
	SwarmLandingRecord,
	SwarmPauseReason,
	SwarmSessionDocument,
	SwarmStatus,
	SwarmTask,
	SwarmTaskState,
	SwarmWorker,
	SwarmWorkerState,
} from "./contracts.js";
import type { TreeSnapshot } from "./merge.js";

const SWARM_STATUS_TRANSITIONS: Readonly<Record<SwarmStatus, readonly SwarmStatus[]>> = {
	running: ["paused", "ending", "completed", "failed", "cancelled"],
	paused: ["running", "ending", "failed", "cancelled"],
	ending: ["running", "completed", "failed", "cancelled"],
	completed: [],
	failed: [],
	cancelled: [],
};

const WORKER_STATE_TRANSITIONS: Readonly<Record<SwarmWorkerState, readonly SwarmWorkerState[]>> = {
	idle: ["running", "retired"],
	running: ["paused", "completed", "failed", "retired"],
	paused: ["idle", "failed", "retired"],
	completed: ["retired"],
	failed: ["retired"],
	retired: [],
};

const TASK_STATE_TRANSITIONS: Readonly<Record<SwarmTaskState, readonly SwarmTaskState[]>> = {
	queued: ["running", "failed", "cancelled"],
	running: ["completed", "failed", "cancelled"],
	completed: [],
	failed: [],
	cancelled: [],
};

export function transitionSwarmStatus(status: SwarmStatus, next: SwarmStatus): SwarmStatus {
	if (!SWARM_STATUS_TRANSITIONS[status].includes(next)) {
		throw new Error(`Invalid swarm status transition: ${status} -> ${next}`);
	}
	return next;
}

export function transitionWorkerState(state: SwarmWorkerState, next: SwarmWorkerState): SwarmWorkerState {
	if (!WORKER_STATE_TRANSITIONS[state].includes(next)) {
		throw new Error(`Invalid swarm worker transition: ${state} -> ${next}`);
	}
	return next;
}

export function transitionTaskState(state: SwarmTaskState, next: SwarmTaskState): SwarmTaskState {
	if (!TASK_STATE_TRANSITIONS[state].includes(next)) {
		throw new Error(`Invalid swarm task transition: ${state} -> ${next}`);
	}
	return next;
}

/** 暂停整个蜂巢：正在运行的工蜂转入 paused 并标记这一轮没做完，只有 running 状态的蜂巢可暂停。 */
export function pauseSwarm(
	session: SwarmSessionDocument,
	now: number,
	reason: SwarmPauseReason = "user-stop",
): SwarmSessionDocument {
	if (session.status !== "running") {
		throw new Error(`Only a running swarm can be paused, got ${session.status}`);
	}
	return {
		...session,
		status: "paused",
		pauseReason: reason,
		pausedAt: now,
		updatedAt: now,
		workers: session.workers.map((worker) => {
			if (worker.state !== "running") return worker;
			const { waitingFor: _waitingFor, ...rest } = worker;
			return { ...rest, state: "paused" as const, unfinishedTurn: true };
		}),
	};
}

/**
 * 恢复整个蜂巢：paused 的工蜂先回到待命，保留 unfinishedTurn 交给恢复流程重新派工或唤醒，
 * 真正开始回合后再由调度器置为 running；只有 paused 状态的蜂巢可恢复。
 */
export function resumeSwarm(session: SwarmSessionDocument, now: number): SwarmSessionDocument {
	if (session.status !== "paused") {
		throw new Error(`Only a paused swarm can be resumed, got ${session.status}`);
	}
	const { pauseReason: _pauseReason, pausedAt: _pausedAt, ...rest } = session;
	return {
		...rest,
		status: "running",
		updatedAt: now,
		workers: session.workers.map((worker) =>
			worker.state === "paused" ? { ...worker, state: "idle" as const } : worker,
		),
	};
}

/** 工蜂在副本里还没落地的改动数。 */
export function workerUnlandedFiles(worker: SwarmWorker): number {
	if ((worker.kind ?? "general") !== "general") return 0;
	if (!worker.workingCopyPath) return 0;
	return worker.unlandedFiles ?? 0;
}

/** 落地/丢弃记录的修订号；旧记录没有该字段时按 1 读取。 */
export function swarmLandingRev(landing: Pick<SwarmLandingRecord, "rev">): number {
	return landing.rev ?? 1;
}

/** 工蜂是否有尚未落地的改动（包括已退役但从丢弃快照恢复过来的工蜂）。 */
export function workerHasUnlandedChanges(session: SwarmSessionDocument, worker: SwarmWorker): boolean {
	if (workerUnlandedFiles(worker) <= 0) return false;
	if (worker.state !== "retired") return true;
	return hasRestoredDiscard(session, worker.id);
}

/** 该工蜂是否有从丢弃快照恢复出来、尚未重新处理掉的丢弃记录。 */
export function hasRestoredDiscard(session: SwarmSessionDocument, workerId: string): boolean {
	return (session.landings ?? []).some(
		(landing) =>
			(landing.kind ?? "landed") === "discarded" && landing.workerId === workerId && landing.status === "restored",
	);
}

/**
 * 已退役工蜂恢复出来的改动再次被丢弃：把原来的丢弃记录改回 `discarded`，
 * 保留原 id 与 at，更新快照并递增修订号，不新增重复记录。
 */
export function discardRestoredLandings(
	session: SwarmSessionDocument,
	workerId: string,
	snapshot: TreeSnapshot | undefined,
): SwarmSessionDocument {
	const landings = session.landings ?? [];
	const restoredIds = new Set(
		landings
			.filter(
				(landing) =>
					(landing.kind ?? "landed") === "discarded" &&
					landing.workerId === workerId &&
					landing.status === "restored",
			)
			.map((landing) => landing.id),
	);
	if (restoredIds.size === 0) return session;
	return {
		...session,
		landings: landings.map((landing) =>
			restoredIds.has(landing.id)
				? {
						...landing,
						status: "discarded" as const,
						rev: swarmLandingRev(landing) + 1,
						...(snapshot ? { discardSnapshot: snapshot } : {}),
					}
				: landing,
		),
	};
}

/** 所有还有改动等待落地的工蜂（含从丢弃快照恢复的退役工蜂）。 */
export function workersAwaitingLanding(session: SwarmSessionDocument): SwarmWorker[] {
	return session.workers.filter((worker) => workerHasUnlandedChanges(session, worker));
}

/** 蜂后拆解目标：声明一项任务并可立即指派给某位工蜂。 */
export function assignTask(session: SwarmSessionDocument, task: SwarmTask): SwarmSessionDocument {
	if (session.status !== "running") {
		throw new Error("Tasks can only be assigned while the swarm is running");
	}
	if (session.tasks.some((existing) => existing.id === task.id)) {
		throw new Error(`Duplicate swarm task id: ${task.id}`);
	}
	if (task.assignedWorkerId !== undefined) {
		assertKnownWorker(session, task.assignedWorkerId);
		if (task.state !== "queued") {
			throw new Error("A freshly assigned task must start queued");
		}
	}
	return { ...session, tasks: [...session.tasks, task], updatedAt: task.updatedAt };
}

/** 往留言板发一条帖子（兼容入口）：终态蜂巢不允许再发帖，其余走统一投递规则。 */
export function appendBoardPost(session: SwarmSessionDocument, post: SwarmBoardPost): SwarmSessionDocument {
	if (session.status === "cancelled" || session.status === "failed" || session.status === "completed") {
		throw new Error(`Cannot post to a ${session.status} swarm`);
	}
	return appendBoardMessage(session, {
		id: post.id,
		authorWorkerId: post.authorWorkerId,
		text: post.text,
		intent: post.intent,
		...(post.to ? { to: post.to } : {}),
		...(post.source ? { source: post.source } : {}),
		timestamp: post.timestamp,
	}).session;
}

/** 仅蜂后（协调代理）可以合并：合并完成即进入 completed。 */
export function completeSwarm(session: SwarmSessionDocument, now: number): SwarmSessionDocument {
	if (session.status !== "running" && session.status !== "ending") {
		throw new Error(`Only a running or ending swarm can complete, got ${session.status}`);
	}
	return { ...session, status: "completed", updatedAt: now };
}

export function isTerminalStatus(status: SwarmStatus): boolean {
	return status === "completed" || status === "failed" || status === "cancelled";
}

/**
 * 蜂巢是否已就绪、可以进入合并：蜂巢仍在运行，且所有已拆解的任务都已到终态
 * （completed / failed）。合并由完成通知触发——工蜂全部结束、而蜂后尚未合并时。
 */
export function isSwarmMergeReady(session: SwarmSessionDocument): boolean {
	if (session.status !== "running") return false;
	if (session.tasks.length === 0) return false;
	return session.tasks.every(
		(task) => task.state === "completed" || task.state === "failed" || task.state === "cancelled",
	);
}

function assertKnownWorker(session: SwarmSessionDocument, workerId: string): void {
	if (!session.workers.some((worker) => worker.id === workerId)) {
		throw new Error(`Unknown swarm worker: ${workerId}`);
	}
}
