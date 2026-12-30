import type { SwarmSessionDocument, SwarmTask, SwarmWorker } from "@astravia/agent-swarm";
import type { Message } from "@astravia/ai";
import { CODING_AGENT_MODEL_AUTHORED_PROMPT_METADATA_KEY } from "@astravia/coding-agent/runtime";
import type { RuntimeHost, SessionEvent, SessionExecutionMode } from "@astravia/runtime-core";
import {
	type SubagentChildHandle,
	SubagentCoordinator,
	type SubagentSnapshot,
	type SubagentSpawnRequest,
	type SubagentTypeDefinition,
	type SubagentTypeRegistryLike,
	type SubagentUsageSnapshot,
} from "@astravia/runtime-subagents";

export const SWARM_WORKER_AGENT_TYPE = "swarm-worker";

const SWARM_WORKER_TYPE: SubagentTypeDefinition<undefined> = {
	id: SWARM_WORKER_AGENT_TYPE,
	label: "Swarm worker",
	description: "A swarm worker that works on its own task brief in its working copy.",
	profile: undefined,
};

const WORKER_TYPE_REGISTRY: SubagentTypeRegistryLike<undefined> = {
	get: (id) => (id === SWARM_WORKER_TYPE.id ? SWARM_WORKER_TYPE : undefined),
	list: () => [SWARM_WORKER_TYPE],
	ids: () => [SWARM_WORKER_TYPE.id],
};

interface DispatchedTask {
	readonly workerId: string;
	/** The task record this turn is working on; absent for a wake/direct-message turn. */
	readonly taskId?: string;
}

interface QueuedTurn {
	readonly workerId: string;
	readonly workerHandle: string;
	readonly taskId?: string;
	readonly message: string;
}

export interface SwarmWorkerPoolOptions {
	readonly parentSessionId: string;
	readonly maxConcurrent?: number;
	readonly executionMode?: SessionExecutionMode;
	/** Read the execution mode each time a worker session opens, so settings or parent mode changes apply. */
	readonly readExecutionMode?: () => SessionExecutionMode;
	readonly runtime: () => RuntimeHost;
	readonly createWorkerRuntime: (
		session: SwarmSessionDocument,
		worker: SwarmWorker,
		executionMode: SessionExecutionMode,
	) => Promise<{ sessionId: string; sessionPath?: string }>;
	readonly readSession: () => SwarmSessionDocument;
	readonly persist: (session: SwarmSessionDocument) => Promise<void>;
	/**
	 * 在蜂巢状态互斥队列内读改写；提供时优先于 readSession/persist 两段式更新，
	 * 避免工蜂状态投影与其他蜂巢写入互相覆盖。
	 */
	readonly updateSession?: (transform: (current: SwarmSessionDocument) => SwarmSessionDocument) => Promise<void>;
	/** 所有工蜂回合到终态且没有待派工作时调用（用于重新唤醒蜂后做合并）。 */
	readonly onSettled?: () => void;
	/** 工蜂回合结束时回调，用于把最终回复自动回送到留言板并唤醒蜂后。 */
	readonly onWorkerTurnEnded?: (input: {
		readonly workerId: string;
		readonly finalText?: string;
		readonly errorMessage?: string;
		readonly status: SubagentSnapshot["status"];
	}) => void | Promise<void>;
	readonly onError?: (error: unknown, operation: string) => void;
}

/**
 * 蜂巢的工蜂调度器：把工蜂执行交给 `runtime-subagents` 的 {@link SubagentCoordinator}。
 *
 * - 每只工蜂只开一个持久的子会话（稳定 taskName），同一工蜂的后续任务、唤醒与私信
 *   都经 `followUp` 复用它：工蜂保留此前上下文，查看记录也能看到完整工作过程。
 * - 每只工蜂同一时间只跑一个回合；任务与唤醒在池内排队，按 `maxConcurrent` 限制同时
 *   工作的工蜂数，超出上限的任务留在 `queued`（待命态），不占并发也不跑模型。
 * - 工蜂子会话在首次派工时才创建；没有任务的工蜂就是待命态。
 * - 子会话的 `agent_end` 会让该任务到达终态，全部结束且无待派工作时回调 {@link SwarmWorkerPoolOptions.onSettled}。
 */
export class SwarmWorkerPool {
	private readonly coordinator: SubagentCoordinator<undefined>;
	private readonly dispatched = new Map<string, DispatchedTask>();
	/** 每只工蜂当前使用的子代理 taskName；稳定复用，仅在旧句柄不可恢复时换新名。 */
	private readonly workerRuns = new Map<string, string>();
	private readonly queue: QueuedTurn[] = [];
	private readonly startingWorkers = new Set<string>();
	/** 暂停/停止期间挂起队列：即使通知早于状态落盘到达，也不会启动下一只工蜂。 */
	private suspended = false;
	private maxConcurrent: number;
	private mutationTail: Promise<void> = Promise.resolve();
	private disposed = false;

	constructor(private readonly options: SwarmWorkerPoolOptions) {
		this.maxConcurrent = options.maxConcurrent ?? 3;
		this.coordinator = new SubagentCoordinator<undefined>({
			parentSessionId: options.parentSessionId,
			typeRegistry: WORKER_TYPE_REGISTRY,
			maxConcurrent: this.maxConcurrent,
			// 工蜂的首条用户消息就是任务简报本身，不套 <subagent_task> 信封（查看记录里也不该出现）。
			formatInitialMessage: (_snapshot, message) => message,
			onError: options.onError,
			onUpdate: () => {
				void this.project();
			},
			onNotify: (agents) => {
				void this.handleNotifications(agents);
			},
			factory: {
				create: async (request) => this.createChild(request),
			},
		});
	}

	/** 同步设置页修改的并发上限；调高后立即启动排队中的工蜂。 */
	setMaxConcurrent(maxConcurrent: number): void {
		if (this.disposed) return;
		this.coordinator.setMaxConcurrent(maxConcurrent);
		this.maxConcurrent = maxConcurrent;
		this.drainQueue();
	}

	/** 把任务表派给工蜂子会话；同一工蜂已有回合时排队，超并发上限的任务留在待命。 */
	async dispatch(_session: SwarmSessionDocument, tasks: readonly SwarmTask[]): Promise<void> {
		this.suspended = false;
		const session = this.options.readSession();
		for (const task of tasks) {
			const worker = session.workers.find((candidate) => candidate.id === task.assignedWorkerId);
			if (!worker) throw new Error(`Swarm worker not found: ${task.assignedWorkerId ?? "(unassigned)"}`);
			// 暂停恢复可能对同一任务重复派发：已在队列里的任务不重复入队。
			if (this.queue.some((entry) => entry.taskId === task.id)) continue;
			this.queue.push({
				workerId: worker.id,
				workerHandle: worker.handle,
				taskId: task.id,
				message: task.objective,
			});
		}
		this.drainQueue();
	}

	/** 把一条投递给工蜂的消息作为一次唤醒派进子会话（不新增任务表项）。 */
	async wake(session: SwarmSessionDocument, workerId: string, text: string): Promise<void> {
		this.suspended = false;
		const worker = session.workers.find((candidate) => candidate.id === workerId);
		if (!worker) throw new Error(`Swarm worker not found: ${workerId}`);
		if (worker.state === "retired") throw new Error(`Swarm worker is retired: ${worker.handle}`);
		this.queue.push({ workerId: worker.id, workerHandle: worker.handle, message: text });
		this.drainQueue();
	}

	interruptAll(): void {
		this.suspended = true;
		try {
			this.coordinator.interruptAll();
		} catch {
			// 已释放的池不需要再中断。
		}
	}

	async dispose(): Promise<void> {
		if (this.disposed) return;
		this.disposed = true;
		this.queue.length = 0;
		await this.coordinator.dispose();
		await this.mutationTail.catch(() => undefined);
	}

	/** 按并发上限与工蜂空闲状态启动队列里能开的回合。 */
	private drainQueue(): void {
		if (this.disposed || this.suspended) return;
		if (this.options.readSession().status !== "running") return;
		while (this.queue.length > 0 && this.activeWorkerCount() < this.maxConcurrent) {
			const index = this.queue.findIndex((entry) => !this.isWorkerBusy(entry.workerId));
			if (index < 0) return;
			const [entry] = this.queue.splice(index, 1);
			if (!entry) return;
			this.startEntry(entry);
		}
	}

	private activeWorkerCount(): number {
		const active = new Set<string>(this.startingWorkers);
		for (const [workerId, taskName] of this.workerRuns) {
			const snapshot = this.coordinator.get(taskName);
			if (snapshot && !isTerminalStatus(snapshot.status)) active.add(workerId);
		}
		return active.size;
	}

	private isWorkerBusy(workerId: string): boolean {
		if (this.startingWorkers.has(workerId)) return true;
		const taskName = this.workerRuns.get(workerId);
		if (!taskName) return false;
		const snapshot = this.coordinator.get(taskName);
		return snapshot ? !isTerminalStatus(snapshot.status) : false;
	}

	private startEntry(entry: QueuedTurn): void {
		const session = this.options.readSession();
		const worker = session.workers.find((candidate) => candidate.id === entry.workerId);
		if (!worker || worker.state === "retired") {
			this.options.onError?.(
				new Error(
					worker ? `Swarm worker is retired: ${worker.handle}` : `Swarm worker not found: ${entry.workerId}`,
				),
				"start worker turn",
			);
			this.drainQueue();
			return;
		}
		this.startingWorkers.add(worker.id);
		const existingName = this.workerRuns.get(worker.id);
		const existing = existingName ? this.coordinator.get(existingName) : undefined;
		// 已完成或中断的运行保留子会话句柄，followUp 会复用同一会话（上下文与记录连续）；
		// 失败会释放句柄，只能给这只工蜂开一个新的子会话。
		if (existingName && existing && existing.status !== "failed") {
			this.dispatched.set(existingName, dispatchedMeta(worker.id, entry.taskId));
			void this.coordinator
				.followUp(existingName, entry.message)
				.catch(async () => {
					this.dispatched.delete(existingName);
					await this.spawnWorkerRun(worker.id, entry);
				})
				.catch((error: unknown) => this.options.onError?.(error, "start worker turn"))
				.finally(() => {
					this.startingWorkers.delete(worker.id);
					this.drainQueue();
				});
			return;
		}
		if (existingName && existing?.status === "failed") this.dispatched.delete(existingName);
		void this.spawnWorkerRun(worker.id, entry)
			.catch((error: unknown) => this.options.onError?.(error, "start worker turn"))
			.finally(() => {
				this.startingWorkers.delete(worker.id);
				this.drainQueue();
			});
	}

	private async spawnWorkerRun(workerId: string, entry: QueuedTurn): Promise<void> {
		const taskName = this.nextWorkerTaskName(workerId);
		this.workerRuns.set(workerId, taskName);
		this.dispatched.set(taskName, dispatchedMeta(workerId, entry.taskId));
		const request: SubagentSpawnRequest = {
			taskName,
			agentType: SWARM_WORKER_AGENT_TYPE,
			message: entry.message,
			title: entry.workerHandle,
		};
		await this.coordinator.spawn(request);
	}

	private nextWorkerTaskName(workerId: string): string {
		const base = `worker_${workerId.toLowerCase().replace(/[^a-z0-9]/g, "_")}`;
		if (!this.coordinator.get(base)) return base;
		let attempt = 0;
		while (true) {
			attempt += 1;
			const candidate = `${base}_${attempt}`;
			if (!this.coordinator.get(candidate)) return candidate;
		}
	}

	private async handleNotifications(agents: readonly SubagentSnapshot[]): Promise<void> {
		await this.project();
		for (const agent of agents) {
			const meta = this.dispatched.get(agent.taskName);
			if (!meta) continue;
			await this.options.onWorkerTurnEnded?.({
				workerId: meta.workerId,
				...(agent.finalText !== undefined ? { finalText: agent.finalText } : {}),
				...(agent.errorMessage ? { errorMessage: agent.errorMessage } : {}),
				status: agent.status,
			});
		}
		this.drainQueue();
		if (!this.hasPendingWork()) this.options.onSettled?.();
	}

	private hasPendingWork(): boolean {
		if (this.queue.length > 0 || this.startingWorkers.size > 0) return true;
		return this.activeWorkerCount() > 0;
	}

	private async createChild(request: SubagentSpawnRequest): Promise<SubagentChildHandle> {
		const meta = this.dispatched.get(request.taskName);
		if (!meta) throw new Error(`Unknown swarm task dispatch: ${request.taskName}`);
		const session = this.options.readSession();
		const worker = session.workers.find((candidate) => candidate.id === meta.workerId);
		if (!worker) throw new Error(`Swarm worker not found: ${meta.workerId}`);
		const executionMode = this.options.readExecutionMode?.() ?? this.options.executionMode ?? "full-access";
		const created = await this.options.createWorkerRuntime(session, worker, executionMode);
		await this.mutate((current) => ({
			...current,
			workers: current.workers.map((candidate) =>
				candidate.id === worker.id
					? {
							...candidate,
							sessionId: created.sessionId,
							...(created.sessionPath ? { sessionPath: created.sessionPath } : {}),
						}
					: candidate,
			),
			updatedAt: Date.now(),
		}));
		return createSwarmWorkerChildHandle({
			runtime: this.options.runtime(),
			sessionId: created.sessionId,
			...(created.sessionPath ? { sessionFile: created.sessionPath } : {}),
		});
	}

	/** 把子代理状态投影到蜂群文档（任务 + 工蜂状态）；无变化时不写盘。 */
	private project(): Promise<void> {
		// 投影回调是异步排队的；执行时必须读当前快照，不能被排队前的运行中快照覆盖暂停或恢复后的状态。
		return this.mutate((current) => applySnapshots(current, this.coordinator.list(), this.dispatched));
	}

	private mutate(transform: (current: SwarmSessionDocument) => SwarmSessionDocument): Promise<void> {
		const run = this.mutationTail.then(async () => {
			if (this.options.updateSession) {
				await this.options.updateSession(transform);
				return;
			}
			const current = this.options.readSession();
			const next = transform(current);
			if (next === current) return;
			await this.options.persist(next);
		});
		this.mutationTail = run.catch(() => undefined);
		return run;
	}
}

function dispatchedMeta(workerId: string, taskId: string | undefined): DispatchedTask {
	return taskId ? { workerId, taskId } : { workerId };
}

function isTerminalStatus(status: SubagentSnapshot["status"]): boolean {
	return status === "completed" || status === "failed" || status === "interrupted";
}

function applySnapshots(
	current: SwarmSessionDocument,
	agents: readonly SubagentSnapshot[],
	dispatched: ReadonlyMap<string, DispatchedTask>,
): SwarmSessionDocument {
	let changed = false;
	let tasks = current.tasks;
	let workers = current.workers;
	for (const agent of agents) {
		const meta = dispatched.get(agent.taskName);
		if (!meta) continue;
		const taskState = taskStateFor(agent.status);
		const workerState = workerStateFor(agent.status);
		const task = meta.taskId ? tasks.find((candidate) => candidate.id === meta.taskId) : undefined;
		if (task && taskState && task.state !== taskState && isForwardTaskTransition(task.state, taskState)) {
			tasks = tasks.map((candidate) =>
				candidate.id === task.id ? { ...candidate, state: taskState, updatedAt: Date.now() } : candidate,
			);
			changed = true;
		}
		const worker = workers.find((candidate) => candidate.id === meta.workerId);
		// 退役是终态：迟到的子代理状态更新不能把已退役工蜂重新标成运行或完成。
		const workerMoves =
			worker !== undefined &&
			worker.state !== "retired" &&
			workerState !== null &&
			(workerState === "running" || isForwardWorkerTransition(worker.state, workerState));
		if (worker && workerState !== null && worker.state !== workerState && workerMoves) {
			workers = workers.map((candidate) => {
				if (candidate.id !== worker.id) return candidate;
				if (workerState === "running") return { ...candidate, state: workerState, unfinishedTurn: false };
				if (workerState === "completed" || workerState === "failed") {
					const { waitingFor: _waitingFor, ...rest } = candidate;
					return { ...rest, state: workerState, unfinishedTurn: false };
				}
				return { ...candidate, state: workerState };
			});
			changed = true;
		}
	}
	if (!changed) return current;
	return { ...current, tasks, workers, updatedAt: Date.now() };
}

function taskStateFor(status: SubagentSnapshot["status"]): SwarmTask["state"] | null {
	// 子代理被中断（暂停）或请求失败都不代表任务完成或取消：任务状态由完成结果与蜂后的任务表决定。
	switch (status) {
		case "queued":
			return "queued";
		case "pending":
		case "running":
			return "running";
		case "completed":
			return "completed";
		case "failed":
		case "interrupted":
			return null;
	}
}

function workerStateFor(status: SubagentSnapshot["status"]): SwarmWorker["state"] | null {
	// 终态映射与任务一致；retired 由移除动作设置，不会来自子代理状态。中断由暂停/恢复流程维护工蜂状态。
	switch (status) {
		case "queued":
			return "idle";
		case "pending":
		case "running":
			return "running";
		case "completed":
			return "completed";
		case "failed":
			return "failed";
		case "interrupted":
			return null;
	}
}

const TASK_ORDER: Record<SwarmTask["state"], number> = {
	queued: 0,
	running: 1,
	completed: 2,
	failed: 2,
	cancelled: 2,
};
const WORKER_ORDER: Record<SwarmWorker["state"], number> = {
	idle: 0,
	running: 1,
	paused: 1,
	completed: 2,
	failed: 2,
	retired: 3,
};

function isForwardTaskTransition(from: SwarmTask["state"], to: SwarmTask["state"]): boolean {
	return TASK_ORDER[to] > TASK_ORDER[from];
}

function isForwardWorkerTransition(from: SwarmWorker["state"], to: SwarmWorker["state"]): boolean {
	return WORKER_ORDER[to] > WORKER_ORDER[from];
}

function createSwarmWorkerChildHandle(input: {
	readonly runtime: RuntimeHost;
	readonly sessionId: string;
	readonly sessionFile?: string;
}): SubagentChildHandle {
	const { runtime, sessionId } = input;
	let disposed = false;
	// 三种入口（首轮/追加/唤醒）对工蜂都是同一件事：发一条模型撰写、不带用户专属技能副作用的提示。
	const promptWorker = async (text: string): Promise<void> => {
		await runtime.promptWhenAvailable(sessionId, {
			text,
			metadata: { [CODING_AGENT_MODEL_AUTHORED_PROMPT_METADATA_KEY]: true },
		});
	};
	return {
		sessionId,
		...(input.sessionFile ? { sessionFile: input.sessionFile } : {}),
		prompt: promptWorker,
		sendMessage: promptWorker,
		followUp: promptWorker,
		abort: () => {
			void runtime.abort(sessionId).catch(() => undefined);
		},
		waitForIdle: () => waitForIdle(runtime, sessionId),
		isStreaming: () => runtime.getState(sessionId).isStreaming,
		getLastAssistantText: () => lastAssistantText(runtime.getMessages(sessionId)),
		readUsage: () => aggregateUsage(runtime.getMessages(sessionId)),
		dispose: async () => {
			if (disposed) return;
			disposed = true;
			await runtime.disposeSession(sessionId);
		},
		subscribe: (listener) =>
			runtime.subscribe(sessionId, (event) => {
				if (event.type !== "session.lifecycle") return;
				if (event.phase === "agent_start") listener({ type: "agent_start" });
				if (event.phase === "agent_end" || event.phase === "aborted") listener({ type: "agent_end" });
			}),
	};
}

async function waitForIdle(runtime: RuntimeHost, sessionId: string): Promise<void> {
	if (!runtime.getState(sessionId).isStreaming) return;
	await new Promise<void>((resolve) => {
		const unsubscribe = runtime.subscribe(sessionId, (event: SessionEvent) => {
			if (event.type !== "session.lifecycle") return;
			if (event.phase !== "agent_end" && event.phase !== "aborted") return;
			unsubscribe();
			resolve();
		});
	});
}

function lastAssistantText(messages: readonly Message[]): string | undefined {
	const message = [...messages].reverse().find((candidate) => candidate.role === "assistant");
	if (!message || message.role !== "assistant") return undefined;
	return message.content
		.filter((part) => part.type === "text")
		.map((part) => part.text)
		.join("");
}

function aggregateUsage(messages: readonly Message[]): SubagentUsageSnapshot {
	const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costTotal: 0 };
	for (const message of messages) {
		if (message.role !== "assistant") continue;
		usage.input += message.usage.input;
		usage.output += message.usage.output;
		usage.cacheRead += message.usage.cacheRead;
		usage.cacheWrite += message.usage.cacheWrite;
		usage.costTotal += message.usage.cost.total;
	}
	return usage;
}
