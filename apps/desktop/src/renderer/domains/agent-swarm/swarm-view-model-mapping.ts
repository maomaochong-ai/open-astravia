import {
	type SwarmLandingRecord,
	type SwarmSessionDocument,
	type SwarmTask,
	type SwarmWorker,
	taskTitleFromBrief,
} from "@astravia/agent-swarm";
import {
	SWARM_COORDINATOR_ID,
	type SwarmCallout,
	type SwarmLandingVerdict,
	type SwarmPostView,
	type SwarmTaskStatus,
	type SwarmTaskView,
	type SwarmTodoView,
	type SwarmViewModel,
	type SwarmWorkerStatus,
	type SwarmWorkerView,
} from "@astravia-org/theme-ui/swarm";

function taskStatus(status: SwarmTask["state"]): SwarmTaskStatus {
	switch (status) {
		case "queued":
			return "pending";
		case "running":
			return "in_progress";
		case "completed":
			return "done";
		case "failed":
			return "pending";
		case "cancelled":
			return "cancelled";
	}
}

function workerStatus(worker: SwarmWorker, now: number): SwarmWorkerStatus {
	if (worker.state === "retired") return { kind: "retired" };
	if (worker.blockedReason === "sync-conflict") {
		return { kind: "blocked", cause: { kind: "sync-conflict", files: worker.blockedFiles ?? 0 } };
	}
	switch (worker.state) {
		case "failed":
			return { kind: "blocked", cause: { kind: "request-failed" } };
		case "running":
			if (worker.waitingFor) {
				return {
					kind: "waiting",
					waitingFor: {
						what: worker.waitingFor.what,
						minutes: Math.max(0, Math.floor((now - worker.waitingFor.since) / 60_000)),
					},
				};
			}
			return { kind: "working" };
		default:
			return { kind: "idle" };
	}
}

function workerTodos(worker: SwarmWorker): readonly SwarmTodoView[] {
	if (worker.todosProgress?.length) return worker.todosProgress.map((item) => ({ ...item }));
	return (worker.todos ?? []).map((content) => ({ content, status: "pending" as const }));
}

/** 落地记录上的核实结论；没有核实者时保持 none，不算异常。 */
export function swarmLandingVerdict(
	landing: Pick<SwarmLandingRecord, "verified" | "verdictOutdated">,
): SwarmLandingVerdict {
	return landing.verified ? "verified" : landing.verdictOutdated ? "outdated" : "none";
}

function recipientId(recipient: string, workers: readonly SwarmWorker[]): string {
	if (recipient === "coordinator" || recipient === "all") return recipient;
	return workers.find((worker) => worker.handle === recipient || worker.id === recipient)?.id ?? recipient;
}

function workerBrief(session: SwarmSessionDocument, worker: SwarmWorker): string | null {
	for (const post of session.board) {
		if (post.source && post.source !== "model") continue;
		if (post.authorWorkerId !== session.coordinator.id) continue;
		if (!(post.to ?? []).includes(worker.handle)) continue;
		if (post.system) continue;
		return post.text;
	}
	const task = session.tasks.find((candidate) => candidate.assignedWorkerId === worker.id);
	return task?.objective ?? null;
}

/**
 * 把本仓的蜂巢会话文档映射成主题蜂巢视图（概览/蜂巢图/留言板/回合卡）使用的视图模型。
 * 费用与外部 agent 标记暂未记录，统一为零与 false。
 */
export function swarmViewModelFromDocument(session: SwarmSessionDocument, now: number = Date.now()): SwarmViewModel {
	const coordinatorId = session.coordinator.id;
	const workerIdOf = (authorId: string): string => (authorId === coordinatorId ? SWARM_COORDINATOR_ID : authorId);
	const workers: SwarmWorkerView[] = session.workers.map((worker, index) => {
		const todos = workerTodos(worker);
		return {
			id: worker.id,
			name: worker.handle,
			kind: worker.kind ?? "general",
			dispatchIndex: index,
			status: workerStatus(worker, now),
			todo:
				todos.length > 0
					? { done: todos.filter((todo) => todo.status === "done").length, total: todos.length }
					: null,
			todos,
			title: worker.title ?? null,
			brief: workerBrief(session, worker),
			costUsd: 0,
			unlandedFiles: worker.unlandedFiles ?? 0,
			...(worker.paths?.length ? { sharedPaths: worker.paths } : {}),
			hasSession: Boolean(worker.sessionPath || worker.sessionId),
		};
	});

	const tasks: SwarmTaskView[] = session.tasks.map((task, index) => ({
		id: index + 1,
		title: task.title?.trim() || taskTitleFromBrief(undefined, task.objective),
		worker: task.assignedWorkerId ?? null,
		status: taskStatus(task.state),
	}));

	let generatedSeq = 0;
	const posts: SwarmPostView[] = [...session.board]
		.sort((left, right) => (left.seq ?? 0) - (right.seq ?? 0) || left.timestamp - right.timestamp)
		.flatMap((post): SwarmPostView[] => {
			const seq = post.seq ?? ++generatedSeq;
			if (post.system) {
				return [{ kind: "system", seq, event: post.system }];
			}
			if (post.source === "system") return [];
			if (post.source === "user-directive") {
				const worker =
					post.deliveries?.[0]?.recipient ?? (post.to ?? []).find((name) => name !== "coordinator") ?? "";
				return [
					{
						kind: "system",
						seq,
						event: {
							kind: "directive",
							worker,
							excerpt: post.text.replace(/\s+/g, " ").trim().slice(0, 200),
						},
					},
				];
			}
			return [
				{
					kind: "message",
					seq,
					from: workerIdOf(post.authorWorkerId),
					to: (post.to ?? []).map((name) => recipientId(name, session.workers)),
					intent: post.source === "auto-return" ? "reply" : post.intent,
					text: post.text,
				},
			];
		});

	const callouts: SwarmCallout[] = [];
	for (const post of session.board) {
		if (post.intent !== "question" || post.source === "auto-return" || post.system) continue;
		for (const delivery of post.deliveries ?? []) {
			if (delivery.status !== "pending" || delivery.echoCut) continue;
			callouts.push({
				from: workerIdOf(post.authorWorkerId),
				to: delivery.recipient === "coordinator" ? SWARM_COORDINATOR_ID : delivery.recipientId,
				intent: "question",
			});
		}
	}

	const ended = session.status === "completed" || session.status === "failed" || session.status === "cancelled";

	return {
		coordinator: { state: session.status === "running" || session.status === "ending" ? "thinking" : "standby" },
		goal: session.goal ?? null,
		tasks,
		workers,
		paused: session.status === "paused",
		ended,
		totalCostUsd: 0,
		excludesExternalCost: false,
		posts,
		callouts,
	};
}
