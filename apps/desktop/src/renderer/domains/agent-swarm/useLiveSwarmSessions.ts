import type { SwarmSessionDocument } from "@astravia/agent-swarm";
import { shareStructure } from "@shared/lib/share-structure";
import { useCallback, useEffect, useRef, useState } from "react";

const REFRESH_INTERVAL_MS = 3_000;

interface Subscription {
	disposed: boolean;
	unsubscribe?: () => void;
}

/**
 * 蜂巢会话的实时数据源：按调用方给定的加载器低频刷新，并对每个选中蜂巢建立推送订阅。
 * 主进程每写入一次蜂巢状态就推送最新文档，任务完成与进度勾选无需等待下一次轮询。
 * `key` 变化代表加载条件（会话 id / 工作区会话列表）变了，此时重启定时器并重新加载。
 */
export function useLiveSwarmSessions(
	load: () => Promise<readonly SwarmSessionDocument[]>,
	key: string,
): { readonly sessions: readonly SwarmSessionDocument[]; readonly refresh: () => Promise<void> } {
	const [sessions, setSessions] = useState<readonly SwarmSessionDocument[]>([]);
	const loadRef = useRef(load);
	loadRef.current = load;
	const subscriptionsRef = useRef(new Map<string, Subscription>());

	const mergeList = useCallback((selected: readonly SwarmSessionDocument[]) => {
		const selectedIds = new Set(selected.map((session) => session.id));
		for (const [id, subscription] of subscriptionsRef.current) {
			if (selectedIds.has(id)) continue;
			subscription.disposed = true;
			subscription.unsubscribe?.();
			subscriptionsRef.current.delete(id);
		}
		setSessions((current) => mergeSelected(current, selected));
		for (const session of selected) {
			if (subscriptionsRef.current.has(session.id)) continue;
			const subscription: Subscription = { disposed: false };
			subscriptionsRef.current.set(session.id, subscription);
			void Promise.resolve()
				.then(() => window.astravia.agentSwarm.subscribe(session.id, (next) => setSessions(updateSession(next))))
				.then((unsubscribe) => {
					if (subscription.disposed) unsubscribe();
					else subscription.unsubscribe = unsubscribe;
				})
				.catch(() => undefined);
		}
	}, []);

	const refresh = useCallback(async () => {
		try {
			mergeList(await loadRef.current());
		} catch {
			// 预加载不可用或宿主未就绪时保持当前状态。
		}
	}, [mergeList]);

	useEffect(() => {
		void refresh();
		if (!key) return;
		const timer = setInterval(() => void refresh(), REFRESH_INTERVAL_MS);
		return () => clearInterval(timer);
	}, [refresh, key]);

	useEffect(
		() => () => {
			for (const subscription of subscriptionsRef.current.values()) {
				subscription.disposed = true;
				subscription.unsubscribe?.();
			}
			subscriptionsRef.current.clear();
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
): readonly SwarmSessionDocument[] {
	const currentById = new Map(current.map((session) => [session.id, session]));
	const merged = selected
		.map((session) => {
			const known = currentById.get(session.id);
			if (!known) return session;
			// 主进程的异步旧快照（例如重启暂停的落盘晚于结束）不能把本地状态拉回更早的阶段。
			return isStaleSnapshot(known, session) ? known : shareDocument(known, session);
		})
		.sort((left, right) => right.updatedAt - left.updatedAt);
	return sameList(current, merged) ? current : merged;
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
