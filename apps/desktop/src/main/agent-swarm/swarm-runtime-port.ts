import { randomUUID } from "node:crypto";
import {
	appendBoardMessage,
	appendBoardSystemEvent,
	assignTask,
	formatBoardPostForModel,
	isTerminalStatus,
	queryBoard,
	type SwarmBoardPost,
	type SwarmConflictForModel,
	type SwarmEndChoice,
	type SwarmLandingRecord,
	type SwarmRuntimePort,
	type SwarmSessionDocument,
	type SwarmTask,
	type SwarmTaskEdit,
	type SwarmTaskState,
	type SwarmWorker,
	type SwarmWorkerKind,
	type TreeSnapshot,
	taskTitleFromBrief,
	workersAwaitingLanding,
} from "@astravia/agent-swarm";
import { changedPaths, landSwarmWorker, snapshotFingerprint, undoSwarmLanding } from "./swarm-landing.js";

export interface SwarmPortDependencies {
	findSessionByRuntimeSessionId(runtimeSessionId: string): SwarmSessionDocument | undefined;
	persist(session: SwarmSessionDocument): Promise<void>;
	/**
	 * 在同一蜂巢的互斥队列里执行一次完整操作。所有写操作必须在锁内重新读取
	 * 最新状态再计算，避免与留言板、任务表、工蜂状态投影等并发路径互相覆盖。
	 */
	exclusive<T>(sessionId: string, operation: () => Promise<T>): Promise<T>;
	/** 惰性建巢：来源普通会话还没有蜂群时，用这些工蜂现场开巢（建副本 + 运行时 + 蜂群状态）。 */
	ensureSwarm(input: {
		sourceRuntimeSessionId: string;
		goal: string;
		workspace: "copy" | "shared";
		workers: readonly SpawnWorkerDefinition[];
	}): Promise<SwarmSessionDocument>;
	/** 蜂巢已开启后再次派出新的工蜂：按名字追加名册（受累计工蜂上限约束），返回更新后的蜂群。 */
	addWorkers?(input: {
		session: SwarmSessionDocument;
		workers: readonly SpawnWorkerDefinition[];
	}): Promise<SwarmSessionDocument>;
	/** 蜂后派出任务后，把工蜂回合派进它们的执行车道（由协调器实现）。 */
	scheduleWorkerTurns(session: SwarmSessionDocument, tasks: readonly SwarmTask[]): Promise<void>;
	/** 把一条 `question` 帖子投递给蜂后（唤醒蜂后回合）。 */
	wakeCoordinator?(session: SwarmSessionDocument, text: string): void;
	/** 把一条 `question` 帖子投递给待命/工作中的工蜂（唤醒它）。 */
	wakeWorker?(session: SwarmSessionDocument, workerId: string, text: string): void;
	/** 工蜂退役或蜂巢结束时释放它的子会话。 */
	disposeWorkerSession?(runtimeSessionId: string): Promise<void>;
	/** 中断指定工蜂正在进行的回合。 */
	interruptWorker?(session: SwarmSessionDocument, workerId: string): void;
	/** 共享目录模式下工蜂声明路径变化后，同步它的会话写权限。 */
	syncWorkerClaims?(session: SwarmSessionDocument, workerId: string): void;
	snapshotTree(dir: string): Promise<TreeSnapshot>;
	applyTree(dir: string, snapshot: TreeSnapshot): Promise<void>;
	resolveWorkerCopyDir(session: SwarmSessionDocument, workerId: string): string | undefined;
}

export interface SpawnWorkerDefinition {
	readonly name: string;
	readonly brief: string;
	readonly kind?: SwarmWorkerKind;
	readonly title?: string;
	readonly model?: string;
	readonly paths?: readonly string[];
	readonly todos?: readonly string[];
}

type SwarmParticipant = { readonly kind: "coordinator" } | { readonly kind: "worker"; readonly id: string };

const TASK_STATUS_TO_STATE: Record<NonNullable<SwarmTaskEdit["status"]>, SwarmTaskState> = {
	pending: "queued",
	in_progress: "running",
	done: "completed",
	cancelled: "cancelled",
};

/**
 * SwarmRuntimePort 的实现：把蜂巢工具接到「会话状态 + 工作副本 + 领域纯函数」。
 *
 * 授权在端口内部按来源会话裁决：只有蜂后能派工蜂/改任务/落地/移除/结束，工蜂只能发帖、读板与声明路径。
 * 落地复用 {@link landSwarmWorker}，撤销复用 {@link undoSwarmLanding}。
 */
export class SwarmRuntimePortImpl implements SwarmRuntimePort {
	constructor(private readonly deps: SwarmPortDependencies) {}

	private findSession(sourceRuntimeSessionId: string): SwarmSessionDocument {
		const session = this.deps.findSessionByRuntimeSessionId(sourceRuntimeSessionId);
		if (!session) throw new Error("Source runtime session is not part of this swarm");
		return session;
	}

	private resolveParticipant(session: SwarmSessionDocument, sourceRuntimeSessionId: string): SwarmParticipant {
		if (session.coordinator.sessionId === sourceRuntimeSessionId) return { kind: "coordinator" };
		const worker = session.workers.find((candidate) => candidate.sessionId === sourceRuntimeSessionId);
		if (worker) return { kind: "worker", id: worker.id };
		throw new Error("Source runtime session is not part of this swarm");
	}

	private assertSwarmActive(session: SwarmSessionDocument, action: string): void {
		if (session.status === "running") return;
		if (session.status === "paused") throw new Error(`Swarm is paused; resume it before trying to ${action}.`);
		throw new Error(
			`This conversation's swarm is ${session.status}; start a new conversation to open another swarm.`,
		);
	}

	private assertCoordinator(session: SwarmSessionDocument, sourceRuntimeSessionId: string): void {
		if (this.resolveParticipant(session, sourceRuntimeSessionId).kind !== "coordinator") {
			throw new Error("Only the swarm coordinator may perform this action");
		}
	}

	async spawn(input: {
		sourceRuntimeSessionId: string;
		goal: string;
		workspace?: "copy" | "shared";
		tasks?: readonly { readonly title: string; readonly worker?: string }[];
		workers: readonly SpawnWorkerDefinition[];
	}): Promise<{ session: SwarmSessionDocument; workerIds: readonly string[] }> {
		const ensured = await this.deps.ensureSwarm({
			sourceRuntimeSessionId: input.sourceRuntimeSessionId,
			goal: input.goal,
			workspace: input.workspace ?? "copy",
			workers: input.workers,
		});
		this.assertCoordinator(ensured, input.sourceRuntimeSessionId);
		this.assertSwarmActive(ensured, "spawn workers");
		if (input.workspace && input.workspace !== ensured.workspaceMode) {
			throw new Error(
				`Swarm workspace mode is fixed at ${ensured.workspaceMode}; finish this swarm before switching to ${input.workspace}`,
			);
		}
		const locked = await this.deps.exclusive(ensured.id, async () => {
			let session = this.deps.findSessionByRuntimeSessionId(input.sourceRuntimeSessionId) ?? ensured;
			this.assertCoordinator(session, input.sourceRuntimeSessionId);
			this.assertSwarmActive(session, "spawn workers");
			const newWorkers = input.workers.filter(
				(item) => !session.workers.some((worker) => worker.handle === item.name),
			);
			// 先校验新增定义和本次全部输入（含任务点名、简报与退役工蜂），再调用 addWorkers
			// 创建副本与写入状态；失败时蜂巢文档保持原样，不产生半成品。
			validateWorkerDefinitions(session.workspaceMode, session.workers, newWorkers);
			const seenNames = new Set<string>();
			for (const item of input.workers) {
				if (seenNames.has(item.name)) throw new Error(`Swarm worker names must be unique: ${item.name}`);
				seenNames.add(item.name);
				const existing = session.workers.find((worker) => worker.handle === item.name);
				if (existing?.state === "retired") throw new Error(`Swarm worker is retired: ${item.name}`);
				if (!item.brief.trim()) throw new Error(`Swarm worker brief must not be empty: ${item.name}`);
			}
			const availableHandles = new Set([
				...session.workers.filter((worker) => worker.state !== "retired").map((worker) => worker.handle),
				...input.workers.map((worker) => worker.name),
			]);
			for (const item of input.tasks ?? []) {
				if (!item.title.trim()) throw new Error("A swarm spawn task requires a title");
				if (item.worker && !availableHandles.has(item.worker)) {
					throw new Error(`Unknown swarm worker: ${item.worker}`);
				}
			}
			const goal = input.goal.trim();
			if (goal && goal !== session.goal) session = { ...session, goal };
			if (newWorkers.length > 0) {
				if (!this.deps.addWorkers) throw new Error(`Unknown swarm worker: ${newWorkers[0]?.name ?? ""}`);
				session = await this.deps.addWorkers({ session, workers: newWorkers });
			}
			const now = Date.now();
			const assigned: SwarmTask[] = [];
			let next = session;
			// 显式任务先入任务表；点名的工蜂必须存在且未退役（上面已预校验）。
			const taskedWorkerIds = new Set<string>();
			for (const item of input.tasks ?? []) {
				const title = item.title.trim();
				const worker = item.worker ? resolveActiveWorker(next, item.worker) : undefined;
				const task: SwarmTask = {
					id: `task:${randomUUID()}`,
					title: taskTitleFromBrief(title, title),
					objective: title,
					...(worker ? { assignedWorkerId: worker.id } : {}),
					state: "queued",
					createdAt: now,
					updatedAt: now,
				};
				next = assignTask(next, task);
				assigned.push(task);
				if (worker) taskedWorkerIds.add(worker.id);
			}
			for (const item of input.workers) {
				const worker = next.workers.find((candidate) => candidate.handle === item.name);
				if (!worker) throw new Error(`Unknown swarm worker: ${item.name}`);
				next = appendBoardMessage(next, {
					id: `post:${randomUUID()}`,
					authorWorkerId: next.coordinator.id,
					text: item.brief,
					intent: "inform",
					to: [item.name],
					source: "model",
					timestamp: now,
				}).session;
				// 没有被显式任务点名的工蜂补一条归它的任务，任务表里总能看到它在做什么。
				if (taskedWorkerIds.has(worker.id)) continue;
				const task: SwarmTask = {
					id: `task:${randomUUID()}`,
					title: taskTitleFromBrief(item.title, item.brief),
					objective: item.brief,
					assignedWorkerId: worker.id,
					state: "queued",
					createdAt: now,
					updatedAt: now,
				};
				next = assignTask(next, task);
				assigned.push(task);
			}
			await this.deps.persist(next);
			return {
				session: next,
				assigned,
				workerIds: input.workers.map((item) => next.workers.find((w) => w.handle === item.name)!.id),
			};
		});
		// 锁外派发：工蜂首次运行时创建子会话会再次进入同一互斥队列写回状态。
		// 只调度本次任务；已被显式任务覆盖的工蜂按任务派发，其余按兜底任务派发。
		await this.deps.scheduleWorkerTurns(locked.session, locked.assigned);
		return { session: locked.session, workerIds: locked.workerIds };
	}

	async updateTasks(input: {
		sourceRuntimeSessionId: string;
		tasks: readonly SwarmTaskEdit[];
	}): Promise<{ session: SwarmSessionDocument; tasks: readonly SwarmTask[] }> {
		const initial = this.findSession(input.sourceRuntimeSessionId);
		this.assertCoordinator(initial, input.sourceRuntimeSessionId);
		return this.deps.exclusive(initial.id, async () => {
			const session = this.findSession(input.sourceRuntimeSessionId);
			this.assertCoordinator(session, input.sourceRuntimeSessionId);
			this.assertSwarmActive(session, "update tasks");
			const now = Date.now();
			let tasks = [...session.tasks];
			for (const edit of input.tasks) {
				if (edit.id) {
					const index = tasks.findIndex((candidate) => candidate.id === edit.id);
					if (index < 0) throw new Error(`Swarm task not found: ${edit.id}`);
					const current = tasks[index];
					if (!current) throw new Error(`Swarm task not found: ${edit.id}`);
					const workerId = edit.worker ? resolveActiveWorker(session, edit.worker).id : current.assignedWorkerId;
					const editedTitle = edit.title?.trim();
					const editedObjective = edit.objective?.trim();
					tasks = tasks.map((candidate) =>
						candidate.id === current.id
							? {
									...candidate,
									...(editedTitle ? { title: editedTitle.slice(0, 256) } : {}),
									...((editedTitle ?? editedObjective)
										? { objective: (editedObjective ?? editedTitle) as string }
										: {}),
									...(edit.worker ? { assignedWorkerId: workerId } : {}),
									...(edit.status ? { state: TASK_STATUS_TO_STATE[edit.status] } : {}),
									updatedAt: now,
								}
							: candidate,
					);
					continue;
				}
				const rawTitle = (edit.title ?? edit.objective)?.trim();
				if (!rawTitle) throw new Error("A new swarm task requires title");
				const workerId = edit.worker ? resolveActiveWorker(session, edit.worker).id : undefined;
				const task: SwarmTask = {
					id: `task:${randomUUID()}`,
					title: edit.title?.trim() ? edit.title.trim().slice(0, 256) : taskTitleFromBrief(undefined, rawTitle),
					objective: (edit.objective ?? edit.title ?? rawTitle).trim(),
					...(workerId ? { assignedWorkerId: workerId } : {}),
					state: edit.status ? TASK_STATUS_TO_STATE[edit.status] : "queued",
					createdAt: now,
					updatedAt: now,
				};
				tasks = [...tasks, task];
			}
			const next: SwarmSessionDocument = { ...session, tasks, updatedAt: now };
			await this.deps.persist(next);
			return { session: next, tasks };
		});
	}

	async land(input: {
		sourceRuntimeSessionId: string;
		sourceTurnId?: string;
		toolCallId?: string;
		signal?: AbortSignal;
		worker?: string;
	}): Promise<{
		session: SwarmSessionDocument;
		results: readonly {
			worker: string;
			status: "landed" | "conflicted" | "no-working-copy" | "worker-busy";
			files: readonly string[];
			conflicts: readonly SwarmConflictForModel[];
			landingId?: string;
		}[];
	}> {
		const initial = this.findSession(input.sourceRuntimeSessionId);
		this.assertCoordinator(initial, input.sourceRuntimeSessionId);
		return this.deps.exclusive(initial.id, async () => {
			const current = this.findSession(input.sourceRuntimeSessionId);
			const landed = await this.landSession(current, { worker: input.worker });
			if (landed.session !== current) await this.deps.persist(landed.session);
			return landed;
		});
	}

	/** 落地协议本体；调用方必须已持有该蜂巢的互斥队列。 */
	private async landSession(
		session: SwarmSessionDocument,
		input: { readonly worker?: string },
	): Promise<{
		session: SwarmSessionDocument;
		results: readonly {
			worker: string;
			status: "landed" | "conflicted" | "no-working-copy" | "worker-busy";
			files: readonly string[];
			conflicts: readonly SwarmConflictForModel[];
			landingId?: string;
		}[];
	}> {
		let current = session;
		const targets = input.worker
			? [resolveLandableWorker(current, input.worker)]
			: current.workers.filter(
					(worker) =>
						(worker.state !== "retired" || hasRestoredDiscard(current, worker.id)) &&
						!!this.deps.resolveWorkerCopyDir(current, worker.id),
				);
		if (current.workspaceMode === "shared") {
			return { session: current, results: targets.map((worker) => noCopyResult(worker, "shared")) };
		}
		const results: {
			worker: string;
			status: "landed" | "conflicted" | "no-working-copy" | "worker-busy";
			files: readonly string[];
			conflicts: readonly SwarmConflictForModel[];
			landingId?: string;
		}[] = [];
		const deps = { snapshotTree: this.deps.snapshotTree, applyTree: this.deps.applyTree };
		for (const target of targets) {
			const worker = current.workers.find((candidate) => candidate.id === target.id) ?? target;
			const copyDir = this.deps.resolveWorkerCopyDir(current, worker.id) ?? worker.workingCopyPath;
			// 工蜂回合还在跑时读副本会和它写文件撞车：等它结束（或暂停）后再落地。
			if (worker.state === "running") {
				results.push(busyResult(worker));
				continue;
			}
			if ((worker.kind ?? "general") !== "general" || !copyDir || !worker.workingCopyPath) {
				results.push(noCopyResult(worker, "no-working-copy"));
				continue;
			}
			const now = Date.now();
			const measured = await this.measureWorkerCopy(current, worker);
			current = measured.session;
			const measuredWorker = current.workers.find((candidate) => candidate.id === worker.id) ?? worker;
			const verdict = this.computeVerdict(current, measuredWorker);
			const outcome = await landSwarmWorker(deps, current, measuredWorker.id, {
				landingId: `landing:${randomUUID()}`,
				now,
				verdict,
			});
			current = outcome.session;
			if (outcome.status === "conflicted") {
				// 已退役工蜂（从丢弃快照恢复）没人可唤醒：只记冲突事件，不动它的状态。
				const retired = worker.state === "retired";
				if (!retired) {
					current = {
						...current,
						workers: current.workers.map((candidate) =>
							candidate.id === worker.id
								? {
										...candidate,
										blockedReason: "sync-conflict" as const,
										blockedFiles: outcome.files.length,
										unlandedFiles: Math.max(measured.files.length, outcome.files.length),
									}
								: candidate,
						),
						updatedAt: now,
					};
				}
				current = appendBoardSystemEvent(current, {
					id: `post:${randomUUID()}`,
					event: { kind: "conflict", worker: worker.handle, files: outcome.files.length },
					timestamp: now,
				});
				results.push({
					worker: worker.handle,
					status: "conflicted",
					files: outcome.files,
					conflicts: outcome.conflicts,
				});
				if (!retired) {
					this.deps.wakeWorker?.(
						current,
						worker.id,
						`Landing conflict: ${outcome.files.join(", ")}. Resolve these files in your working copy; the coordinator will land again.`,
					);
				}
			} else if (outcome.status === "landed") {
				current = appendBoardSystemEvent(current, {
					id: `post:${randomUUID()}`,
					event: {
						kind: "landed",
						worker: worker.handle,
						files: outcome.files.length,
						verdict: verdict.verified ? "verified" : verdict.verdictOutdated ? "outdated" : "none",
					},
					timestamp: now,
				});
				if (current.status === "ending") {
					current = this.retireWorkerRecord(current, worker.id, now);
					if (worker.sessionId) await this.deps.disposeWorkerSession?.(worker.sessionId);
					current = this.finishEnding(current, now);
				}
				results.push({
					worker: worker.handle,
					status: "landed",
					files: outcome.files,
					conflicts: [],
					...(outcome.landing ? { landingId: outcome.landing.id } : {}),
				});
			} else {
				results.push(noCopyResult(worker, outcome.status));
			}
		}
		return { session: current, results };
	}

	async undoLand(input: {
		sourceRuntimeSessionId: string;
		sourceTurnId?: string;
		toolCallId?: string;
		signal?: AbortSignal;
		landingId: string;
	}): Promise<{ session: SwarmSessionDocument }> {
		const initial = this.findSession(input.sourceRuntimeSessionId);
		this.assertCoordinator(initial, input.sourceRuntimeSessionId);
		return this.deps.exclusive(initial.id, async () => {
			const current = this.findSession(input.sourceRuntimeSessionId);
			const deps = { snapshotTree: this.deps.snapshotTree, applyTree: this.deps.applyTree };
			const { session } = await undoSwarmLanding(deps, current, input.landingId, Date.now());
			await this.deps.persist(session);
			return { session };
		});
	}

	async restoreDiscard(input: {
		sourceRuntimeSessionId: string;
		sourceTurnId?: string;
		toolCallId?: string;
		signal?: AbortSignal;
		landingId: string;
	}): Promise<{ session: SwarmSessionDocument }> {
		const initial = this.findSession(input.sourceRuntimeSessionId);
		this.assertCoordinator(initial, input.sourceRuntimeSessionId);
		return this.deps.exclusive(initial.id, async () => {
			const current = this.findSession(input.sourceRuntimeSessionId);
			if (isTerminalStatus(current.status)) throw new Error("The swarm has ended.");
			const landing = (current.landings ?? []).find((candidate) => candidate.id === input.landingId);
			if (!landing || (landing.kind ?? "landed") !== "discarded" || landing.status !== "discarded") {
				throw new Error("These changes cannot be restored.");
			}
			if (!landing.discardSnapshot) throw new Error("These changes cannot be restored.");
			const worker = current.workers.find((candidate) => candidate.id === landing.workerId);
			if (!worker) throw new Error("These changes cannot be restored.");
			const copyDir = worker.workingCopyPath ?? this.deps.resolveWorkerCopyDir(current, worker.id);
			if (!copyDir) throw new Error("These changes cannot be restored.");
			const snapshot = landing.discardSnapshot;
			await this.deps.applyTree(copyDir, snapshot);
			const now = Date.now();
			const next: SwarmSessionDocument = {
				...current,
				workers: current.workers.map((candidate) =>
					candidate.id === worker.id
						? {
								...withoutBlocked(candidate),
								state: "retired" as const,
								unlandedFiles: landing.files.length,
								copyFingerprint: snapshotFingerprint(snapshot),
							}
						: candidate,
				),
				landings: (current.landings ?? []).map((candidate) =>
					candidate.id === input.landingId ? { ...candidate, status: "restored" as const } : candidate,
				),
				updatedAt: now,
			};
			await this.deps.persist(next);
			return { session: next };
		});
	}

	async removeWorker(input: {
		sourceRuntimeSessionId: string;
		sourceTurnId?: string;
		toolCallId?: string;
		signal?: AbortSignal;
		worker: string;
		changes?: "land" | "discard";
	}): Promise<{ session: SwarmSessionDocument }> {
		const initial = this.findSession(input.sourceRuntimeSessionId);
		this.assertCoordinator(initial, input.sourceRuntimeSessionId);
		return this.deps.exclusive(initial.id, async () => {
			const current = this.findSession(input.sourceRuntimeSessionId);
			const now = Date.now();
			const worker = current.workers.find(
				(candidate) =>
					candidate.handle === input.worker ||
					candidate.id === input.worker ||
					candidate.sessionId === input.worker,
			);
			if (!worker) throw new Error(`Unknown swarm worker: ${input.worker}`);
			if (worker.state === "retired") {
				if (!hasRestoredDiscard(current, worker.id)) {
					throw new Error(`Swarm worker is retired: ${worker.handle}`);
				}
				// 已退役工蜂恢复出来的改动再次被丢弃：刷新快照并把记录改回 discarded。
				const copyDir = worker.workingCopyPath ?? this.deps.resolveWorkerCopyDir(current, worker.id);
				const snapshot = copyDir ? await this.deps.snapshotTree(copyDir) : undefined;
				const next: SwarmSessionDocument = {
					...current,
					workers: current.workers.map((candidate) =>
						candidate.id === worker.id ? { ...withoutBlocked(candidate), unlandedFiles: 0 } : candidate,
					),
					landings: (current.landings ?? []).map((landing) =>
						(landing.kind ?? "landed") === "discarded" &&
						landing.workerId === worker.id &&
						landing.status === "restored"
							? {
									...landing,
									status: "discarded" as const,
									...(snapshot ? { discardSnapshot: snapshot } : {}),
									at: now,
								}
							: landing,
					),
					updatedAt: now,
				};
				const withEvent = appendBoardSystemEvent(next, {
					id: `post:${randomUUID()}`,
					event: { kind: "discarded", worker: worker.handle },
					timestamp: now,
				});
				const finished = this.finishEndingIfDone(withEvent, now);
				await this.deps.persist(finished);
				return { session: finished };
			}
			this.deps.interruptWorker?.(current, worker.id);
			let latest = current;
			const copyDir = this.deps.resolveWorkerCopyDir(current, worker.id) ?? worker.workingCopyPath;
			const hasCopy = (worker.kind ?? "general") === "general" && !!copyDir;
			const measured =
				hasCopy && copyDir
					? await this.measureWorkerCopy(current, worker)
					: { session: current, files: [] as string[], snapshot: undefined as TreeSnapshot | undefined };
			latest = measured.session;
			if (latest.workers.some((candidate) => candidate.id === worker.id && candidate.state === "running")) {
				// 已中断回合：先落回待命，后面才允许直接落地它。
				latest = {
					...latest,
					workers: latest.workers.map((candidate) =>
						candidate.id === worker.id
							? { ...candidate, state: "idle" as const, unfinishedTurn: true }
							: candidate,
					),
				};
			}
			const currentWorker = latest.workers.find((candidate) => candidate.id === worker.id) ?? worker;
			const changedFiles = measured.files;
			const hasChanges = changedFiles.length > 0 || (currentWorker.unlandedFiles ?? 0) > 0;
			if (hasChanges && !input.changes) {
				throw new Error(`@${worker.handle} has unlanded changes; choose changes=land or changes=discard`);
			}
			let retiredDoc: SwarmSessionDocument | undefined;
			if (input.changes === "land" && hasCopy && hasChanges) {
				const landed = await this.landSession(latest, { worker: worker.handle });
				latest = landed.session;
				const result = landed.results[0];
				if (result?.status === "conflicted") {
					throw new Error(`Landing conflict for @${worker.handle}: ${result.files.join(", ")}`);
				}
				if (result?.status === "worker-busy") {
					throw new Error(`@${worker.handle} is still working; try again after its turn ends`);
				}
				retiredDoc = this.retireWorkerRecord(latest, worker.id, now);
			} else if (input.changes === "discard" && hasCopy && hasChanges) {
				const snapshot = measured.snapshot;
				const files = changedFiles;
				const record: SwarmLandingRecord = {
					id: `landing:${randomUUID()}`,
					workerId: worker.id,
					files,
					kind: "discarded",
					status: "discarded",
					...(snapshot ? { discardSnapshot: snapshot } : {}),
					at: now,
				};
				latest = {
					...latest,
					landings: [...(latest.landings ?? []), record],
					updatedAt: now,
				};
				latest = appendBoardSystemEvent(latest, {
					id: `post:${randomUUID()}`,
					event: { kind: "discarded", worker: worker.handle },
					timestamp: now,
				});
				retiredDoc = this.retireWorkerRecord(latest, worker.id, now);
			} else {
				retiredDoc = this.retireWorkerRecord(latest, worker.id, now);
				if (retiredDoc.status !== "ending") {
					retiredDoc = appendBoardSystemEvent(retiredDoc, {
						id: `post:${randomUUID()}`,
						event: { kind: "retired", worker: worker.handle },
						timestamp: now,
					});
				}
			}
			const next = this.finishEndingIfDone(retiredDoc, now);
			if (worker.sessionId) await this.deps.disposeWorkerSession?.(worker.sessionId);
			await this.deps.persist(next);
			return { session: next };
		});
	}

	async endSwarm(input: {
		sourceRuntimeSessionId: string;
		sourceTurnId?: string;
		toolCallId?: string;
		signal?: AbortSignal;
		summary: string;
		unfinished?: readonly number[];
		choice?: SwarmEndChoice;
	}): Promise<{ session: SwarmSessionDocument }> {
		const initial = this.findSession(input.sourceRuntimeSessionId);
		this.assertCoordinator(initial, input.sourceRuntimeSessionId);
		return this.deps.exclusive(initial.id, async () => {
			const session = this.findSession(input.sourceRuntimeSessionId);
			this.assertCoordinator(session, input.sourceRuntimeSessionId);
			if (isTerminalStatus(session.status)) return { session };
			const now = Date.now();
			let current = session;
			for (const worker of session.workers) {
				if (worker.state === "retired" || (worker.kind ?? "general") !== "general") continue;
				const copyDir = this.deps.resolveWorkerCopyDir(current, worker.id) ?? worker.workingCopyPath;
				if (!copyDir) continue;
				current = (await this.measureWorkerCopy(current, worker)).session;
			}
			const { pauseReason: _pauseReason, pausedAt: _pausedAt, ...withoutPause } = current;
			if (input.choice?.kind === "continue") {
				const resumed: SwarmSessionDocument = {
					...withoutPause,
					status: "running",
					workers: current.workers.map((worker) =>
						worker.state === "paused" ? { ...worker, state: "idle" as const, unfinishedTurn: true } : worker,
					),
					updatedAt: now,
				};
				await this.deps.persist(resumed);
				return { session: resumed };
			}
			const unfinishedNumbers = new Set(input.unfinished ?? []);
			const summary = input.summary.trim();
			const next: SwarmSessionDocument = {
				...withoutPause,
				...(summary ? { summary } : {}),
				tasks: current.tasks.map((task, index) => {
					if (task.state === "completed" || task.state === "failed" || task.state === "cancelled") return task;
					if (unfinishedNumbers.has(index + 1)) return task;
					return { ...task, state: "completed" as const, updatedAt: now };
				}),
				updatedAt: now,
			};
			const awaiting = workersAwaitingLanding(next);
			if (input.choice) {
				const working = await this.applyEndChoice(next, awaiting, input.choice, now);
				// 选择可能直接来自运行中/暂停的蜂巢（活动面板先请求结束再在舞台选），
				// 这里统一进入结束流程，把所有未处理工蜂退役后才算完成。
				const finishing: SwarmSessionDocument = { ...working.session, status: "ending", updatedAt: now };
				const finished = this.finishEndingIfDone(finishing, now);
				await this.deps.persist(finished);
				if (working.failures.length > 0) throw new Error(working.failures.join("\n"));
				return { session: finished };
			}
			if (awaiting.length === 0) {
				const stopping = next;
				for (const worker of stopping.workers) {
					if (worker.state === "retired") continue;
					this.deps.interruptWorker?.(stopping, worker.id);
					if (worker.sessionId) await this.deps.disposeWorkerSession?.(worker.sessionId);
				}
				const finished = this.finishEndingIfDone(stopping, now, { force: true });
				await this.deps.persist(finished);
				return { session: finished };
			}
			// 有未落地改动：进入结束中，等用户选择；没有改动的工蜂先退役。
			const awaitingIds = new Set(awaiting.map((worker) => worker.id));
			let ending: SwarmSessionDocument = { ...next, status: "ending", updatedAt: now };
			for (const worker of ending.workers) {
				if (worker.state === "retired") continue;
				this.deps.interruptWorker?.(ending, worker.id);
				if (awaitingIds.has(worker.id)) {
					ending = {
						...ending,
						workers: ending.workers.map((candidate) => {
							if (candidate.id !== worker.id) return candidate;
							const { waitingFor: _waitingFor, ...rest } = candidate;
							return {
								...rest,
								state:
									candidate.state === "completed" || candidate.state === "failed"
										? candidate.state
										: ("idle" as const),
								unfinishedTurn:
									candidate.state === "running" || candidate.state === "paused"
										? true
										: candidate.unfinishedTurn,
							};
						}),
					};
				} else {
					ending = this.retireWorkerRecord(ending, worker.id, now);
					if (worker.sessionId) await this.deps.disposeWorkerSession?.(worker.sessionId);
				}
			}
			await this.deps.persist(ending);
			return { session: ending };
		});
	}

	private async applyEndChoice(
		session: SwarmSessionDocument,
		awaiting: readonly SwarmWorker[],
		choice: Exclude<SwarmEndChoice, { kind: "continue" }>,
		now: number,
	): Promise<{ readonly session: SwarmSessionDocument; readonly failures: readonly string[] }> {
		let working = session;
		const failures: string[] = [];
		for (const target of awaiting) {
			const worker = working.workers.find((candidate) => candidate.id === target.id) ?? target;
			const decision =
				choice.kind === "land-all"
					? "land"
					: choice.kind === "discard-all"
						? "discard"
						: choice.decisions[worker.handle];
			if (!decision) {
				failures.push(`No decision for @${worker.handle}`);
				continue;
			}
			if (decision === "land") {
				const landed = await this.landSession(working, { worker: worker.handle });
				working = landed.session;
				const result = landed.results[0];
				if (result?.status === "conflicted") {
					failures.push(`Landing conflict for @${worker.handle}: ${result.files.join(", ")}`);
					continue;
				}
				working = this.retireWorkerRecord(working, worker.id, now);
				if (worker.sessionId) await this.deps.disposeWorkerSession?.(worker.sessionId);
			} else {
				const copyDir = this.deps.resolveWorkerCopyDir(working, worker.id) ?? worker.workingCopyPath;
				if ((worker.kind ?? "general") === "general" && copyDir) {
					const snapshot = await this.deps.snapshotTree(copyDir);
					const files = worker.baseSnapshot ? changedPaths(worker.baseSnapshot, snapshot) : [];
					const landings = working.landings ?? [];
					const restored = landings.filter(
						(landing) =>
							(landing.kind ?? "landed") === "discarded" &&
							landing.workerId === worker.id &&
							landing.status === "restored",
					);
					if (restored.length > 0) {
						working = {
							...working,
							landings: landings.map((landing) =>
								restored.some((candidate) => candidate.id === landing.id)
									? {
											...landing,
											status: "discarded" as const,
											discardSnapshot: snapshot,
											files,
											at: now,
										}
									: landing,
							),
							updatedAt: now,
						};
					} else {
						const record: SwarmLandingRecord = {
							id: `landing:${randomUUID()}`,
							workerId: worker.id,
							files,
							kind: "discarded",
							status: "discarded",
							discardSnapshot: snapshot,
							at: now,
						};
						working = {
							...working,
							landings: [...landings, record],
							updatedAt: now,
						};
					}
				}
				working = appendBoardSystemEvent(working, {
					id: `post:${randomUUID()}`,
					event: { kind: "discarded", worker: worker.handle },
					timestamp: now,
				});
				working = this.retireWorkerRecord(working, worker.id, now);
				if (worker.sessionId) await this.deps.disposeWorkerSession?.(worker.sessionId);
			}
		}
		return { session: working, failures };
	}

	private retireWorkerRecord(session: SwarmSessionDocument, workerId: string, now: number): SwarmSessionDocument {
		return {
			...session,
			workers: session.workers.map((candidate) => {
				if (candidate.id !== workerId) return candidate;
				const { waitingFor: _waitingFor, ...rest } = withoutBlocked(candidate);
				return {
					...rest,
					state: "retired" as const,
					unlandedFiles: 0,
					unfinishedTurn: false,
				};
			}),
			updatedAt: now,
		};
	}

	/** 结束中：所有待落地改动处理完且工蜂都已退役时进入 completed。 */
	private finishEnding(session: SwarmSessionDocument, now: number): SwarmSessionDocument {
		const awaiting = new Set(workersAwaitingLanding(session).map((worker) => worker.id));
		let next = session;
		for (const worker of session.workers) {
			if (worker.state === "retired" || awaiting.has(worker.id)) continue;
			next = this.retireWorkerRecord(next, worker.id, now);
		}
		if (awaiting.size > 0 || next.workers.some((worker) => worker.state !== "retired")) return next;
		return { ...next, status: "completed", updatedAt: now };
	}

	/** 移除工蜂或落地后：最后一个工蜂退役且没有待落地改动时结束蜂巢。 */
	private finishEndingIfDone(
		session: SwarmSessionDocument,
		now: number,
		options?: { readonly force?: boolean },
	): SwarmSessionDocument {
		if (session.status === "ending") return this.finishEnding(session, now);
		const awaiting = workersAwaitingLanding(session);
		if (awaiting.length > 0) return session;
		if (!options?.force && session.workers.some((worker) => worker.state !== "retired")) return session;
		const allRetired = session.workers.every((worker) => worker.state === "retired");
		if (!allRetired) {
			let next = session;
			for (const worker of session.workers) {
				if (worker.state !== "retired") next = this.retireWorkerRecord(next, worker.id, now);
			}
			return { ...next, status: "completed", updatedAt: now };
		}
		return { ...session, status: "completed", updatedAt: now };
	}

	private async measureWorkerCopy(
		session: SwarmSessionDocument,
		worker: SwarmWorker,
	): Promise<{
		readonly session: SwarmSessionDocument;
		readonly files: readonly string[];
		readonly snapshot?: TreeSnapshot;
	}> {
		const copyDir = this.deps.resolveWorkerCopyDir(session, worker.id) ?? worker.workingCopyPath;
		if (!copyDir || (worker.kind ?? "general") !== "general") {
			return { session, files: [] };
		}
		const snapshot = await this.deps.snapshotTree(copyDir);
		const base = worker.baseSnapshot ?? snapshot;
		const files = changedPaths(base, snapshot);
		const fingerprint = snapshotFingerprint(snapshot);
		// 首次测量就发现未落地改动时也要记下时间，否则它会被误判为早于核实者的结论。
		const changedFingerprint =
			worker.copyFingerprint !== undefined
				? worker.copyFingerprint !== fingerprint
				: worker.copyChangedAt === undefined && files.length > 0;
		const now = Date.now();
		const updated: SwarmWorker = {
			...worker,
			unlandedFiles: files.length,
			copyFingerprint: fingerprint,
			...(changedFingerprint ? { copyChangedAt: files.length > 0 ? now : worker.copyChangedAt } : {}),
		};
		const changed =
			updated.unlandedFiles !== worker.unlandedFiles ||
			updated.copyFingerprint !== worker.copyFingerprint ||
			updated.copyChangedAt !== worker.copyChangedAt;
		if (!changed) return { session, files, snapshot };
		return {
			session: {
				...session,
				workers: session.workers.map((candidate) => (candidate.id === worker.id ? updated : candidate)),
				updatedAt: now,
			},
			files,
			snapshot,
		};
	}

	/** 核实者针对该工蜂当前副本的结论：当前已核实，或核实后副本又变过。 */
	private computeVerdict(
		session: SwarmSessionDocument,
		worker: SwarmWorker,
	): { readonly verified: boolean; readonly verdictOutdated: boolean } {
		let lastLandingAt = 0;
		for (const landing of session.landings ?? []) {
			if ((landing.kind ?? "landed") !== "landed") continue;
			if (landing.workerId !== worker.id || landing.status !== "landed") continue;
			if (landing.at > lastLandingAt) lastLandingAt = landing.at;
		}
		let latestVerdictAt = 0;
		for (const post of session.board) {
			if (post.system || post.source === "system") continue;
			const author = session.workers.find((candidate) => candidate.id === post.authorWorkerId);
			if (!author || (author.kind ?? "general") !== "verifier") continue;
			const addressed = (post.to ?? []).includes(worker.handle) || post.text.includes(`@${worker.handle}`);
			if (!addressed) continue;
			if (post.timestamp <= lastLandingAt) continue;
			if (post.timestamp > latestVerdictAt) latestVerdictAt = post.timestamp;
		}
		if (latestVerdictAt === 0) return { verified: false, verdictOutdated: false };
		const changedAt = worker.copyChangedAt ?? 0;
		if (changedAt <= latestVerdictAt) return { verified: true, verdictOutdated: false };
		return { verified: false, verdictOutdated: true };
	}

	async claimPaths(input: {
		sourceRuntimeSessionId: string;
		paths: readonly string[];
		release?: boolean;
	}): Promise<{ session: SwarmSessionDocument; paths: readonly string[] }> {
		const initial = this.findSession(input.sourceRuntimeSessionId);
		return this.deps.exclusive(initial.id, async () => {
			const session = this.findSession(input.sourceRuntimeSessionId);
			this.assertSwarmActive(session, "claim paths");
			const participant = this.resolveParticipant(session, input.sourceRuntimeSessionId);
			if (participant.kind !== "worker") throw new Error("Only a worker may claim paths");
			const worker = resolveActiveWorker(session, participant.id);
			const normalized = input.paths.map(normalizeClaimPath);
			for (const path of normalized) {
				if (!path) throw new Error("Claim path must not be empty");
			}
			let paths: readonly string[];
			if (input.release) {
				paths = (worker.paths ?? []).filter((path) => !normalized.includes(normalizeClaimPath(path)));
			} else {
				for (const other of session.workers) {
					if (other.id === worker.id || other.state === "retired") continue;
					for (const claimed of other.paths ?? []) {
						if (normalized.some((path) => claimsOverlap(path, normalizeClaimPath(claimed)))) {
							throw new Error(`Path ${claimed} is already claimed by @${other.handle}`);
						}
					}
				}
				paths = [...new Set([...(worker.paths ?? []), ...normalized])];
			}
			const next: SwarmSessionDocument = {
				...session,
				workers: session.workers.map((candidate) =>
					candidate.id === worker.id ? { ...candidate, paths } : candidate,
				),
				updatedAt: Date.now(),
			};
			await this.deps.persist(next);
			this.deps.syncWorkerClaims?.(next, worker.id);
			return { session: next, paths };
		});
	}

	async readBoard(input: {
		sourceRuntimeSessionId: string;
		filter?: Parameters<typeof queryBoard>[1];
	}): Promise<{ posts: readonly SwarmBoardPost[]; session: SwarmSessionDocument }> {
		const session = this.findSession(input.sourceRuntimeSessionId);
		return { posts: queryBoard(session, input.filter), session };
	}

	async postBoard(input: {
		sourceRuntimeSessionId: string;
		sourceTurnId?: string;
		toolCallId?: string;
		signal?: AbortSignal;
		intent: SwarmBoardPost["intent"];
		text: string;
		to?: readonly string[];
		source?: "user-directive";
	}): Promise<{ post: SwarmBoardPost }> {
		const initial = this.findSession(input.sourceRuntimeSessionId);
		const posted = await this.deps.exclusive(initial.id, async () => {
			const session = this.findSession(input.sourceRuntimeSessionId);
			this.assertSwarmActive(session, "post to the board");
			const participant = this.resolveParticipant(session, input.sourceRuntimeSessionId);
			const { session: next, post } = appendBoardMessage(session, {
				id: `post:${randomUUID()}`,
				authorWorkerId: participant.kind === "coordinator" ? session.coordinator.id : participant.id,
				text: input.text,
				intent: input.intent,
				...(input.to ? { to: input.to } : {}),
				source: input.source ?? "model",
				timestamp: Date.now(),
			});
			await this.deps.persist(next);
			return { session: next, post };
		});
		// 唤醒在锁外触发：被唤醒方会再次进入互斥队列读取最新留言板。
		for (const delivery of posted.post.deliveries ?? []) {
			if (delivery.intent !== "question") continue;
			if (delivery.recipientId === posted.session.coordinator.id) {
				this.deps.wakeCoordinator?.(
					posted.session,
					formatBoardPostForModel(posted.session, posted.post, { truncate: true }),
				);
			} else {
				this.deps.wakeWorker?.(
					posted.session,
					delivery.recipientId,
					formatBoardPostForModel(posted.session, posted.post),
				);
			}
		}
		return { post: posted.post };
	}
}

function resolveActiveWorker(session: SwarmSessionDocument, reference: string): SwarmWorker {
	const worker = session.workers.find(
		(candidate) => candidate.handle === reference || candidate.id === reference || candidate.sessionId === reference,
	);
	if (!worker) throw new Error(`Unknown swarm worker: ${reference}`);
	if (worker.state === "retired") throw new Error(`Swarm worker is retired: ${worker.handle}`);
	return worker;
}

/** 蜂后落地时：在职工蜂，或已退役但改动从丢弃快照恢复出来的工蜂。 */
function resolveLandableWorker(session: SwarmSessionDocument, reference: string): SwarmWorker {
	const worker = session.workers.find(
		(candidate) => candidate.handle === reference || candidate.id === reference || candidate.sessionId === reference,
	);
	if (!worker) throw new Error(`Unknown swarm worker: ${reference}`);
	if (worker.state === "retired" && !hasRestoredDiscard(session, worker.id)) {
		throw new Error(`Swarm worker is retired: ${worker.handle}`);
	}
	return worker;
}

function hasRestoredDiscard(session: SwarmSessionDocument, workerId: string): boolean {
	return (session.landings ?? []).some(
		(landing) =>
			(landing.kind ?? "landed") === "discarded" && landing.workerId === workerId && landing.status === "restored",
	);
}

function withoutBlocked(worker: SwarmWorker): SwarmWorker {
	const { blockedReason: _blockedReason, blockedFiles: _blockedFiles, ...rest } = worker;
	return rest;
}

/**
 * 校验一批新工蜂定义与工作方式、已有工蜂声明路径是否兼容。
 * 必须在创建蜂巢状态、工作副本或只读闸门之前调用，避免失败留下半成品。
 */
export function validateWorkerDefinitions(
	workspaceMode: SwarmSessionDocument["workspaceMode"],
	existingWorkers: readonly Pick<SwarmWorker, "handle" | "state" | "paths">[],
	definitions: readonly SpawnWorkerDefinition[],
): void {
	const claimedWorkers = existingWorkers
		.filter((worker) => worker.state !== "retired")
		.map((worker) => ({ handle: worker.handle, paths: worker.paths ?? [] }));
	for (const definition of definitions) {
		const kind = definition.kind ?? "general";
		const paths = definition.paths ?? [];
		if (workspaceMode === "shared" && kind === "general" && paths.length === 0) {
			throw new Error(`Shared workspace requires paths for worker @${definition.name}`);
		}
		if (paths.length > 0 && (workspaceMode !== "shared" || kind !== "general")) {
			throw new Error(`paths are only valid for general workers in shared workspace (@${definition.name})`);
		}
		for (const other of claimedWorkers) {
			if (other.handle === definition.name) continue;
			for (const claimed of other.paths) {
				if (paths.some((path) => claimsOverlap(normalizeClaimPath(path), normalizeClaimPath(claimed)))) {
					throw new Error(`Path ${claimed} is already claimed by @${other.handle}`);
				}
			}
		}
		claimedWorkers.push({ handle: definition.name, paths });
	}
}

function normalizeClaimPath(path: string): string {
	return path.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "").toLowerCase();
}

function claimsOverlap(left: string, right: string): boolean {
	return left === right || left.startsWith(`${right}/`) || right.startsWith(`${left}/`);
}

function noCopyResult(
	worker: SwarmWorker,
	reason: "shared" | "no-working-copy",
): {
	worker: string;
	status: "no-working-copy";
	files: readonly string[];
	conflicts: readonly SwarmConflictForModel[];
} {
	void reason;
	return { worker: worker.handle, status: "no-working-copy", files: [], conflicts: [] };
}

function busyResult(worker: SwarmWorker): {
	worker: string;
	status: "worker-busy";
	files: readonly string[];
	conflicts: readonly SwarmConflictForModel[];
} {
	return { worker: worker.handle, status: "worker-busy", files: [], conflicts: [] };
}
