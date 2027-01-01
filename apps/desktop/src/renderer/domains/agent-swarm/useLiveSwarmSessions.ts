import type { SwarmSessionDocument } from "@astravia/agent-swarm";
import { shareStructure } from "@shared/lib/share-structure";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const REFRESH_INTERVAL_MS = 3_000;

interface Subscription {
	disposed: boolean;
	unsubscribe?: () => void;
}

interface PushMark {
	readonly epoch: number;
	readonly seq: number;
}

type SessionSubscribe = (id: string, handler: (session: SwarmSessionDocument) => void) => Promise<() => void>;

function pruneSubscriptions(subscriptions: Map<string, Subscription>, wanted: ReadonlySet<string>): void {
	for (const [id, subscription] of subscriptions) {
		if (wanted.has(id)) continue;
		subscription.disposed = true;
		subscription.unsubscribe?.();
		subscriptions.delete(id);
	}
}

/**
 * 蜂巢会话的实时数据源：按调用方给定的加载器低频刷新（兜底），并对每个选中蜂巢
 * 以及每个协调者会话建立推送订阅。主进程每写入一次蜂巢状态就推送最新文档，
 * 首次惰性建巢时 renderer 在拿到蜂巢 id 之前就已订阅协调者，无需等待下一轮轮询。
 *
 * `key` 变化代表加载条件（会话 id / 工作区会话列表）变了，此时重启定时器并重新加载。
 * `coordinatorIds` 为需要按协调者会话 id 订阅的列表，可与蜂巢订阅同时存在。
 */
export function useLiveSwarmSessions(
	load: () => Promise<readonly SwarmSessionDocument[]>,
	key: string,
	coordinatorIds?: readonly string[],
): { readonly sessions: readonly SwarmSessionDocument[]; readonly refresh: () => Promise<void> } {
	const [sessions, setSessions] = useState<readonly SwarmSessionDocument[]>([]);
	const loadRef = useRef(load);
	loadRef.current = load;
	const sessionSubscriptionsRef = useRef(new Map<string, Subscription>());
	const coordinatorSubscriptionsRef = useRef(new Map<string, Subscription>());
	/** 推送序号与加载起点比较：加载期间到达的推送不能被旧轮询结果抹掉。 */
	const pushSeqRef = useRef(0);
	const pushedRef = useRef(new Map<string, PushMark>());
	/** `key` 变化后自增，丢弃旧加载条件返回的异步结果。 */
	const epochRef = useRef(0);
	const previousKeyRef = useRef(key);

	const coordinatorKey = (coordinatorIds ?? [])
		.filter((id) => id.length > 0)
		.filter((id, index, ids) => ids.indexOf(id) === index)
		.join("\u0000");
	// key 字符串相同即内容相同，避免调用方每次渲染传新数组导致反复订阅/退订。
	const normalizedCoordinatorIds = useMemo(
		() => (coordinatorKey ? coordinatorKey.split("\u0000") : []),
		[coordinatorKey],
	);

	const applyPush = useCallback((next: SwarmSessionDocument) => {
		pushSeqRef.current += 1;
		pushedRef.current.set(next.id, { epoch: epochRef.current, seq: pushSeqRef.current });
		setSessions(updateSession(next));
	}, []);

	const mergeList = useCallback(
		(selected: readonly SwarmSessionDocument[], epoch: number, seqAtStart: number) => {
			const selectedIds = new Set(selected.map((session) => session.id));
			pruneSubscriptions(sessionSubscriptionsRef.current, selectedIds);
			setSessions((current) =>
				mergeSelected(current, selected, (id) => {
					const pushed = pushedRef.current.get(id);
					return pushed !== undefined && pushed.epoch === epoch && pushed.seq > seqAtStart;
				}),
			);
			const subscribe = window.astravia?.agentSwarm?.subscribe;
			if (typeof subscribe !== "function") return;
			for (const session of selected) {
				if (sessionSubscriptionsRef.current.has(session.id)) continue;
				const subscription: Subscription = { disposed: false };
				sessionSubscriptionsRef.current.set(session.id, subscription);
				void Promise.resolve()
					.then(() => subscribe(session.id, applyPush))
					.then((unsubscribe) => {
						if (subscription.disposed) unsubscribe();
						else subscription.unsubscribe = unsubscribe;
					})
					.catch(() => undefined);
			}
		},
		[applyPush],
	);

	const refresh = useCallback(async () => {
		const epoch = epochRef.current;
		const seqAtStart = pushSeqRef.current;
		try {
			const loaded = await loadRef.current();
			if (epochRef.current !== epoch) return;
			mergeList(loaded, epoch, seqAtStart);
		} catch {
			// 预加载不可用或宿主未就绪时保持当前状态。
		}
	}, [mergeList]);

	useEffect(() => {
		const previousKey = previousKeyRef.current;
		if (previousKey !== key) {
			previousKeyRef.current = key;
			epochRef.current += 1;
			pushedRef.current.clear();
			// 会话被删除或活动会话清空时立即撤下旧蜂巢，不等异步加载返回，避免面板残留上一会话信息。
			if (!key) setSessions([]);
		}
		void refresh();
		if (!key) return;
		const timer = setInterval(() => void refresh(), REFRESH_INTERVAL_MS);
		return () => clearInterval(timer);
	}, [refresh, key]);

	// 协调者级订阅：首次惰性建巢前就能收到新蜂巢推送。只在 id 列表变化或卸载时增删。
	useEffect(() => {
		const subscriptions = coordinatorSubscriptionsRef.current;
		pruneSubscriptions(subscriptions, new Set(normalizedCoordinatorIds));
		if (normalizedCoordinatorIds.length === 0) return;
		const subscribeCoordinator: SessionSubscribe | undefined = window.astravia?.agentSwarm?.subscribeCoordinator;
		if (typeof subscribeCoordinator !== "function") return;
		for (const id of normalizedCoordinatorIds) {
			if (subscriptions.has(id)) continue;
			const subscription: Subscription = { disposed: false };
			subscriptions.set(id, subscription);
			void Promise.resolve()
				.then(() => subscribeCoordinator(id, applyPush))
				.then((unsubscribe) => {
					if (subscription.disposed) unsubscribe();
					else subscription.unsubscribe = unsubscribe;
				})
				.catch(() => undefined);
		}
	}, [normalizedCoordinatorIds, applyPush]);

	useEffect(
		() => () => {
			// 卸载后仍在途的加载结果不能再落回状态或重新建立订阅。
			epochRef.current += 1;
			pushedRef.current.clear();
			for (const subscriptions of [sessionSubscriptionsRef.current, coordinatorSubscriptionsRef.current]) {
				for (const subscription of subscriptions.values()) {
					subscription.disposed = true;
					subscription.unsubscribe?.();
				}
				subscriptions.clear();
			}
		},
		[],
	);

	return { sessions, refresh };
}

/** 按蜂后会话 id 读取单个蜂巢；重启后也能从会话文档恢复。 */
export async function loadSwarmByCoordinator(runtimeId: string): Promise<readonly SwarmSessionDocument[]> {
	try {
		const found = await window.astravia.agentSwarm.findByCoordinator(runtimeId);
		return found ? [found] : [];
	} catch {
		return [];
	}
}

/** 整棵工作树快照是文件内容本身，渲染端不读；不参与逐字段比较，避免每次推送都比较大字符串。 */
const OPAQUE_SWARM_FIELDS = new Set(["baseSnapshot", "undoSnapshot", "discardSnapshot"]);

/** 主进程每推一次整份文档都是新对象：沿用没变的部分，只有真正变化的路径换新引用。 */
function shareDocument(previous: SwarmSessionDocument, next: SwarmSessionDocument): SwarmSessionDocument {
	return shareStructure(previous, next, OPAQUE_SWARM_FIELDS);
}

function sameList(left: readonly SwarmSessionDocument[], right: readonly SwarmSessionDocument[]): boolean {
	return left.length === right.length && left.every((session, index) => session === right[index]);
}

function isTerminal(status: SwarmSessionDocument["status"]): boolean {
	return status === "completed" || status === "failed" || status === "cancelled";
}

/**
 * 同一毫秒内时间戳可能相同：结束/进行中的蜂巢不能被晚到的重启暂停快照拉回，
 * 已结束的蜂巢也不能被任何未结束快照复活。
 */
function isStaleSnapshot(previous: SwarmSessionDocument, next: SwarmSessionDocument): boolean {
	if (next.updatedAt < previous.updatedAt) return true;
	if (next.updatedAt > previous.updatedAt) return false;
	if (isTerminal(previous.status) && !isTerminal(next.status)) return true;
	if (next.status === "paused" && next.pauseReason === "app-restart" && previous.status !== "paused") return true;
	return false;
}

function mergeSelected(
	current: readonly SwarmSessionDocument[],
	selected: readonly SwarmSessionDocument[],
	shouldRetain: (id: string) => boolean,
): readonly SwarmSessionDocument[] {
	const currentById = new Map(current.map((session) => [session.id, session]));
	const merged = selected
		.map((session) => {
			const known = currentById.get(session.id);
			if (!known) return session;
			// 主进程的异步旧快照（例如重启暂停的落盘晚于结束）不能把本地状态拉回更早的阶段；
			// 同一毫秒内到达的推送已经比这次加载更新，旧加载结果不能凭相同时间戳覆盖它。
			if (isStaleSnapshot(known, session)) return known;
			if (shouldRetain(session.id) && session.updatedAt <= known.updatedAt) return known;
			return shareDocument(known, session);
		})
		.sort((left, right) => right.updatedAt - left.updatedAt);
	const selectedIds = new Set(selected.map((session) => session.id));
	// 轮询发起后由推送新增的蜂巢（例如首次惰性建巢）不能被这次旧轮询的空结果抹掉。
	const retained = current.filter((session) => !selectedIds.has(session.id) && shouldRetain(session.id));
	const combined =
		retained.length === 0 ? merged : [...merged, ...retained].sort((left, right) => right.updatedAt - left.updatedAt);
	return sameList(current, combined) ? current : combined;
}

function updateSession(
	next: SwarmSessionDocument,
): (current: readonly SwarmSessionDocument[]) => readonly SwarmSessionDocument[] {
	return (current) => {
		const previous = current.find((session) => session.id === next.id);
		// 主进程的异步旧快照（例如重启暂停的落盘晚于结束）不能把本地状态拉回更早的阶段。
		if (previous && isStaleSnapshot(previous, next)) return current;
		const merged = previous ? shareDocument(previous, next) : next;
		const rest = current.filter((session) => session.id !== next.id);
		const sorted = [merged, ...rest].sort((left, right) => right.updatedAt - left.updatedAt);
		return sameList(current, sorted) ? current : sorted;
	};
}
