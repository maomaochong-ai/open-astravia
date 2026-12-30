import type { SwarmSessionDocument } from "@astravia/agent-swarm";
import { isSwarmMergeReady } from "@astravia/agent-swarm";
import {
	isSessionError,
	type PromptAttachmentRef,
	RUNTIME_ERROR_CODES,
	type RuntimeHost,
} from "@astravia/runtime-core";
import type { SessionContextRecord } from "@astravia/runtime-core/kernel";
import { getAppLogger } from "../logger.js";
import type { SwarmSessionStateRepository } from "./swarm-session-state-repository.js";

const log = getAppLogger("agent-swarm-turns");

/** 工蜂全部结束时的合并触发指令。 */
const MERGE_INSTRUCTION =
	"All workers have finished their tasks. Review their results, mark accepted tasks done with swarm_tasks, land their working copies with swarm_land (conflicts come back with the worker asked to resolve them; land again afterwards), then end the swarm with swarm_end and a short summary for the user.";

/** 合并同一批到达的自动消息的等待窗口：几毫秒内到达的回送 / 合并指令合并成一次回合。 */
const DELIVERY_BATCH_WINDOW_MS = 25;
/** 投递时遇到其它输入抢先启动回合的退避上限，避免无界地每 25ms 自旋。 */
const DELIVERY_BUSY_RETRY_MAX_MS = 1_000;

/**
 * 发给蜂后的自动消息（工蜂回送、合并指令）只进入模型上下文，不在对话区显示为
 * 用户气泡；否则留言板帖文与系统指令会像用户发送的消息一样混进聊天记录。
 */
function swarmDeliveryRecord(text: string): SessionContextRecord {
	return {
		type: "swarm-delivery",
		content: [{ type: "text", text }],
		modelVisible: true,
		display: false,
	};
}

function isRuntimeBusyError(error: unknown): boolean {
	return isSessionError(error) && error.code === RUNTIME_ERROR_CODES.SESSION_BUSY;
}

interface PendingDeliveries {
	readonly texts: string[];
	readonly waiters: Array<{ resolve: () => void; reject: (error: unknown) => void }>;
}

export interface SwarmTurnCoordinatorOptions {
	readonly runtime: () => RuntimeHost;
	readonly sessionState: SwarmSessionStateRepository;
	readonly readSession: (sessionId: string) => Promise<SwarmSessionDocument>;
	readonly publishSessionUpdated?: (session: SwarmSessionDocument) => void;
}

/**
 * Owns swarm request admission and turn running.
 *
 * 流式模型：`send` 只登记用户消息并异步启动蜂后回合，立即返回；
 * 蜂后在回合里调用 swarm_spawn 派工蜂，任务由 {@link SwarmWorkerPool} 经
 * `runtime-subagents` 调度；工蜂并行跑完后由完成通知重新唤醒蜂后做落地合并。
 * 渲染端靠 publishSessionUpdated 感知进度。
 *
 * 自动消息（工蜂回送、留言板投递、合并指令）按蜂巢排队并合并：蜂后忙碌期间到达的
 * 多条消息等当前回合结束后作为一条隐藏上下文一次投递，避免每个工蜂回送各开一个
 * 蜂后回合、反复重读整段对话而浪费 token。
 */
export class SwarmTurnCoordinator {
	private readonly mergeInFlight = new Set<string>();
	/** 已结束/已删除的蜂巢：不再投递任何自动消息。 */
	private readonly endedSessions = new Set<string>();
	/** 正等着蜂后回合结束再投递的自动消息（按蜂巢分组），蜂巢结束时立即放行让循环退出。 */
	private readonly idleWaiters = new Map<string, Set<() => void>>();
	/** 排队中的自动消息；同一窗口到期的文本合成一次投递。 */
	private readonly pendingDeliveries = new Map<string, PendingDeliveries>();
	private readonly deliveryLoops = new Set<string>();

	constructor(private readonly options: SwarmTurnCoordinatorOptions) {}

	/**
	 * 蜂巢已结束或被删除：之后的蜂巢自动消息（合并指令、工蜂回送）一律不再投递，
	 * 正在等蜂后空闲的也立即放行并重新检查。`swarm_end` 可以在工蜂尚未全部回报时
	 * 执行；不拦住这些旧消息的话，它们会在蜂后角色已释放、蜂巢工具已隐藏之后
	 * 才启动新回合，模型只能看到一句「去调 swarm_tasks / swarm_end」。
	 */
	cancelQueuedPrompts(sessionId: string): void {
		this.endedSessions.add(sessionId);
		const waiters = this.idleWaiters.get(sessionId);
		if (waiters) {
			this.idleWaiters.delete(sessionId);
			for (const wake of waiters) wake();
		}
		this.resolvePending(sessionId);
	}

	/** 蜂巢恢复运行后重新允许把合并指令、工蜂回送等自动消息投递给蜂后。 */
	resumeSession(sessionId: string): void {
		this.endedSessions.delete(sessionId);
	}

	/** 登记一条用户消息并异步启动蜂后回合；立即返回当前会话快照。 */
	async send(
		sessionId: string,
		input: { readonly text: string; readonly attachments?: readonly PromptAttachmentRef[] },
	): Promise<SwarmSessionDocument> {
		const session = await this.options.readSession(sessionId);
		void this.runCoordinatorTurn(sessionId, input).catch((error: unknown) => {
			log.error("swarm coordinator turn failed", {
				swarmSessionId: sessionId,
				error: error instanceof Error ? error.message : String(error),
			});
		});
		return session;
	}

	async abort(sessionId: string): Promise<void> {
		const session = this.options.sessionState.get(sessionId) ?? (await this.options.readSession(sessionId));
		const runtimeIds = [session.coordinator.sessionId, ...session.workers.map((worker) => worker.sessionId)];
		await Promise.allSettled(
			runtimeIds.map(async (runtimeSessionId) => {
				try {
					await this.options.runtime().abort(runtimeSessionId);
				} catch (error) {
					log.warn("swarm runtime could not be aborted", {
						swarmSessionId: sessionId,
						runtimeSessionId,
						errorName: error instanceof Error ? error.name : "UnknownError",
					});
				}
			}),
		);
	}

	/** 把一条投递给蜂后的留言板消息（`question`/回送）异步送进蜂后会话。 */
	deliverToCoordinator(sessionId: string, text: string): void {
		void this.enqueueDelivery(sessionId, text).catch((error: unknown) => {
			log.error("swarm coordinator delivery failed", {
				swarmSessionId: sessionId,
				error: error instanceof Error ? error.message : String(error),
			});
		});
	}

	/** 把一条自动消息放进队列；同一蜂巢已有投递循环在跑时自动并入下一批。 */
	private enqueueDelivery(sessionId: string, text: string): Promise<void> {
		let pending = this.pendingDeliveries.get(sessionId);
		if (!pending) {
			pending = { texts: [], waiters: [] };
			this.pendingDeliveries.set(sessionId, pending);
		}
		const entry = pending;
		entry.texts.push(text);
		const delivered = new Promise<void>((resolve, reject) => {
			entry.waiters.push({ resolve, reject });
		});
		this.startDeliveryLoop(sessionId);
		return delivered;
	}

	private startDeliveryLoop(sessionId: string): void {
		if (this.deliveryLoops.has(sessionId)) return;
		this.deliveryLoops.add(sessionId);
		void this.drainDeliveries(sessionId)
			.catch((error: unknown) => {
				log.error("swarm coordinator delivery failed", {
					swarmSessionId: sessionId,
					error: error instanceof Error ? error.message : String(error),
				});
			})
			.finally(() => {
				this.deliveryLoops.delete(sessionId);
				const pending = this.pendingDeliveries.get(sessionId);
				if (!pending || pending.texts.length === 0) return;
				if (this.endedSessions.has(sessionId)) {
					this.resolvePending(sessionId);
					return;
				}
				this.startDeliveryLoop(sessionId);
			});
	}

	/**
	 * 蜂巢自动消息只在蜂后真正空闲、且蜂巢仍在运行时才启动回合。
	 * 等到空闲后稍等一个短窗口把同时到达的回送 / 合并指令合并成一条隐藏上下文，
	 * 再一次性唤醒蜂后；期间蜂巢结束则直接丢弃且不启动回合。
	 */
	private async drainDeliveries(sessionId: string): Promise<void> {
		const runtime = this.options.runtime();
		while (!this.endedSessions.has(sessionId)) {
			const pending = this.pendingDeliveries.get(sessionId);
			if (!pending || pending.texts.length === 0) {
				this.pendingDeliveries.delete(sessionId);
				return;
			}
			const session = await this.options.readSession(sessionId).catch(() => null);
			if (!session || session.status !== "running") {
				this.resolvePending(sessionId);
				return;
			}
			const coordinatorSessionId = session.coordinator.sessionId;
			if (runtime.getState(coordinatorSessionId).isStreaming) {
				await this.waitForCoordinatorIdle(sessionId, coordinatorSessionId);
				continue;
			}
			if (pending.texts.length === 1) {
				await delay(DELIVERY_BATCH_WINDOW_MS);
				if (this.endedSessions.has(sessionId)) break;
			}
			const batch = this.pendingDeliveries.get(sessionId);
			if (!batch || batch.texts.length === 0) {
				this.pendingDeliveries.delete(sessionId);
				return;
			}
			this.pendingDeliveries.delete(sessionId);
			try {
				const delivered = await this.deliverBatch(runtime, sessionId, coordinatorSessionId, batch.texts);
				if (!delivered) {
					// 蜂巢在重试期间结束：消息已无意义，直接放行等待方，不记错误。
					for (const waiter of batch.waiters) waiter.resolve();
					return;
				}
				for (const waiter of batch.waiters) waiter.resolve();
			} catch (error) {
				for (const waiter of batch.waiters) waiter.reject(error);
			}
		}
		this.resolvePending(sessionId);
	}

	private async deliverBatch(
		runtime: RuntimeHost,
		sessionId: string,
		coordinatorSessionId: string,
		texts: readonly string[],
	): Promise<boolean> {
		const text = texts.join("\n\n");
		let retryDelay = DELIVERY_BATCH_WINDOW_MS;
		while (!this.endedSessions.has(sessionId)) {
			try {
				await runtime.deliverSessionContext(coordinatorSessionId, [swarmDeliveryRecord(text)], "triggerTurn");
				return true;
			} catch (error) {
				if (!isRuntimeBusyError(error)) throw error;
				// 检查空闲与投递之间有其它输入抢先启动了回合：退避重试，但不无界自旋。
				await delay(retryDelay);
				retryDelay = Math.min(retryDelay * 2, DELIVERY_BUSY_RETRY_MAX_MS);
			}
		}
		return false;
	}

	private resolvePending(sessionId: string): void {
		const pending = this.pendingDeliveries.get(sessionId);
		if (!pending) return;
		this.pendingDeliveries.delete(sessionId);
		for (const waiter of pending.waiters) waiter.resolve();
	}

	/** 等蜂后当前回合结束（或蜂巢被结束/删除而提前叫醒）。 */
	private waitForCoordinatorIdle(sessionId: string, coordinatorSessionId: string): Promise<void> {
		const runtime = this.options.runtime();
		return new Promise<void>((resolve) => {
			let settled = false;
			let unsubscribe: (() => void) | undefined;
			const waiters = this.idleWaiters.get(sessionId) ?? new Set<() => void>();
			const finish = (): void => {
				if (settled) return;
				settled = true;
				unsubscribe?.();
				waiters.delete(finish);
				if (waiters.size === 0) this.idleWaiters.delete(sessionId);
				resolve();
			};
			waiters.add(finish);
			this.idleWaiters.set(sessionId, waiters);
			unsubscribe = runtime.subscribe(coordinatorSessionId, (event) => {
				if (
					event.type === "conversation.turn.completed" ||
					event.type === "conversation.turn.cancelled" ||
					event.type === "conversation.turn.failed"
				) {
					finish();
				}
			});
			// 订阅与首次检查之间回合可能刚好结束，再查一次避免漏掉事件。
			if (!runtime.getState(coordinatorSessionId).isStreaming) finish();
		});
	}

	private async runCoordinatorTurn(
		sessionId: string,
		input: { readonly text: string; readonly attachments?: readonly PromptAttachmentRef[] },
	): Promise<void> {
		const session = await this.options.readSession(sessionId);
		await this.options.runtime().promptWhenAvailable(
			session.coordinator.sessionId,
			{
				text: input.text,
				...(input.attachments?.length ? { attachments: [...input.attachments] } : {}),
			},
			undefined,
		);
		// 蜂后可能在拆解后、工蜂内联完成时已可合并（极少见但可能）：补一次合并检查。
		await this.promptCoordinatorToMergeIfReady(sessionId);
	}

	/** 完成通知：所有任务到终态且蜂巢仍在运行、尚未安排合并时，重新唤醒蜂后。 */
	async promptCoordinatorToMergeIfReady(sessionId: string): Promise<void> {
		if (this.mergeInFlight.has(sessionId)) return;
		const session = await this.options.readSession(sessionId);
		if (!isSwarmMergeReady(session)) return;
		this.mergeInFlight.add(sessionId);
		try {
			await this.enqueueDelivery(sessionId, MERGE_INSTRUCTION);
		} finally {
			this.mergeInFlight.delete(sessionId);
		}
	}
}

function delay(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}
