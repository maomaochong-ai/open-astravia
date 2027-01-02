import { isDeepStrictEqual } from "node:util";
import {
	isSwarmSessionStateRecord,
	parseSwarmSessionDocument,
	SWARM_SESSION_STATE_CUSTOM_TYPE,
	type SwarmLandingRecord,
	type SwarmSessionDocument,
	type SwarmSessionStateRecord,
	type SwarmWorker,
	type TreeSnapshot,
} from "@astravia/agent-swarm";
import type { SwarmSnapshotStore } from "./swarm-snapshot-store.js";

interface SwarmConversationEntry {
	readonly type: string;
	readonly customType?: string;
	readonly data?: unknown;
}

interface SwarmConversationDocument {
	readonly entries: readonly SwarmConversationEntry[];
}

/**
 * 蜂巢会话状态的持久化端口：读蜂后协调会话的 metadata 记录并追加新记录。
 * 由 RuntimeHost 在组合根处满足，测试用内存假实现替换。
 */
export interface SwarmSessionConversationPort {
	readSessionDocument(sessionId: string): SwarmConversationDocument;
	appendSessionMetadataEntry(sessionId: string, customType: string, data?: unknown): Promise<void>;
}

/** 每个会话一把互斥锁，串行化读改写，避免并发回合互相覆盖。 */
class SwarmOperationQueue {
	private readonly queues = new Map<string, Promise<unknown>>();

	run<T>(sessionId: string, operation: () => Promise<T>): Promise<T> {
		const previous = this.queues.get(sessionId) ?? Promise.resolve();
		const next = previous.then(operation, operation);
		this.queues.set(
			sessionId,
			next.catch(() => undefined),
		);
		return next;
	}
}

/**
 * 蜂巢会话状态的唯一所有者：内存缓存 + 持久化到蜂后协调会话的 custom 记录。
 * 蜂巢会话是一次性的（蜂后 + 工蜂 + 任务 + 留言板都在这份文档里），因此不像专家团
 * 需要额外的 work-item / delivery / attempt 协作存储。
 */
export interface SwarmSessionStateRepositoryOptions {
	/** 读到无法解析的蜂巢记录时上报（与参考实现一致：坏记录跳过，不拖垮整只蜂巢）。 */
	readonly onIssue?: (message: string) => void;
	/**
	 * 树快照的外部存储。提供时写入会话文档前把工蜂基准快照与落地的撤销/丢弃快照
	 * 换成引用，读回时再还原；整棵文件内容不进入会话文档。
	 */
	readonly snapshots?: SwarmSnapshotStore;
}

export class SwarmSessionStateRepository {
	private readonly sessions = new Map<string, SwarmSessionDocument>();
	/** 从会话记录里读到的历史蜂巢，只供查看与路径解析，不算活跃会话。 */
	private readonly history = new Map<string, SwarmSessionDocument>();
	private readonly transactions = new SwarmOperationQueue();

	constructor(
		private readonly conversation: SwarmSessionConversationPort,
		private readonly options: SwarmSessionStateRepositoryOptions = {},
	) {}

	get(sessionId: string): SwarmSessionDocument | undefined {
		return this.sessions.get(sessionId);
	}

	set(session: SwarmSessionDocument): void {
		this.sessions.set(session.id, session);
	}

	/** 按 id 取蜂巢：活跃缓存优先，其次是只读历史（用于打开更早蜂巢的工蜂记录）。 */
	getRecord(sessionId: string): SwarmSessionDocument | undefined {
		return this.sessions.get(sessionId) ?? this.history.get(sessionId);
	}

	remove(sessionId: string): void {
		this.sessions.delete(sessionId);
	}

	values(): readonly SwarmSessionDocument[] {
		return [...this.sessions.values()];
	}

	async persist(session: SwarmSessionDocument): Promise<void> {
		const coordinatorSessionId = session.coordinator.sessionId;
		const stored = await this.externalizeSnapshots(session);
		const record: SwarmSessionStateRecord = { customType: SWARM_SESSION_STATE_CUSTOM_TYPE, session: stored };
		const document = this.conversation.readSessionDocument(coordinatorSessionId);
		let latest: SwarmConversationEntry | undefined;
		for (let index = document.entries.length - 1; index >= 0; index -= 1) {
			const entry = document.entries[index];
			if (entry?.type === "custom" && entry.customType === SWARM_SESSION_STATE_CUSTOM_TYPE) {
				latest = entry;
				break;
			}
		}
		if (
			!latest ||
			latest.type !== "custom" ||
			!isSwarmSessionStateRecord(latest.data) ||
			!isDeepStrictEqual(latest.data.session, stored)
		) {
			await this.conversation.appendSessionMetadataEntry(
				coordinatorSessionId,
				SWARM_SESSION_STATE_CUSTOM_TYPE,
				record,
			);
		}
		this.set(session);
	}

	/** 把会话文档里的内联快照移进外部存储，只在记录里留下引用。 */
	private async externalizeSnapshots(session: SwarmSessionDocument): Promise<SwarmSessionDocument> {
		const store = this.options.snapshots;
		if (!store) return session;
		let changed = false;
		const workers = await Promise.all(
			session.workers.map(async (worker) => {
				if (!worker.baseSnapshot) return worker;
				changed = true;
				const { baseSnapshot, ...rest } = worker;
				return { ...rest, baseSnapshotRef: await store.save(baseSnapshot as TreeSnapshot) };
			}),
		);
		const landings = await Promise.all(
			(session.landings ?? []).map(async (landing) => {
				let next = landing;
				if (next.undoSnapshot) {
					changed = true;
					const { undoSnapshot, ...rest } = next;
					next = { ...rest, undoSnapshotRef: await store.save(undoSnapshot) };
				}
				if (next.discardSnapshot) {
					changed = true;
					const { discardSnapshot, ...rest } = next;
					next = { ...rest, discardSnapshotRef: await store.save(discardSnapshot) };
				}
				return next;
			}),
		);
		if (!changed) return session;
		return { ...session, workers, ...(session.landings ? { landings } : {}) };
	}

	/** 读回时按记录里的引用把快照还原成内联形态，供运行期合并与恢复使用。 */
	private hydrateSnapshots(session: SwarmSessionDocument): SwarmSessionDocument {
		const store = this.options.snapshots;
		if (!store) return session;
		let changed = false;
		const workers = session.workers.map((worker): SwarmWorker => {
			if (worker.baseSnapshot || !worker.baseSnapshotRef) return worker;
			const snapshot = store.load(worker.baseSnapshotRef);
			if (!snapshot) return worker;
			changed = true;
			return { ...worker, baseSnapshot: snapshot };
		});
		const landings = session.landings?.map((landing): SwarmLandingRecord => {
			let next = landing;
			if (!next.undoSnapshot && next.undoSnapshotRef) {
				const snapshot = store.load(next.undoSnapshotRef);
				if (snapshot) {
					changed = true;
					next = { ...next, undoSnapshot: snapshot };
				}
			}
			if (!next.discardSnapshot && next.discardSnapshotRef) {
				const snapshot = store.load(next.discardSnapshotRef);
				if (snapshot) {
					changed = true;
					next = { ...next, discardSnapshot: snapshot };
				}
			}
			return next;
		});
		if (!changed) return session;
		return { ...session, workers, ...(landings ? { landings } : {}) };
	}

	loadFrom(coordinatorSessionId: string): SwarmSessionDocument | undefined {
		const document = this.conversation.readSessionDocument(coordinatorSessionId);
		for (let index = document.entries.length - 1; index >= 0; index -= 1) {
			const entry = document.entries[index];
			if (entry?.type !== "custom" || entry.customType !== SWARM_SESSION_STATE_CUSTOM_TYPE) continue;
			if (!isSwarmSessionStateRecord(entry.data)) continue;
			try {
				const session = this.hydrateSnapshots(parseSwarmSessionDocument(entry.data.session));
				this.set(session);
				return session;
			} catch (error) {
				// 单条损坏或旧版本记录不能让整只蜂巢消失：报告后向前找上一条可解析的状态。
				this.options.onIssue?.(
					`Invalid ${SWARM_SESSION_STATE_CUSTOM_TYPE} record in session ${coordinatorSessionId}: ${error instanceof Error ? error.message : String(error)}`,
				);
			}
		}
		return undefined;
	}

	/**
	 * 只读一个蜂后会话里记录的全部蜂巢（按 id 取最新记录），按开始时间升序。
	 * 历史蜂巢不并入活跃缓存，避免回看旧蜂巢后被当成本轮蜂巢或重复出现在列表里。
	 */
	readAllFrom(coordinatorSessionId: string): readonly SwarmSessionDocument[] {
		const document = this.conversation.readSessionDocument(coordinatorSessionId);
		const byId = new Map<string, SwarmSessionDocument>();
		for (const entry of document.entries) {
			if (entry?.type !== "custom" || entry.customType !== SWARM_SESSION_STATE_CUSTOM_TYPE) continue;
			if (!isSwarmSessionStateRecord(entry.data)) continue;
			try {
				const session = this.hydrateSnapshots(parseSwarmSessionDocument(entry.data.session));
				byId.set(session.id, session);
			} catch (error) {
				// 损坏的旧记录不影响读取其它蜂巢。
				this.options.onIssue?.(
					`Invalid ${SWARM_SESSION_STATE_CUSTOM_TYPE} record in session ${coordinatorSessionId}: ${error instanceof Error ? error.message : String(error)}`,
				);
			}
		}
		const sessions = [...byId.values()].sort(
			(left, right) => left.createdAt - right.createdAt || left.id.localeCompare(right.id),
		);
		for (const session of sessions) this.history.set(session.id, session);
		return sessions;
	}

	/** 在同一蜂巢的互斥队列里执行一次完整的读改写（或一组需要原子的操作）。 */
	exclusive<T>(sessionId: string, operation: () => Promise<T>): Promise<T> {
		return this.transactions.run(sessionId, operation);
	}

	coordinate<T>(
		sessionId: string,
		load: () => Promise<SwarmSessionDocument>,
		operation: (session: SwarmSessionDocument) => Promise<T>,
	): Promise<T> {
		return this.transactions.run(sessionId, async () => operation(await load()));
	}

	coordinateLoaded<T>(sessionId: string, operation: (session: SwarmSessionDocument) => Promise<T>): Promise<T> {
		return this.transactions.run(sessionId, async () => {
			const session = this.get(sessionId);
			if (!session) throw new Error(`Swarm session is not loaded: ${sessionId}`);
			return operation(session);
		});
	}
}
