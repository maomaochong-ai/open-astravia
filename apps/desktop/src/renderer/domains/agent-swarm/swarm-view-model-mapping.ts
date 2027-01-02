import {
	type SwarmBoardPost,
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

/** 在忙的工蜂数（working / waiting），与 workerStatus 的判定一致；活动面板标签只需要这个数字。 */
export function swarmBusyWorkerCount(session: SwarmSessionDocument): number {
	if (session.status !== "running") return 0;
	return session.workers.filter((worker) => worker.state === "running" && worker.blockedReason !== "sync-conflict")
		.length;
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

/** 一条帖子写定后不会变；每次推送都重映射整块留言板时，没变的帖子直接复用上次的视图。 */
const postViews = new WeakMap<SwarmBoardPost, SwarmPostView | null>();

function canCachePostView(post: SwarmBoardPost, workers: readonly SwarmWorker[]): boolean {
	if (post.seq === undefined) return false;
	return (post.to ?? []).every(
		(name) =>
			name === "coordinator" ||
			name === "all" ||
			workers.some((worker) => worker.handle === name || worker.id === name),
	);
}

function boardPostView(
	post: SwarmBoardPost,
	seq: number,
	coordinatorId: string,
	workers: readonly SwarmWorker[],
): SwarmPostView | null {
	const cacheable = canCachePostView(post, workers);
	if (cacheable) {
		const cached = postViews.get(post);
		if (cached !== undefined) return cached;
	}
	const view = toBoardPostView(post, seq, coordinatorId, workers);
	if (cacheable) postViews.set(post, view);
	return view;
}

function toBoardPostView(
	post: SwarmBoardPost,
	seq: number,
	coordinatorId: string,
	workers: readonly SwarmWorker[],
): SwarmPostView | null {
	const workerIdOf = (authorId: string): string => (authorId === coordinatorId ? SWARM_COORDINATOR_ID : authorId);
	if (post.system) {
		return { kind: "system", seq, event: post.system };
	}
	if (post.source === "system") return null;
	if (post.source === "user-directive") {
		const worker = post.deliveries?.[0]?.recipient ?? (post.to ?? []).find((name) => name !== "coordinator") ?? "";
		return {
			kind: "system",
			seq,
			event: {
				kind: "directive",
				worker,
				excerpt: post.text.replace(/\s+/g, " ").trim().slice(0, 200),
			},
		};
	}
	return {
		kind: "message",
		seq,
		from: workerIdOf(post.authorWorkerId),
		to: (post.to ?? []).map((name) => recipientId(name, workers)),
		intent: post.source === "auto-return" ? "reply" : post.intent,
		text: post.text,
	};
}

/** 蜂后给每只工蜂的第一条派工说明；一次遍历建表，避免按工蜂数反复扫描整块留言板。 */
function coordinatorBriefs(session: SwarmSessionDocument): ReadonlyMap<string, string> {
	const briefs = new Map<string, string>();
	for (const post of session.board) {
		if (post.system) continue;
		if (post.source && post.source !== "model") continue;
		if (post.authorWorkerId !== session.coordinator.id) continue;
		for (const recipient of post.to ?? []) {
			if (!briefs.has(recipient)) briefs.set(recipient, post.text);
		}
	}
	return briefs;
}

function workerBrief(
	session: SwarmSessionDocument,
	worker: SwarmWorker,
	briefs: ReadonlyMap<string, string>,
): string | null {
	const brief = briefs.get(worker.handle);
	if (brief !== undefined) return brief;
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
	const briefs = coordinatorBriefs(session);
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
			brief: workerBrief(session, worker, briefs),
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
	const orderedBoard = [...session.board].sort(
		(left, right) => (left.seq ?? 0) - (right.seq ?? 0) || left.timestamp - right.timestamp,
	);
	const posts: SwarmPostView[] = orderedBoard.flatMap((post): SwarmPostView[] => {
		const seq = post.seq ?? ++generatedSeq;
		const view = boardPostView(post, seq, coordinatorId, session.workers);
		return view ? [view] : [];
	});

	const running = session.status === "running";
	const callouts: SwarmCallout[] = [];
	if (running) {
		// 与上游一致：蜂巢图上的流线表达「谁刚给谁发了消息、对方还没回应」。
		// 模型帖子（包括任务分配这类 inform）都开始一条流线，目标一发言就结束它；
		// 不再只看 deliveries 里 pending 的 question，否则正常干活期间图上没有流线。
		const calloutIndex = new Map<string, number>();
		const removeTarget = (targetId: string): void => {
			for (let index = callouts.length - 1; index >= 0; index -= 1) {
				const callout = callouts[index];
				if (!callout || callout.to !== targetId) continue;
				callouts.splice(index, 1);
			}
			calloutIndex.clear();
			callouts.forEach((callout, index) => {
				calloutIndex.set(`${callout.from}>${callout.to}`, index);
			});
		};
		for (const post of orderedBoard) {
			if (post.source === "system" || post.source === "user-directive" || post.system) continue;
			const authorId = workerIdOf(post.authorWorkerId);
			removeTarget(authorId);
			const source = post.source ?? "model";
			if (source !== "model") continue;
			const rawTargets =
				post.to ?? (post.deliveries ?? []).map((delivery) => delivery.recipientId ?? delivery.recipient);
			for (const rawTarget of rawTargets) {
				if (rawTarget === "all" || rawTarget === "user") continue;
				if (rawTarget === post.authorWorkerId) continue;
				const toId = recipientId(rawTarget, session.workers);
				if (toId === authorId) continue;
				const target = session.workers.find((worker) => worker.id === toId || worker.handle === toId);
				if (target?.state === "retired") continue;
				const key = `${authorId}>${toId}`;
				const existing = calloutIndex.get(key);
				const callout: SwarmCallout = { from: authorId, to: toId, intent: post.intent };
				if (existing === undefined) {
					calloutIndex.set(key, callouts.length);
					callouts.push(callout);
				} else {
					callouts[existing] = callout;
				}
			}
		}
	}

	const ended = session.status === "completed" || session.status === "failed" || session.status === "cancelled";

	return {
		coordinator: { state: running ? "thinking" : "standby" },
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
