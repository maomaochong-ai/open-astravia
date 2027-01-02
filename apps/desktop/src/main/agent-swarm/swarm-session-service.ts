import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { getAstraviaHomePath } from "@astravia/action-rpc";
import {
	AGENT_SWARM_CONFIGURATION,
	type AgentSwarmConfiguration,
	appendBoardMessage,
	appendBoardSystemEvent,
	formatBoardPostForModel,
	isTerminalStatus,
	parseSwarmListSetting,
	parseWorkerMention,
	pauseSwarm,
	resumeSwarm,
	type SendSwarmMessageInput,
	type SwarmEndChoice,
	type SwarmSessionDocument,
	type SwarmWorker,
} from "@astravia/agent-swarm";
import type { AgentPluginRuntimeConfig } from "@astravia/coding-agent/plugin-runtime";
import {
	CODING_AGENT_BACKGROUND_TASKS_READ,
	CODING_AGENT_SWARM_ROLE_SET,
	CODING_AGENT_TODO_READ,
	readCodingAgentBackgroundTasksObservation,
	readCodingAgentTodoObservation,
} from "@astravia/coding-agent/session-extensions";
import type { RuntimeHost, SessionExecutionMode } from "@astravia/runtime-core";
import { stopSessionBackgroundWork } from "../agent-runtime/stop-session-work.js";
import { readSessionSwarmOptOut } from "../conversations/session-swarm-opt-out-store.js";
import { getAppLogger } from "../logger.js";
import { getSharedRuntime } from "../runtime.js";
import { getDesktopRuntimeConfigurationService } from "../runtime-configuration/runtime-configuration-composition.js";
import type { SwarmActivityRegistry } from "./swarm-activity.js";
import { changedPaths, snapshotFingerprint } from "./swarm-landing.js";
import { SwarmRuntimeManager } from "./swarm-runtime-manager.js";
import { type SpawnWorkerDefinition, SwarmRuntimePortImpl, validateWorkerDefinitions } from "./swarm-runtime-port.js";
import { type SwarmSessionConversationPort, SwarmSessionStateRepository } from "./swarm-session-state-repository.js";
import { FileSwarmSnapshotStore } from "./swarm-snapshot-store.js";
import { createSwarmToolRegistrations } from "./swarm-tool-registration.js";
import { SwarmTurnCoordinator } from "./swarm-turn-coordinator.js";
import { SwarmWorkerPool } from "./swarm-worker-pool.js";
import { applyTree, createWorkingCopy, snapshotTree } from "./swarm-workspace.js";

const log = getAppLogger("agent-swarm-session-service");
const RESERVED_WORKER_NAMES = new Set(["coordinator", "all", "user"]);
/** 暂停/结束后恢复被中断回合的续跑提示，与上游 "Your last turn was cut short. Pick up where you left off." 对齐。 */
const SWARM_RESUME_UNFINISHED_TURN_TEXT = "Your last turn was cut short. Pick up where you left off.";

/** 还能接受工具调用与派工的蜂巢状态；已结束的蜂巢只保留供回看。 */
function isActiveSwarm(session: SwarmSessionDocument): boolean {
	return session.status === "running" || session.status === "paused" || session.status === "ending";
}

/** 蜂后可以空闲，只有仍有工蜂在跑或排队任务未完成时，蜂巢才算「还在干活」。 */
function hasInFlightSwarmWork(session: SwarmSessionDocument): boolean {
	if (session.status !== "running" && session.status !== "ending") return false;
	return (
		session.workers.some((worker) => worker.state === "running") ||
		session.tasks.some((task) => task.state === "queued" || task.state === "running")
	);
}

export interface CreateSwarmSessionOptions {
	readonly cwd: string;
	readonly workspaceMode: "copy" | "shared";
	readonly workerCount: number;
	readonly sessionId?: string;
	readonly executionMode?: SessionExecutionMode;
	/**
	 * 蜂后所在的普通会话（蜂后=普通会话）。提供时不单独开蜂后会话，
	 * 蜂群状态与蜂后 turn 都挂在这个普通会话上；缺省时退回当前「独立蜂后会话」。
	 */
	readonly coordinatorSessionId?: string;
}

export interface SwarmSessionServiceOptions {
	readonly runtime?: () => RuntimeHost;
	readonly rootDirectory?: string;
	readonly publishSessionUpdated?: (session: SwarmSessionDocument) => void;
	readonly readSwarmSettings?: () => AgentSwarmConfiguration;
	readonly readAgentPlugins?: () => AgentPluginRuntimeConfig | undefined;
	readonly activity?: SwarmActivityRegistry;
}

/**
 * 蜂巢会话的 Composition Root：装配状态仓库、端口实现、工具注册、运行时管理器
 * 与回合协调器，并持有会话生命周期。
 */
export class SwarmSessionService {
	private readonly sessionState: SwarmSessionStateRepository;
	private readonly turnCoordinator: SwarmTurnCoordinator;
	private readonly runtimeManager: SwarmRuntimeManager;
	private readonly sessionListeners = new Map<string, Set<(session: SwarmSessionDocument) => void>>();
	/** 按蜂后所在普通会话 id 订阅：在蜂巢 id 尚不存在（首次惰性建巢）前就能收到推送。 */
	private readonly coordinatorListeners = new Map<string, Set<(session: SwarmSessionDocument) => void>>();
	private readonly port: SwarmRuntimePortImpl;
	private readonly swarmTools: ReturnType<typeof createSwarmToolRegistrations>;
	/**
	 * 因惰性建巢被切到只读（plan）权限模式的普通蜂后会话。蜂巢结束或被删除时
	 * 只还原这些会话，不碰用户自己开的 plan 模式。
	 */
	private readonly readOnlyCoordinators = new Set<string>();
	/**
	 * 由蜂巢自己创建的独立蜂后运行时；只有这些会话在删除蜂巢时可释放。
	 * 惰性建巢时蜂后就是用户正在用的普通会话，绝不能按这个集合之外的推断去销毁。
	 */
	private readonly ownedCoordinatorSessions = new Set<string>();
	/** 每个蜂巢一个 runtime-subagents 工蜂调度池（按蜂巢会话 id 缓存）。 */
	private readonly workerPools = new Map<string, SwarmWorkerPool>();
	private readonly swarmExecutionModes = new Map<string, SessionExecutionMode>();
	/** 工蜂子会话的待办与后台等待观测订阅，按运行时会话 id 索引。 */
	private readonly workerRuntimeWatchers = new Map<string, () => void>();
	/**
	 * 每次暂停/恢复/删除递增的世代号：后台的重派/唤醒任务只在自己的世代仍然有效时继续，
	 * 避免用户快速「继续 → 停止 → 继续」后旧循环把工蜂重复唤醒。
	 */
	private readonly workGenerations = new Map<string, number>();

	constructor(private readonly options: SwarmSessionServiceOptions) {
		const conversationPort: SwarmSessionConversationPort = {
			readSessionDocument: (sessionId) => this.getRuntime().readSessionDocument(sessionId),
			appendSessionMetadataEntry: (sessionId, customType, data) =>
				this.getRuntime().appendSessionMetadataEntry(sessionId, customType, data),
		};
		this.sessionState = new SwarmSessionStateRepository(conversationPort, {
			onIssue: (message) => log.warn("swarm state record skipped", { message }),
			snapshots: new FileSwarmSnapshotStore(join(this.swarmRoot(), "snapshots")),
		});
		this.turnCoordinator = new SwarmTurnCoordinator({
			runtime: () => this.getRuntime(),
			sessionState: this.sessionState,
			readSession: (sessionId) => this.readSession(sessionId),
			publishSessionUpdated: (session) => this.publishSessionUpdated(session),
		});
		this.port = this.buildPort();
		this.swarmTools = createSwarmToolRegistrations(this.port);
		this.runtimeManager = new SwarmRuntimeManager({
			runtime: () => this.getRuntime(),
			createSwarmToolRegistrations: () => this.swarmTools,
			readAgentPlugins: this.options.readAgentPlugins,
			commandSafety: () => {
				const settings = this.swarmSettings();
				return {
					dangerousCommandFlags: parseSwarmListSetting(settings.dangerousCommandFlags),
					sandboxReadOnlyPaths: parseSwarmListSetting(settings.sandboxReadOnlyPaths),
				};
			},
		});
	}

	private getRuntime(): RuntimeHost {
		return this.options.runtime?.() ?? getSharedRuntime();
	}

	private swarmRoot(): string {
		return this.options.rootDirectory ?? join(getAstraviaHomePath(), "agent-swarm");
	}

	/** 读取当前蜂巢设置；配置不可用时回退到产品默认值。 */
	private swarmSettings(): AgentSwarmConfiguration {
		try {
			return this.options.readSwarmSettings?.() ?? getDesktopRuntimeConfigurationService().readSwarmSettings();
		} catch (error) {
			log.warn("swarm settings could not be read; using defaults", {
				errorName: error instanceof Error ? error.name : "UnknownError",
			});
			return AGENT_SWARM_CONFIGURATION.defaultValue;
		}
	}

	/** 设置页可关闭蜂巢；关闭后新会话不再注入蜂巢工具，已有会话的蜂巢状态仍可查看。 */
	isSwarmEnabled(): boolean {
		return this.swarmSettings().enabled;
	}

	/** 订阅某个蜂巢会话的状态变化；返回取消订阅函数。 */
	subscribe(sessionId: string, listener: (session: SwarmSessionDocument) => void): () => void {
		const listeners = this.sessionListeners.get(sessionId) ?? new Set<(session: SwarmSessionDocument) => void>();
		listeners.add(listener);
		this.sessionListeners.set(sessionId, listeners);
		return () => {
			listeners.delete(listener);
			if (listeners.size === 0) this.sessionListeners.delete(sessionId);
		};
	}

	/**
	 * 订阅某个协调者会话下所有蜂巢的状态变化；返回取消订阅函数。
	 * 协调者在首次 `create` / `ensureSwarmLocked` 之前就能订阅，不必先知道蜂巢 id。
	 */
	subscribeCoordinator(coordinatorSessionId: string, listener: (session: SwarmSessionDocument) => void): () => void {
		const listeners =
			this.coordinatorListeners.get(coordinatorSessionId) ?? new Set<(session: SwarmSessionDocument) => void>();
		listeners.add(listener);
		this.coordinatorListeners.set(coordinatorSessionId, listeners);
		return () => {
			listeners.delete(listener);
			if (listeners.size === 0) this.coordinatorListeners.delete(coordinatorSessionId);
		};
	}

	private syncSwarmActivity(): void {
		this.options.activity?.reportWorkingCoordinatorSessions(this.workingCoordinatorSessionIds());
	}

	private publishSessionUpdated(session: SwarmSessionDocument): void {
		this.syncSwarmActivity();
		this.options.publishSessionUpdated?.(session);
		// 快照遍历：监听器可能在回调里退订，且不应影响同一轮的其他订阅者。
		const notify = (listeners: Iterable<(session: SwarmSessionDocument) => void>): void => {
			for (const listener of [...listeners]) {
				try {
					listener(session);
				} catch {
					// 监听器抛错不影响已持久化的状态转换。
				}
			}
		};
		notify(this.sessionListeners.get(session.id) ?? []);
		const coordinatorSessionId = session.coordinator.sessionId;
		if (coordinatorSessionId) notify(this.coordinatorListeners.get(coordinatorSessionId) ?? []);
	}

	/**
	 * 蜂巢运行时工具注册（会话无关）：端口按来源运行时会话 id 解析蜂群状态，因此同一套
	 * 工具既能挂在独立蜂后会话上，也能挂在普通会话上。供 {@link SwarmRuntimeManager}
	 * 与普通会话的工具装配（desktop-conversation-service）复用。
	 */
	toolRegistrations(): ReturnType<typeof createSwarmToolRegistrations> {
		return this.swarmTools;
	}

	/** 在锁内重新读取最新状态再应用变换并持久化；无变化时不写盘。 */
	private mutateSession(
		sessionId: string,
		transform: (current: SwarmSessionDocument) => SwarmSessionDocument,
	): Promise<void> {
		return this.sessionState.exclusive(sessionId, async () => {
			const current = this.sessionState.get(sessionId);
			if (!current) throw new Error(`Swarm session is not loaded: ${sessionId}`);
			const next = transform(current);
			if (next === current) return;
			await this.persistSession(next);
		});
	}

	private buildPort(): SwarmRuntimePortImpl {
		return new SwarmRuntimePortImpl({
			findSessionByRuntimeSessionId: (runtimeSessionId) => this.findSessionByRuntimeSessionId(runtimeSessionId),
			exclusive: (sessionId, operation) => this.sessionState.exclusive(sessionId, operation),
			ensureSwarm: (input) => this.ensureSwarm(input),
			addWorkers: (input) => this.addWorkers(input.session, input.workers),
			persist: (session) => this.persistSession(session),
			scheduleWorkerTurns: (session, tasks) => this.getWorkerPool(session).dispatch(session, tasks),
			disposeWorkerSession: (runtimeSessionId) => this.disposeWorkerRuntime(runtimeSessionId),
			interruptWorker: (session, workerId) => {
				const worker = session.workers.find((candidate) => candidate.id === workerId);
				if (!worker?.sessionId) return;
				try {
					const runtime = this.getRuntime();
					if (typeof runtime.abort !== "function") return;
					void runtime.abort(worker.sessionId).catch(() => undefined);
				} catch {
					// 会话不在当前运行时里时无需中断。
				}
			},
			syncWorkerClaims: (session, workerId) => this.runtimeManager.refreshWorkerClaims(session, workerId),
			wakeCoordinator: (session, text) => this.turnCoordinator.deliverToCoordinator(session.id, text),
			wakeWorker: (session, workerId, text) => {
				void this.getWorkerPool(session)
					.wake(session, workerId, text)
					.catch((error: unknown) => {
						log.warn("swarm worker wake failed", {
							swarmSessionId: session.id,
							workerId,
							errorName: error instanceof Error ? error.name : "UnknownError",
						});
					});
			},
			snapshotTree: (dir) => snapshotTree(dir),
			applyTree: (dir, snapshot) => applyTree(dir, snapshot),
			resolveWorkerCopyDir: (session, workerId) =>
				session.workers.find((worker) => worker.id === workerId)?.workingCopyPath,
		});
	}

	/**
	 * 惰性建巢：蜂后所在普通会话还没有蜂群时，用首次 `swarm_spawn` 的工蜂名单现场开巢。
	 * 蜂后就是这只普通会话本身；工蜂在待命态不建运行时，各有（copy 模式下的）工作副本。
	 */
	private ensureSwarm(input: {
		sourceRuntimeSessionId: string;
		goal: string;
		workspace: "copy" | "shared";
		workers: readonly SpawnWorkerDefinition[];
	}): Promise<SwarmSessionDocument> {
		// 首次派工可能并发到达：按来源会话串行化，避免同时建出两个蜂巢。
		return this.sessionState.exclusive(`ensure-swarm:${input.sourceRuntimeSessionId}`, () =>
			this.ensureSwarmLocked(input),
		);
	}

	private async ensureSwarmLocked(input: {
		sourceRuntimeSessionId: string;
		goal: string;
		workspace: "copy" | "shared";
		workers: readonly SpawnWorkerDefinition[];
	}): Promise<SwarmSessionDocument> {
		const existing = this.findSessionByRuntimeSessionId(input.sourceRuntimeSessionId);
		if (existing) return existing;
		const settings = this.swarmSettings();
		if (!settings.enabled) throw new Error("Swarm mode is disabled in settings");
		const maxWorkers = settings.maxWorkersPerSwarm;
		if (input.workers.length > maxWorkers) {
			throw new Error(`A swarm may spawn at most ${maxWorkers} workers (requested ${input.workers.length})`);
		}
		for (const worker of input.workers) {
			if (RESERVED_WORKER_NAMES.has(worker.name)) {
				throw new Error(`Swarm worker name is reserved: ${worker.name}`);
			}
		}
		if (new Set(input.workers.map((worker) => worker.name)).size !== input.workers.length) {
			throw new Error("Swarm worker names must be unique");
		}
		// 工作方式与声明路径的校验必须早于基准快照、工作副本、状态落盘与只读闸门，
		// 否则一次校验失败的首次派工会留下半成品蜂巢。
		validateWorkerDefinitions(input.workspace, [], input.workers);
		this.assertWorkerModelsAvailable(input.sourceRuntimeSessionId, input.workers);
		const cwd = this.getRuntime().readSessionWorkingDirectory(input.sourceRuntimeSessionId);
		if (!cwd) throw new Error("Swarm coordinator session has no working directory");
		const sessionId = randomUUID();
		const root = this.swarmRoot();
		const sessionRoot = join(root, sessionId);
		// 只读/核实工蜂不需要工作副本，只有通用工蜂才需要基准快照。
		const needsBaseSnapshot =
			input.workspace === "copy" && input.workers.some((worker) => (worker.kind ?? "general") === "general");
		const baseSnapshot = needsBaseSnapshot ? await snapshotTree(cwd) : undefined;
		const workerCopies: Record<string, { path: string; kind: "worktree" | "clone" }> = {};
		if (input.workspace === "copy" && baseSnapshot) {
			for (let index = 0; index < input.workers.length; index += 1) {
				const worker = input.workers[index];
				if ((worker?.kind ?? "general") !== "general") continue;
				const workerId = `worker-${index + 1}`;
				const copyDir = join(sessionRoot, "workers", workerId);
				workerCopies[workerId] = await createWorkingCopy(cwd, copyDir, baseSnapshot);
			}
		}
		const now = Date.now();
		const next: SwarmSessionDocument = {
			schemaVersion: 1,
			id: sessionId,
			name: `Swarm ${sessionId.slice(0, 8)}`,
			goal: input.goal,
			cwd,
			workspaceMode: input.workspace,
			status: "running",
			coordinator: { id: `coordinator:${sessionId}`, sessionId: input.sourceRuntimeSessionId },
			workers: input.workers.map((worker, index) => {
				const workerId = `worker-${index + 1}`;
				const copy = workerCopies[workerId];
				return {
					id: workerId,
					handle: worker.name,
					sessionId: "",
					kind: worker.kind ?? "general",
					...(worker.title ? { title: worker.title } : {}),
					...(worker.model ? { model: worker.model } : {}),
					...(worker.paths?.length ? { paths: worker.paths } : {}),
					...(worker.todos?.length ? { todos: worker.todos } : {}),
					...(copy ? { workingCopyPath: copy.path, workingCopyKind: copy.kind } : {}),
					...(baseSnapshot && (worker.kind ?? "general") === "general" ? { baseSnapshot } : {}),
					state: "idle" as const,
				};
			}),
			tasks: [],
			board: [],
			createdAt: now,
			updatedAt: now,
		};
		this.swarmExecutionModes.set(
			sessionId,
			this.readSessionExecutionMode(input.sourceRuntimeSessionId) ?? "full-access",
		);
		await this.sessionState.persist(next);
		// 首次惰性建巢与后续写入一样广播：订阅者/远端镜像无需等到下一次轮询。
		this.publishSessionUpdated(next);
		this.engageCoordinatorReadOnlyGate(input.sourceRuntimeSessionId);
		log.info("swarm lazily opened by coordinator session", {
			swarmSessionId: sessionId,
			workerCount: next.workers.length,
			workspaceMode: input.workspace,
		});
		return next;
	}

	/**
	 * 蜂巢开启后追加新工蜂：沿用蜂巢的工作方式与基准快照，受累计工蜂上限约束。
	 * 新工蜂同样处于待命态，首次派工时才创建子会话。
	 */
	private async addWorkers(
		session: SwarmSessionDocument,
		definitions: readonly SpawnWorkerDefinition[],
	): Promise<SwarmSessionDocument> {
		const persisted = this.sessionState.get(session.id);
		// 本次 spawn 可能同时替换了蜂巢目标，保留调用方传入的最新目标。
		const current = persisted
			? session.goal === undefined
				? persisted
				: { ...persisted, goal: session.goal }
			: session;
		const settings = this.swarmSettings();
		const existingHandles = new Set(current.workers.map((worker) => worker.handle));
		for (const definition of definitions) {
			if (RESERVED_WORKER_NAMES.has(definition.name)) {
				throw new Error(`Swarm worker name is reserved: ${definition.name}`);
			}
			if (existingHandles.has(definition.name)) {
				throw new Error(`Duplicate swarm worker handle: ${definition.name}`);
			}
			existingHandles.add(definition.name);
		}
		if (current.workers.length + definitions.length > settings.maxWorkersPerSwarm) {
			throw new Error(
				`A swarm may spawn at most ${settings.maxWorkersPerSwarm} workers (already ${current.workers.length})`,
			);
		}
		validateWorkerDefinitions(current.workspaceMode, current.workers, definitions);
		this.assertWorkerModelsAvailable(current.coordinator.sessionId, definitions);
		const root = this.swarmRoot();
		const sessionRoot = join(root, current.id);
		const baseSnapshot =
			current.workers.find((worker) => worker.baseSnapshot)?.baseSnapshot ??
			(current.workspaceMode === "copy" ? await snapshotTree(current.cwd) : undefined);
		const added: SwarmSessionDocument["workers"][number][] = [];
		let nextIndex = current.workers.length + 1;
		for (const definition of definitions) {
			let workerId = `worker-${nextIndex}`;
			while (
				current.workers.some((worker) => worker.id === workerId) ||
				added.some((worker) => worker.id === workerId)
			) {
				nextIndex += 1;
				workerId = `worker-${nextIndex}`;
			}
			nextIndex += 1;
			const kind = definition.kind ?? "general";
			let copy: { path: string; kind: "worktree" | "clone" } | undefined;
			if (current.workspaceMode === "copy" && baseSnapshot && kind === "general") {
				copy = await createWorkingCopy(current.cwd, join(sessionRoot, "workers", workerId), baseSnapshot);
			}
			added.push({
				id: workerId,
				handle: definition.name,
				sessionId: "",
				kind,
				...(definition.title ? { title: definition.title } : {}),
				...(definition.model ? { model: definition.model } : {}),
				...(definition.paths?.length ? { paths: definition.paths } : {}),
				...(definition.todos?.length ? { todos: definition.todos } : {}),
				...(copy ? { workingCopyPath: copy.path, workingCopyKind: copy.kind } : {}),
				...(baseSnapshot && kind === "general" ? { baseSnapshot } : {}),
				state: "idle",
			});
		}
		const next: SwarmSessionDocument = {
			...current,
			workers: [...current.workers, ...added],
			updatedAt: Date.now(),
		};
		await this.persistSession(next);
		this.runtimeManager.refreshVerifierCopies(next);
		return next;
	}

	/** 普通会话当前的执行模式（沙箱/完全访问）；会话不在运行时返回 undefined。 */
	private readSessionExecutionMode(runtimeSessionId: string): SessionExecutionMode | undefined {
		try {
			return this.getRuntime().getState(runtimeSessionId).executionMode;
		} catch {
			return undefined;
		}
	}

	/** 工蜂继承蜂后会话当前的执行模式；重启后仍按蜂后当前会话模式重建工蜂运行时。 */
	private resolveSwarmExecutionMode(session: SwarmSessionDocument): SessionExecutionMode {
		const mode =
			this.readSessionExecutionMode(session.coordinator.sessionId) ?? this.swarmExecutionModes.get(session.id);
		if (mode) {
			this.swarmExecutionModes.set(session.id, mode);
			return mode;
		}
		return "full-access";
	}

	/**
	 * 派工前校验显式指定的模型：认不出就整次失败并列出可用模型，不先开工作副本再悄悄换模型。
	 * 模型表为空（尚未配置任何服务商）时不阻拦，交由运行期再报告。
	 */
	private assertWorkerModelsAvailable(coordinatorSessionId: string, workers: readonly SpawnWorkerDefinition[]): void {
		const requested = workers
			.map((worker) => worker.model?.trim())
			.filter((model): model is string => Boolean(model));
		if (requested.length === 0) return;
		let available: readonly { readonly provider: string; readonly id: string }[];
		try {
			available = this.getRuntime().readSessionAvailableModels(coordinatorSessionId);
		} catch {
			return;
		}
		if (available.length === 0) return;
		const keys = available.map((model) => `${model.provider}/${model.id}`);
		for (const model of requested) {
			const known = keys.includes(model) || available.some((candidate) => candidate.id === model);
			if (known) continue;
			const shown = keys.slice(0, 40).join(", ");
			const more = keys.length > 40 ? ` (and ${keys.length - 40} more)` : "";
			throw new Error(`Unknown swarm worker model "${model}". Available models: ${shown}${more}`);
		}
	}

	/** 取得（必要时创建）该蜂巢的工蜂调度池：工蜂子会话经 runtime-subagents 调度。 */
	private getWorkerPool(session: SwarmSessionDocument): SwarmWorkerPool {
		const existing = this.workerPools.get(session.id);
		if (existing) {
			// 设置页修改后无需重建蜂巢：已有池子先调并发上限，再在下一只工蜂启动时读取最新默认模型。
			existing.setMaxConcurrent(this.swarmSettings().maxActiveWorkers);
			return existing;
		}
		const settings = this.swarmSettings();
		const pool = new SwarmWorkerPool({
			parentSessionId: session.coordinator.sessionId,
			maxConcurrent: settings.maxActiveWorkers,
			executionMode: this.swarmExecutionModes.get(session.id) ?? "full-access",
			readExecutionMode: () => this.resolveSwarmExecutionMode(session),
			runtime: () => this.getRuntime(),
			createWorkerRuntime: async (current, worker, executionMode) => {
				const created = await this.runtimeManager.createWorkerRuntime(current, worker, executionMode);
				this.watchWorkerRuntime(session.id, worker.id, created.sessionId);
				const modelKey = this.resolveWorkerModelKey(
					current.coordinator.sessionId,
					worker,
					this.swarmSettings().workerDefaultModel,
				);
				if (modelKey) {
					try {
						await this.getRuntime().updateSettings(created.sessionId, { modelKey });
					} catch (error) {
						log.warn("swarm worker model could not be applied", {
							swarmSessionId: session.id,
							workerId: worker.id,
							errorName: error instanceof Error ? error.name : "UnknownError",
						});
					}
				}
				return created;
			},
			readSession: () => this.sessionState.get(session.id) ?? session,
			persist: (next) => this.persistSession(next),
			updateSession: (transform) => this.mutateSession(session.id, transform),
			onError: (error, operation) => {
				log.warn("swarm worker operation failed", {
					swarmSessionId: session.id,
					operation,
					errorName: error instanceof Error ? error.name : "UnknownError",
					errorMessage: error instanceof Error ? error.message : String(error),
				});
			},
			onWorkerTurnEnded: (input) =>
				this.handleWorkerTurnEnded(session.id, input.workerId, input.finalText, input.status, input.errorMessage),
			onSettled: () => {
				void this.turnCoordinator.promptCoordinatorToMergeIfReady(session.id).catch((error: unknown) => {
					log.warn("swarm merge notification failed", {
						swarmSessionId: session.id,
						errorName: error instanceof Error ? error.name : "UnknownError",
					});
				});
			},
		});
		this.workerPools.set(session.id, pool);
		return pool;
	}

	/**
	 * 工蜂运行的模型：派工时指定的模型优先；否则用设置里的工蜂默认模型（须仍可用）；
	 * 都没有时跟随蜂后会话当前的模型。
	 */
	private resolveWorkerModelKey(
		coordinatorSessionId: string,
		worker: SwarmWorker,
		workerDefaultModel: string,
	): string | undefined {
		const runtime = this.getRuntime();
		if (worker.model?.trim()) return worker.model.trim();
		const preset = workerDefaultModel.trim();
		try {
			const available = runtime.readSessionAvailableModels(coordinatorSessionId);
			const isAvailable = (key: string) => available.some((model) => `${model.provider}/${model.id}` === key);
			if (preset && (available.length === 0 || isAvailable(preset))) return preset;
			const coordinator = runtime.readSessionCurrentModel(coordinatorSessionId);
			if (coordinator) return `${coordinator.provider}/${coordinator.id}`;
		} catch (error) {
			log.warn("swarm worker model could not be resolved from coordinator", {
				errorName: error instanceof Error ? error.name : "UnknownError",
			});
		}
		return preset || undefined;
	}

	/**
	 * 订阅工蜂会话的待办与后台任务观测，实时投影到蜂群文档的工蜂状态。
	 * 同时读一次当前快照，避免观测推送前界面为空。
	 */
	private watchWorkerRuntime(swarmSessionId: string, workerId: string, runtimeSessionId: string): void {
		this.unwatchWorkerRuntime(runtimeSessionId);
		const runtime = this.getRuntime();
		const applyState = (update: (worker: SwarmWorker) => SwarmWorker): void => {
			void this.mutateSession(swarmSessionId, (current) => {
				const worker = current.workers.find((candidate) => candidate.id === workerId);
				if (!worker) return current;
				const next = update(worker);
				if (next === worker) return current;
				return {
					...current,
					workers: current.workers.map((candidate) => (candidate.id === workerId ? next : candidate)),
					updatedAt: Date.now(),
				};
			}).catch(() => undefined);
		};
		const applyTodos = (items: readonly { readonly content: string; readonly status: string }[]): void => {
			const todosProgress = items
				.filter((item) => item.content.trim().length > 0)
				.slice(0, 128)
				.map((item) => ({
					// 与持久化校验保持一致：超长待办截断，避免重启后整份蜂巢状态无法解析。
					content: item.content.slice(0, 2_000),
					status:
						item.status === "done"
							? ("done" as const)
							: item.status === "in_progress"
								? ("in_progress" as const)
								: ("pending" as const),
				}));
			applyState((worker) => {
				if (JSON.stringify(worker.todosProgress ?? []) === JSON.stringify(todosProgress)) return worker;
				return { ...worker, todosProgress };
			});
		};
		const applyBackground = (
			tasks: readonly { readonly status: string; readonly command?: string; readonly startedAt?: number }[],
		): void => {
			const running = tasks.find((task) => task.status === "running");
			applyState((worker) => {
				const waitingFor = running
					? {
							what: (running.command?.trim() || "command").slice(0, 1_000),
							since: typeof running.startedAt === "number" ? running.startedAt : Date.now(),
						}
					: undefined;
				if (JSON.stringify(worker.waitingFor ?? null) === JSON.stringify(waitingFor ?? null)) return worker;
				if (waitingFor) return { ...worker, waitingFor };
				const { waitingFor: _waitingFor, ...rest } = worker;
				return rest;
			});
		};
		const unsubscribe = runtime.subscribe(runtimeSessionId, (event) => {
			const todos = readCodingAgentTodoObservation(event);
			if (todos) applyTodos(todos);
			const tasks = readCodingAgentBackgroundTasksObservation(event);
			if (tasks) applyBackground(tasks);
		});
		this.workerRuntimeWatchers.set(runtimeSessionId, unsubscribe);
		try {
			const initialTodos: unknown = runtime.invokeSessionExtensionSync(
				runtimeSessionId,
				CODING_AGENT_TODO_READ,
				undefined,
			);
			if (Array.isArray(initialTodos)) {
				applyTodos(
					initialTodos.filter(
						(item): item is { content: string; status: string } =>
							typeof item === "object" &&
							item !== null &&
							typeof (item as { content?: unknown }).content === "string" &&
							typeof (item as { status?: unknown }).status === "string",
					),
				);
			}
			const initialTasks: unknown = runtime.invokeSessionExtensionSync(
				runtimeSessionId,
				CODING_AGENT_BACKGROUND_TASKS_READ,
				undefined,
			);
			if (Array.isArray(initialTasks)) {
				applyBackground(
					initialTasks.filter(
						(item): item is { status: string; command?: string; startedAt?: number } =>
							typeof item === "object" &&
							item !== null &&
							typeof (item as { status?: unknown }).status === "string",
					),
				);
			}
		} catch {
			// 旧会话或测试替身没有这些扩展端点时忽略初始读取。
		}
	}

	private unwatchWorkerRuntime(runtimeSessionId: string): void {
		const unsubscribe = this.workerRuntimeWatchers.get(runtimeSessionId);
		if (!unsubscribe) return;
		this.workerRuntimeWatchers.delete(runtimeSessionId);
		try {
			unsubscribe();
		} catch {
			// 已释放的订阅无需再次取消。
		}
	}

	private async disposeWorkerRuntime(runtimeSessionId: string): Promise<void> {
		this.unwatchWorkerRuntime(runtimeSessionId);
		await this.runtimeManager.dispose(runtimeSessionId);
	}

	/** 工蜂回合结束时先量一遍副本里的未落地改动，再做自动回送。 */
	private async handleWorkerTurnEnded(
		swarmSessionId: string,
		workerId: string,
		finalText: string | undefined,
		status: "queued" | "pending" | "running" | "completed" | "failed" | "interrupted",
		errorMessage?: string,
	): Promise<void> {
		await this.refreshWorkerMeasurement(swarmSessionId, workerId);
		if (status === "completed") {
			await this.handleWorkerReply(swarmSessionId, workerId, finalText);
			await this.remeasureCopiesAfterVerifierTurn(swarmSessionId, workerId);
			return;
		}
		if (status === "failed") {
			// 失败回合没有最终回复：把原因作为回送发到留言板并唤醒蜂后，避免工蜂静默停住。
			const detail = errorMessage?.trim();
			await this.handleWorkerReply(
				swarmSessionId,
				workerId,
				detail ? `Worker turn failed: ${detail}` : "Worker turn failed before producing a reply.",
			);
		}
	}

	/** 核实者可能在副本里跑测试或改文件：它的回合结束后重测其他工蜂副本，避免把核实者自己造成的改动算作已核实。 */
	private async remeasureCopiesAfterVerifierTurn(swarmSessionId: string, workerId: string): Promise<void> {
		const current = this.sessionState.get(swarmSessionId);
		if (!current || current.status !== "running") return;
		const finished = current.workers.find((worker) => worker.id === workerId);
		if (!finished || finished.state === "retired" || finished.kind !== "verifier") return;
		const targets = current.workers.filter(
			(worker) =>
				worker.id !== workerId &&
				worker.state !== "retired" &&
				(worker.kind ?? "general") === "general" &&
				worker.workingCopyPath,
		);
		for (const worker of targets) {
			await this.refreshWorkerMeasurement(swarmSessionId, worker.id);
		}
	}

	/**
	 * 在互斥锁内重新量一只工蜂的副本并写回，避免先读后写期间到达的待办/后台等待更新被旧快照覆盖。
	 */
	private async refreshWorkerMeasurement(swarmSessionId: string, workerId: string): Promise<void> {
		await this.sessionState.exclusive(swarmSessionId, async () => {
			const current = this.sessionState.get(swarmSessionId);
			const worker = current?.workers.find((candidate) => candidate.id === workerId);
			if (!current || !worker) return;
			if (worker.state === "retired" || (worker.kind ?? "general") !== "general" || !worker.workingCopyPath) return;
			const measured = await this.measureWorkerFrom(worker);
			if (!measured) return;
			if (
				measured.unlandedFiles === worker.unlandedFiles &&
				measured.copyFingerprint === worker.copyFingerprint &&
				measured.copyChangedAt === worker.copyChangedAt
			) {
				return;
			}
			await this.persistSession({
				...current,
				workers: current.workers.map((candidate) => (candidate.id === workerId ? measured : candidate)),
				updatedAt: Date.now(),
			});
		});
	}

	/** 读取工蜂副本快照并生成新的工蜂字段；调用方需保证 state 与读写顺序。 */
	private async measureWorkerFrom(worker: SwarmWorker): Promise<SwarmWorker | undefined> {
		if (worker.state === "retired" || (worker.kind ?? "general") !== "general") return undefined;
		if (!worker.workingCopyPath) return undefined;
		let snapshot: Awaited<ReturnType<typeof snapshotTree>>;
		try {
			snapshot = await snapshotTree(worker.workingCopyPath);
		} catch {
			return undefined;
		}
		const base = worker.baseSnapshot ?? snapshot;
		const files = changedPaths(base, snapshot);
		const fingerprint = snapshotFingerprint(snapshot);
		// 首次测量就发现未落地改动时也要记下时间，否则它会被误判为早于核实者的结论。
		const changedFingerprint =
			worker.copyFingerprint !== undefined
				? worker.copyFingerprint !== fingerprint
				: worker.copyChangedAt === undefined && files.length > 0;
		const now = Date.now();
		return {
			...worker,
			unlandedFiles: files.length,
			copyFingerprint: fingerprint,
			...(changedFingerprint ? { copyChangedAt: files.length > 0 ? now : worker.copyChangedAt } : {}),
		};
	}

	/**
	 * 工蜂回合结束时的自动回送：把最终回复作为一条 `question` 帖子发到留言板并点名
	 * 蜂后，然后唤醒蜂后；进入蜂后上下文前截断到 4K 字符（留言板保存全文）。
	 */
	private async handleWorkerReply(swarmSessionId: string, workerId: string, finalText?: string): Promise<void> {
		const text = finalText?.trim();
		if (!text) return;
		const delivered = await this.sessionState.exclusive(swarmSessionId, async () => {
			const current = this.sessionState.get(swarmSessionId);
			if (!current || current.status !== "running") return undefined;
			const worker = current.workers.find((candidate) => candidate.id === workerId);
			if (!worker) return undefined;
			const appended = appendBoardMessage(current, {
				id: `post:${randomUUID()}`,
				authorWorkerId: workerId,
				text,
				intent: "question",
				to: ["coordinator"],
				source: "auto-return",
				timestamp: Date.now(),
				skipEchoCut: true,
			});
			await this.persistSession(appended.session);
			return formatBoardPostForModel(appended.session, appended.post, { truncate: true });
		});
		if (delivered !== undefined) {
			this.turnCoordinator.deliverToCoordinator(swarmSessionId, delivered);
		}
	}

	private async persistSession(session: SwarmSessionDocument): Promise<void> {
		const existing = this.sessionState.get(session.id);
		// 乱序到达的旧状态（例如重启暂停的异步落盘晚于用户结束）不能覆盖更新的状态。
		if (existing && session.updatedAt < existing.updatedAt) return;
		await this.sessionState.persist(session);
		if (isTerminalStatus(session.status)) {
			// 先撤回尚未开始的蜂巢自动消息，再释放蜂后角色；否则旧消息会在工具已隐藏后才跑。
			this.turnCoordinator.cancelQueuedPrompts(session.id);
			this.releaseCoordinatorReadOnlyGate(session);
		}
		// 始终广播缓存里的最新状态：并发的旧快照不能把界面拉回运行/暂停。
		this.publishSessionUpdated(this.sessionState.get(session.id) ?? session);
	}

	/** 开巢后把普通蜂后会话切到只读蜂后角色：写工作只能交给工蜂。 */
	private engageCoordinatorReadOnlyGate(runtimeSessionId: string): void {
		try {
			const applied = this.getRuntime().invokeSessionExtensionSync(runtimeSessionId, CODING_AGENT_SWARM_ROLE_SET, {
				role: "coordinator",
			});
			log.info("swarm coordinator role applied", { runtimeSessionId, applied });
			this.readOnlyCoordinators.add(runtimeSessionId);
		} catch (error) {
			log.warn("swarm coordinator session could not be made read-only", {
				runtimeSessionId,
				errorName: error instanceof Error ? error.name : "UnknownError",
			});
		}
	}

	private releaseCoordinatorReadOnlyGate(session: SwarmSessionDocument): void {
		const runtimeSessionId = session.coordinator.sessionId;
		if (!this.readOnlyCoordinators.delete(runtimeSessionId)) return;
		try {
			this.getRuntime().invokeSessionExtensionSync(runtimeSessionId, CODING_AGENT_SWARM_ROLE_SET, {
				role: null,
			});
		} catch (error) {
			log.warn("swarm coordinator session could not be restored", {
				runtimeSessionId,
				errorName: error instanceof Error ? error.name : "UnknownError",
			});
		}
	}

	private findSessionByRuntimeSessionId(runtimeSessionId: string): SwarmSessionDocument | undefined {
		const sessions = this.sessionState.values();
		// 工蜂子会话只属于它所在的那个蜂巢；已经结束的蜂巢不再接受工具调用。
		const byWorker = sessions.find((session) =>
			session.workers.some((worker) => worker.sessionId === runtimeSessionId),
		);
		if (byWorker) return isActiveSwarm(byWorker) ? byWorker : undefined;
		const active = sessions
			.filter((session) => session.coordinator.sessionId === runtimeSessionId && isActiveSwarm(session))
			.sort((left, right) => right.updatedAt - left.updatedAt)[0];
		if (active) return active;
		// 蜂后=普通会话时，蜂群状态作为 custom 记录写进普通会话；内存未命中就按
		// 该会话文档读回（重启后 / 另一个进程里也能恢复），同样按重启语义归一为暂停，
		// 不能让磁盘上的 running 状态绕过重启舞台直接接受工具调用。
		// 已结束的历史蜂巢不算当前蜂巢，否则新一轮 swarm_spawn 会沿用上一轮的名额并因不能再派任务而失败。
		try {
			const loaded = this.loadCoordinatorFromDisk(runtimeSessionId);
			return loaded && isActiveSwarm(loaded) ? loaded : undefined;
		} catch {
			return undefined;
		}
	}

	async create(options: CreateSwarmSessionOptions): Promise<SwarmSessionDocument> {
		const sessionId = options.sessionId ?? randomUUID();
		const coordinatorId = `coordinator:${sessionId}`;
		const settings = this.swarmSettings();
		if (!settings.enabled) throw new Error("Swarm mode is disabled in settings");
		const maxWorkers = settings.maxWorkersPerSwarm;
		if (options.workerCount > maxWorkers) {
			throw new Error(`A swarm may spawn at most ${maxWorkers} workers (requested ${options.workerCount})`);
		}
		const workerCount = Math.max(1, Math.min(options.workerCount, maxWorkers));
		const root = this.swarmRoot();
		const sessionRoot = join(root, sessionId);
		await mkdir(options.cwd, { recursive: true });
		const baseSnapshot = options.workspaceMode === "copy" ? await snapshotTree(options.cwd) : undefined;
		const workerCopies: Record<string, { path: string; kind: "worktree" | "clone" }> = {};
		if (options.workspaceMode === "copy" && baseSnapshot) {
			for (let index = 0; index < workerCount; index += 1) {
				const workerId = `worker-${index + 1}`;
				const copyDir = join(sessionRoot, "workers", workerId);
				workerCopies[workerId] = await createWorkingCopy(options.cwd, copyDir, baseSnapshot);
			}
		}
		const now = Date.now();
		const draft: SwarmSessionDocument = {
			schemaVersion: 1,
			id: sessionId,
			name: `Swarm ${sessionId.slice(0, 8)}`,
			cwd: options.cwd,
			workspaceMode: options.workspaceMode,
			status: "running",
			coordinator: { id: coordinatorId, sessionId: "" },
			workers: Array.from({ length: workerCount }, (_, index) => {
				const workerId = `worker-${index + 1}`;
				const copy = workerCopies[workerId];
				return {
					id: workerId,
					handle: `worker-${index + 1}`,
					sessionId: "",
					...(copy ? { workingCopyPath: copy.path, workingCopyKind: copy.kind } : {}),
					...(baseSnapshot ? { baseSnapshot } : {}),
					state: "idle" as const,
				};
			}),
			tasks: [],
			board: [],
			createdAt: now,
			updatedAt: now,
		};
		const executionMode = options.executionMode ?? "full-access";
		let coordinatorSessionId = options.coordinatorSessionId;
		if (!coordinatorSessionId) {
			coordinatorSessionId = (await this.runtimeManager.createCoordinatorRuntime(draft, executionMode)).sessionId;
			this.ownedCoordinatorSessions.add(coordinatorSessionId);
		}
		const next: SwarmSessionDocument = {
			...draft,
			coordinator: { ...draft.coordinator, sessionId: coordinatorSessionId },
		};
		this.swarmExecutionModes.set(sessionId, executionMode);
		await this.sessionState.exclusive(sessionId, () => this.sessionState.persist(next));
		this.publishSessionUpdated(next);
		log.info("swarm session created", {
			swarmSessionId: sessionId,
			workerCount,
			workspaceMode: options.workspaceMode,
		});
		return next;
	}

	async send(sessionId: string, input: SendSwarmMessageInput): Promise<SwarmSessionDocument> {
		const initial = await this.readSession(sessionId);
		if (isTerminalStatus(initial.status) || initial.status === "ending") {
			throw new Error(`Swarm is ${initial.status}; it cannot accept new messages.`);
		}
		// 用户以 `@工蜂名 正文` 发消息：直接私下投递给该工蜂，不经过蜂后。
		const mention = parseWorkerMention(input.text);
		if (mention) {
			const wake = await this.sessionState.exclusive(sessionId, async () => {
				const session = await this.readSession(sessionId);
				if (session.status !== "running") {
					throw new Error(`Swarm is ${session.status}; it cannot accept new directives.`);
				}
				const worker = session.workers.find((candidate) => candidate.handle === mention.handle);
				if (!worker) throw new Error(`Unknown swarm worker: ${mention.handle}`);
				if (worker.state === "retired") throw new Error(`Swarm worker ${mention.handle} has retired.`);
				await this.persistSession(
					appendBoardSystemEvent(session, {
						id: `post:${randomUUID()}`,
						event: {
							kind: "directive",
							worker: worker.handle,
							excerpt: mention.text.slice(0, 200),
						},
						timestamp: Date.now(),
					}),
				);
				return { workerId: worker.id, text: `[用户私下指示] ${mention.text}` };
			});
			const current = await this.readSession(sessionId);
			await this.getWorkerPool(current).wake(current, wake.workerId, wake.text);
			return this.readSession(sessionId);
		}
		// 用户给蜂后发消息即从暂停恢复，并和面板「继续」一样重新派发未完成任务；
		// 只改状态不重派会让被中断的工蜂永远停在 running（也无法落地）。
		// 重启后停在 app-restart 的蜂巢必须由用户明确选择继续或结束，不能因为一条普通消息复活。
		if (initial.status === "paused") {
			if (initial.pauseReason === "app-restart") {
				throw new Error("Swarm is paused after an app restart; resume it explicitly before sending messages.");
			}
			await this.resume(sessionId, { promptMerge: false });
		}
		return this.turnCoordinator.send(sessionId, input);
	}

	/** 仍有工蜂在工作的蜂巢对应的蜂后会话 id，供空闲回收与忙碌判定使用。 */
	workingCoordinatorSessionIds(): readonly string[] {
		return [
			...new Set(
				this.sessionState
					.values()
					.filter(hasInFlightSwarmWork)
					.map((session) => session.coordinator.sessionId),
			),
		];
	}

	/**
	 * 用户停止 = 暂停：中断所有工作中的工蜂，保留工作副本与未投递帖子。
	 * 暂停状态先落盘并广播，副本测量放到后台：否则大工作副本的快照要扫很久，
	 * 界面迟迟看不到「已暂停」，看起来像暂停没生效。
	 */
	async pause(sessionId: string): Promise<SwarmSessionDocument> {
		const session = await this.readSession(sessionId);
		if (isTerminalStatus(session.status) || session.status === "paused") return session;
		this.workerPools.get(sessionId)?.interruptAll();
		const stopBackgroundWork = async () => {
			try {
				await stopSessionBackgroundWork(this.getRuntime(), session.coordinator.sessionId);
			} catch {
				// 运行时暂不可用也要落盘暂停状态，避免界面停在「停止中」。
			}
		};
		await Promise.allSettled([this.turnCoordinator.abort(sessionId), stopBackgroundWork()]);
		const paused = await this.sessionState.exclusive(sessionId, async () => {
			const current = await this.readSession(sessionId);
			if (current.status !== "running") return undefined;
			const next = pauseSwarm(current, Date.now(), "user-stop");
			await this.persistSession(next);
			return next;
		});
		if (paused) {
			this.bumpWorkGeneration(sessionId);
			void this.refreshWorkerMeasurementsAfterPause(paused);
		}
		return this.readSession(sessionId);
	}

	/**
	 * 暂停后后台补量工蜂副本的未落地改动数。测量（整棵工作副本扫描）不能在互斥锁内做，
	 * 否则用户紧接着点「继续」会被 resume 的互斥写操作堵在快照扫描后面；锁内只做一次
	 * 带状态与基准校验的字段合并。恢复/结束/再次暂停后立即放弃剩余测量。
	 */
	private async refreshWorkerMeasurementsAfterPause(session: SwarmSessionDocument): Promise<void> {
		const generation = this.workGenerations.get(session.id) ?? 0;
		for (const worker of session.workers) {
			if (worker.state === "retired" || (worker.kind ?? "general") !== "general" || !worker.workingCopyPath)
				continue;
			if (!this.isPausedWorkCurrent(session.id, generation)) return;
			let measured: SwarmWorker | undefined;
			try {
				measured = await this.measureWorkerFrom(worker);
			} catch {
				continue;
			}
			if (!measured) continue;
			try {
				await this.applyBackgroundWorkerMeasurement(session.id, worker, measured, generation);
			} catch {
				// 单个副本读不到或落盘失败不影响暂停状态。
			}
		}
	}

	private async applyBackgroundWorkerMeasurement(
		sessionId: string,
		measuredFrom: SwarmWorker,
		measured: SwarmWorker,
		generation: number,
	): Promise<void> {
		await this.sessionState.exclusive(sessionId, async () => {
			if (!this.isPausedWorkCurrent(sessionId, generation)) return;
			const current = this.sessionState.get(sessionId);
			const worker = current?.workers.find((candidate) => candidate.id === measuredFrom.id);
			if (!current || !worker) return;
			if (worker.state === "retired" || (worker.kind ?? "general") !== "general" || !worker.workingCopyPath) return;
			// 测量期间基准或副本身份若变化，这次读数已经过期。
			if (
				worker.baseSnapshot !== measuredFrom.baseSnapshot ||
				worker.workingCopyPath !== measuredFrom.workingCopyPath ||
				worker.copyFingerprint !== measuredFrom.copyFingerprint ||
				worker.copyChangedAt !== measuredFrom.copyChangedAt
			) {
				return;
			}
			if (
				measured.unlandedFiles === worker.unlandedFiles &&
				measured.copyFingerprint === worker.copyFingerprint &&
				measured.copyChangedAt === worker.copyChangedAt
			) {
				return;
			}
			const nextWorker: SwarmWorker = {
				...worker,
				unlandedFiles: measured.unlandedFiles,
				copyFingerprint: measured.copyFingerprint,
				...(measured.copyChangedAt === undefined ? {} : { copyChangedAt: measured.copyChangedAt }),
			};
			await this.persistSession({
				...current,
				workers: current.workers.map((candidate) => (candidate.id === worker.id ? nextWorker : candidate)),
				updatedAt: Date.now(),
			});
		});
	}

	async resume(sessionId: string, options?: { readonly promptMerge?: boolean }): Promise<SwarmSessionDocument> {
		const resumed = await this.sessionState.exclusive(sessionId, async () => {
			const session = await this.readSession(sessionId);
			if (session.status !== "paused") return undefined;
			const next = resumeSwarm(session, Date.now());
			await this.persistSession(next);
			return next;
		});
		if (!resumed) return this.readSession(sessionId);
		// 暂停可能发生在重启后首次打开时才读回文档，内存里的只读角色与回合拦截都要补回来。
		this.engageCoordinatorReadOnlyGate(resumed.coordinator.sessionId);
		this.turnCoordinator.resumeSession(sessionId);
		const generation = this.bumpWorkGeneration(sessionId);
		// 重派未完成工蜂可能涉及恢复子会话/启动运行时，不能拦住「继续」的返回：
		// 状态已经落盘并广播，界面应立刻变成运行中，重派在后台完成。
		void this.resumeUnfinishedWork(resumed, generation)
			.then((started) => {
				// 合并检查也必须在后台进行：它会等蜂后整个回合结束，IPC 若 await 它就会卡住整个舞台。
				// 用户发消息触发恢复时由该消息启动蜂后回合，合并检查留给回合结束后触发，避免抢先占用蜂后。
				if (!started && options?.promptMerge !== false) return this.notifyCoordinatorMergeIfReady(sessionId);
				return undefined;
			})
			.catch((error: unknown) => {
				log.warn("swarm resume background work failed", {
					swarmSessionId: sessionId,
					errorName: error instanceof Error ? error.name : "UnknownError",
				});
			});
		return this.readSession(sessionId);
	}

	private async notifyCoordinatorMergeIfReady(sessionId: string): Promise<void> {
		try {
			await this.turnCoordinator.promptCoordinatorToMergeIfReady(sessionId);
		} catch (error) {
			log.warn("swarm merge notification failed", {
				swarmSessionId: sessionId,
				errorName: error instanceof Error ? error.name : "UnknownError",
			});
		}
	}

	/**
	 * 暂停/结束会中断工蜂回合；恢复时把仍在进行或排队中的任务重新派回工蜂，
	 * 并唤醒只带着 unfinishedTurn 标记、没有待派任务的工蜂（例如被用户私信唤醒的回合）。
	 * 返回是否真的启动了新的工蜂回合。
	 */
	private async resumeUnfinishedWork(session: SwarmSessionDocument, generation: number): Promise<boolean> {
		if (!this.isRunningWorkCurrent(session.id, generation)) return false;
		const pending = session.tasks.filter(
			(task) =>
				(task.state === "running" || task.state === "queued") &&
				task.assignedWorkerId !== undefined &&
				session.workers.some((worker) => worker.id === task.assignedWorkerId && worker.state !== "retired"),
		);
		const pendingWorkerIds = new Set(pending.map((task) => task.assignedWorkerId));
		let started = false;
		if (pending.length > 0) {
			try {
				await this.getWorkerPool(session).dispatch(session, pending);
				started = true;
			} catch (error) {
				log.warn("swarm unfinished tasks could not be redispatched", {
					swarmSessionId: session.id,
					errorName: error instanceof Error ? error.name : "UnknownError",
				});
			}
		}
		const unfinished = session.workers.filter(
			(worker) => worker.state !== "retired" && worker.unfinishedTurn === true && !pendingWorkerIds.has(worker.id),
		);
		if (unfinished.length === 0) return started;
		const pool = this.getWorkerPool(session);
		for (const worker of unfinished) {
			// 每只工蜂唤醒之间都重新确认蜂巢仍在本次恢复的世代中：
			// 用户中途停止或再次恢复时，旧循环必须立刻停手，不能把剩余工蜂重新排进队列。
			if (!this.isRunningWorkCurrent(session.id, generation)) break;
			try {
				await pool.wake(session, worker.id, SWARM_RESUME_UNFINISHED_TURN_TEXT);
				started = true;
			} catch (error) {
				log.warn("swarm unfinished worker turn could not be resumed", {
					swarmSessionId: session.id,
					workerId: worker.id,
					errorName: error instanceof Error ? error.name : "UnknownError",
				});
			}
		}
		return started;
	}

	private bumpWorkGeneration(sessionId: string): number {
		const next = (this.workGenerations.get(sessionId) ?? 0) + 1;
		this.workGenerations.set(sessionId, next);
		return next;
	}

	private isRunningWorkCurrent(sessionId: string, generation: number): boolean {
		return (
			this.workGenerations.get(sessionId) === generation && this.sessionState.get(sessionId)?.status === "running"
		);
	}

	private isPausedWorkCurrent(sessionId: string, generation: number): boolean {
		return (
			this.workGenerations.get(sessionId) === generation && this.sessionState.get(sessionId)?.status === "paused"
		);
	}

	/**
	 * 普通会话收到用户新消息时，如果它就是某个暂停蜂巢的蜂后，先恢复蜂巢。
	 * 重启后从磁盘读回的蜂巢（pauseReason=app-restart）不在此列：
	 * 它必须等用户在重启舞台或蜂群面板里明确点「继续」。
	 */
	async resumeIfPausedForCoordinator(coordinatorSessionId: string): Promise<void> {
		const session = this.findActiveForCoordinator(coordinatorSessionId);
		if (!session || session.status !== "paused") return;
		if (session.pauseReason === "app-restart") return;
		await this.resume(session.id, { promptMerge: false });
	}

	/**
	 * 用户停止蜂后会话即暂停整个蜂巢：中断所有工作中的工蜂并保留副本与未投递帖子。
	 * 内存里没有该蜂巢（例如重启后刚打开对话尚未加载）时按会话文档读回再暂停。
	 */
	async pauseIfRunningForCoordinator(coordinatorSessionId: string): Promise<void> {
		const session = this.findActiveForCoordinator(coordinatorSessionId);
		if (!session) return;
		if (session.status === "running") {
			await this.pause(session.id);
			return;
		}
		// 从磁盘读回时归一的 app-restart 暂停是新状态，等它的落盘完成再返回，
		// 避免紧接着读取会话文档时还看到旧的运行态。
		if (session.status === "paused" && session.pauseReason === "app-restart") {
			await this.sessionState.exclusive(session.id, () => Promise.resolve());
		}
	}

	/** 先查内存；未加载时按重启语义从会话文档读回，供停止/恢复入口使用。 */
	private findActiveForCoordinator(coordinatorSessionId: string): SwarmSessionDocument | undefined {
		const loaded = this.findLoadedByCoordinator(coordinatorSessionId);
		if (loaded) return loaded;
		try {
			const session = this.loadCoordinatorFromDisk(coordinatorSessionId);
			return session && isActiveSwarm(session) ? session : undefined;
		} catch {
			return undefined;
		}
	}

	/** 只查内存中已加载的蜂巢，避免每条普通会话消息都去读会话文档。 */
	private findLoadedByCoordinator(coordinatorSessionId: string): SwarmSessionDocument | undefined {
		return this.sessionState
			.values()
			.filter((session) => session.coordinator.sessionId === coordinatorSessionId && isActiveSwarm(session))
			.sort((left, right) => right.updatedAt - left.updatedAt)[0];
	}

	/** 蜂后向某只工蜂发一条私下指示：作为 board_post(question) 点名该工蜂并唤醒它。 */
	async messageWorker(sessionId: string, worker: string, text: string): Promise<SwarmSessionDocument> {
		const session = await this.readSession(sessionId);
		if (session.status !== "running") {
			throw new Error(`Swarm is ${session.status}; it cannot accept new messages.`);
		}
		const target = session.workers.find((candidate) => candidate.handle === worker);
		if (!target) throw new Error(`Unknown swarm worker: ${worker}`);
		if (target.state === "retired") throw new Error(`Swarm worker ${worker} has retired.`);
		await this.port.postBoard({
			sourceRuntimeSessionId: session.coordinator.sessionId,
			intent: "question",
			text,
			to: [target.handle],
			source: "user-directive",
		});
		return this.readSession(sessionId);
	}

	async land(sessionId: string, worker?: string): Promise<SwarmSessionDocument> {
		const session = await this.readSession(sessionId);
		const result = await this.port.land({
			sourceRuntimeSessionId: session.coordinator.sessionId,
			sourceTurnId: `ui:${randomUUID()}`,
			...(worker ? { worker } : {}),
		});
		return this.readSession(result.session.id);
	}

	/** 蜂后视角往留言板发帖：点名工蜂并选择 question 即可唤醒/私信它。 */
	async postBoard(
		sessionId: string,
		input: { to?: readonly string[]; intent: "inform" | "question"; text: string },
	): Promise<SwarmSessionDocument> {
		const session = await this.readSession(sessionId);
		await this.port.postBoard({
			sourceRuntimeSessionId: session.coordinator.sessionId,
			sourceTurnId: `ui:${randomUUID()}`,
			intent: input.intent,
			text: input.text,
			...(input.to?.length ? { to: input.to } : {}),
		});
		return this.readSession(sessionId);
	}

	async restoreDiscard(sessionId: string, landingId: string): Promise<SwarmSessionDocument> {
		const session = await this.readSession(sessionId);
		await this.port.restoreDiscard({
			sourceRuntimeSessionId: session.coordinator.sessionId,
			sourceTurnId: `ui:${randomUUID()}`,
			landingId,
		});
		return this.readSession(sessionId);
	}

	async undoLand(sessionId: string, landingId: string): Promise<SwarmSessionDocument> {
		const session = await this.readSession(sessionId);
		await this.port.undoLand({
			sourceRuntimeSessionId: session.coordinator.sessionId,
			sourceTurnId: `ui:${randomUUID()}`,
			landingId,
		});
		return this.readSession(sessionId);
	}

	async removeWorker(sessionId: string, worker: string, changes?: "land" | "discard"): Promise<SwarmSessionDocument> {
		const session = await this.readSession(sessionId);
		await this.port.removeWorker({
			sourceRuntimeSessionId: session.coordinator.sessionId,
			sourceTurnId: `ui:${randomUUID()}`,
			worker,
			...(changes ? { changes } : {}),
		});
		return this.readSession(sessionId);
	}

	async endSwarm(sessionId: string, summary?: string, choice?: SwarmEndChoice): Promise<SwarmSessionDocument> {
		const session = await this.readSession(sessionId);
		if (isTerminalStatus(session.status)) return session;
		const result = await this.port.endSwarm({
			sourceRuntimeSessionId: session.coordinator.sessionId,
			sourceTurnId: `ui:${randomUUID()}`,
			summary: summary?.trim() || "用户结束了蜂巢。",
			...(choice ? { choice } : {}),
		});
		const generation = this.bumpWorkGeneration(sessionId);
		if (result.session.status === "running") {
			this.engageCoordinatorReadOnlyGate(result.session.coordinator.sessionId);
			this.turnCoordinator.resumeSession(sessionId);
			const started = await this.resumeUnfinishedWork(result.session, generation);
			if (!started) void this.notifyCoordinatorMergeIfReady(sessionId);
		}
		return this.readSession(sessionId);
	}

	/** 重启舞台的选择：继续恢复并重派未完成任务，或走正常结束流程。 */
	async resumeAfterRestart(sessionId: string, decision: "continue" | "end"): Promise<SwarmSessionDocument> {
		const session = await this.readSession(sessionId);
		if (decision === "end") return this.endSwarm(sessionId);
		if (session.status !== "paused") return session;
		return this.resume(sessionId);
	}

	/** 读取同一蜂后会话里更早的蜂巢（按开始时间升序），用于活动面板回看。 */
	listEarlierSwarms(coordinatorSessionId: string, excludeSwarmId?: string): readonly SwarmSessionDocument[] {
		try {
			return this.sessionState.readAllFrom(coordinatorSessionId).filter((session) => session.id !== excludeSwarmId);
		} catch {
			return [];
		}
	}

	async readSession(sessionId: string): Promise<SwarmSessionDocument> {
		const cached = this.sessionState.get(sessionId);
		if (cached) return cached;
		throw new Error(`Swarm session not found: ${sessionId}`);
	}

	listSessions(): readonly SwarmSessionDocument[] {
		return this.sessionState.values();
	}

	/** 该运行时会话是否允许使用蜂巢（创建时选了「不用蜂巢」的会话不再允许）。 */
	async isSwarmAvailable(runtimeSessionId: string): Promise<boolean> {
		try {
			const sessionPath = this.getRuntime().getSessionPath(runtimeSessionId);
			if (!sessionPath) return true;
			return !(await readSessionSwarmOptOut(sessionPath));
		} catch {
			return true;
		}
	}

	/**
	 * 从磁盘会话文档读回蜂巢并按重启语义归一：上一轮的 running 不能假装还在跑，
	 * 统一转成 paused + pauseReason=app-restart，等用户明确选择继续或结束。
	 */
	private loadCoordinatorFromDisk(coordinatorSessionId: string): SwarmSessionDocument | undefined {
		const loaded = this.sessionState.loadFrom(coordinatorSessionId);
		if (!loaded) return undefined;
		// 记录写入的是当时蜂后会话的运行时 id；会话迁移或重新打开后 id 可能不同。
		// 从这份会话文档读回时以当前会话 id 为准，否则缓存查找永远不命中，
		// 每次轮询都会重新暂停并落盘，形成会话重载与舞台反复弹出。
		const rebound =
			loaded.coordinator.sessionId === coordinatorSessionId
				? loaded
				: {
						...loaded,
						coordinator: { ...loaded.coordinator, sessionId: coordinatorSessionId },
					};
		const paused = rebound.status === "running" ? pauseSwarm(rebound, Date.now(), "app-restart") : rebound;
		const changed = paused !== loaded;
		// 无论这次是否发生归一（重启暂停/会话重绑定），都把归一后的文档放进缓存：
		// 历史蜂巢（已暂停/已结束）若只靠 loadFrom 的副作用缓存，后续按协调者查询会重新读盘，
		// listSessions 与活动面板看到的内容也可能随磁盘写入时序抖动。
		this.sessionState.set(paused);
		this.syncSwarmActivity();
		if (paused.status === "paused" || paused.status === "running") {
			// 重启后蜂后会话重新打开时补回只读角色（角色只在运行期内存里）。
			this.engageCoordinatorReadOnlyGate(coordinatorSessionId);
		}
		if (changed) {
			void this.sessionState
				.exclusive(paused.id, () => this.persistSession(paused))
				.catch((error: unknown) => {
					log.warn("restarted swarm could not be paused cleanly", {
						swarmSessionId: paused.id,
						errorName: error instanceof Error ? error.name : "UnknownError",
					});
				});
		}
		return paused;
	}

	/**
	 * 按蜂后所在普通会话 id 查找蜂巢。重启后内存缓存为空，此时从该会话文档里
	 * 恢复最近一条蜂巢状态，避免对话页卡片与活动面板在重启后消失。
	 */
	findByCoordinator(coordinatorSessionId: string): SwarmSessionDocument | undefined {
		const cached = this.sessionState
			.values()
			.filter((session) => session.coordinator.sessionId === coordinatorSessionId)
			.sort((left, right) => right.updatedAt - left.updatedAt)[0];
		if (cached) return cached;
		try {
			return this.loadCoordinatorFromDisk(coordinatorSessionId);
		} catch {
			return undefined;
		}
	}

	/** 解析工蜂记录的可打开路径：优先已持久化的会话路径，旧记录/运行中会话回退到运行时会话路径。 */
	async resolveWorkerRecordPath(swarmSessionId: string, workerId: string): Promise<string | null> {
		const resolved = this.sessionState.getRecord(swarmSessionId);
		if (!resolved) return null;
		const worker = resolved.workers.find((candidate) => candidate.id === workerId || candidate.handle === workerId);
		if (!worker) return null;
		if (worker.sessionPath) return worker.sessionPath;
		if (!worker.sessionId) return null;
		try {
			// 只读查询运行时会话路径，不在点击路径上异步写会话文档：
			// 后台回写既拖慢打开，也可能与并发推进的蜂巢状态互相覆盖。
			return this.getRuntime().getSessionPath(worker.sessionId) ?? null;
		} catch {
			return null;
		}
	}

	async deleteSession(sessionId: string): Promise<void> {
		this.bumpWorkGeneration(sessionId);
		this.workGenerations.delete(sessionId);
		this.turnCoordinator.cancelQueuedPrompts(sessionId);
		const pool = this.workerPools.get(sessionId);
		if (pool) {
			this.workerPools.delete(sessionId);
			await pool.dispose();
		}
		this.swarmExecutionModes.delete(sessionId);
		const session = this.sessionState.get(sessionId);
		if (session) {
			for (const worker of session.workers) {
				if (worker.sessionId) this.unwatchWorkerRuntime(worker.sessionId);
			}
			const coordinatorSessionId = session.coordinator.sessionId;
			// 惰性建巢的蜂后是用户自己的普通会话，只能解除只读闸门，不能销毁它；
			// 只销毁 {@link create} 独立创建出来的蜂后运行时。
			const coordinatorOwnedBySwarm = this.ownedCoordinatorSessions.delete(coordinatorSessionId);
			this.releaseCoordinatorReadOnlyGate(session);
			await Promise.allSettled(
				[
					...(coordinatorOwnedBySwarm ? [coordinatorSessionId] : []),
					...session.workers.map((worker) => worker.sessionId),
				]
					.filter(Boolean)
					.map((runtimeSessionId) => this.runtimeManager.dispose(runtimeSessionId)),
			);
		}
		this.sessionState.remove(sessionId);
		this.syncSwarmActivity();
	}

	async abort(sessionId: string): Promise<void> {
		this.workerPools.get(sessionId)?.interruptAll();
		await this.turnCoordinator.abort(sessionId);
	}
}
