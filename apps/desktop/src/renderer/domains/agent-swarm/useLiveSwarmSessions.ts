import type { SwarmSessionDocument } from "@astravia/agent-swarm";
import { shareStructure } from "@shared/lib/share-structure";
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";

const REFRESH_INTERVAL_MS = 3_000;

const EMPTY_SESSIONS: readonly SwarmSessionDocument[] = [];

interface PushMark {
	readonly epoch: number;
	readonly seq: number;
}

type DocListener = (session: SwarmSessionDocument) => void;
type SessionSubscribe = (id: string, handler: DocListener) => Promise<() => void>;

interface SharedSubscription {
	readonly listeners: Set<DocListener>;
	unsubscribe?: () => void;
	disposed: boolean;
}

/**
 * 同一 ipcRenderer 里多个组件看同一个蜂巢/协调者时只保留一条 IPC 订阅。
 * 主进程每个订阅都会单独发送整份文档，重复订阅会把同一条推送变成多份 IPC 消息。
 * 预加载层已经做到单监听器分发，这里进一步把订阅目标本身去重。
 */
const sharedSwarmSubscriptions = new Map<string, SharedSubscription>();
const sharedCoordinatorSubscriptions = new Map<string, SharedSubscription>();

function noop(): void {}

function acquireSharedSubscription(
	registry: Map<string, SharedSubscription>,
	id: string,
	listener: DocListener,
	subscribe: SessionSubscribe | undefined,
): () => void {
	if (!subscribe) return noop;
	let subscription = registry.get(id);
	if (!subscription) {
		subscription = { listeners: new Set(), disposed: false };
		const created = subscription;
		registry.set(id, created);
		void Promise.resolve()
			.then(() =>
				subscribe(id, (session) => {
					// 快照遍历：订阅回调里可能有人退订，不应影响同一轮的其他监听者。
					for (const handler of [...created.listeners]) handler(session);
				}),
			)
			.then((unsubscribe) => {
				if (created.disposed) unsubscribe();
				else created.unsubscribe = unsubscribe;
			})
			.catch(() => {
				if (created.listeners.size === 0 && registry.get(id) === created) registry.delete(id);
			});
	}
	subscription.listeners.add(listener);
	const target = subscription;
	let released = false;
	return () => {
		if (released) return;
		released = true;
		target.listeners.delete(listener);
		if (target.listeners.size === 0) {
			target.disposed = true;
			if (registry.get(id) === target) registry.delete(id);
			target.unsubscribe?.();
		}
	};
}

function pruneReleases(releases: Map<string, () => void>, wanted: ReadonlySet<string>): void {
	for (const [id, release] of releases) {
		if (wanted.has(id)) continue;
		release();
		releases.delete(id);
	}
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

interface LiveEntry {
	readonly id: string;
	sessions: readonly SwarmSessionDocument[];
	readonly subscribers: Set<() => void>;
	/** 先占位、createEntry 末尾绑定到 entry 自身。 */
	subscribe: (listener: () => void) => () => void;
	load: () => Promise<readonly SwarmSessionDocument[]>;
	coordinatorIds: readonly string[];
	readonly keyConnections: Map<string, number>;
	timer: ReturnType<typeof setInterval> | undefined;
	epoch: number;
	pushSeq: number;
	readonly pushed: Map<string, PushMark>;
	readonly sessionReleases: Map<string, () => void>;
	readonly coordinatorReleases: Map<string, () => void>;
	disposed: boolean;
	refresh: () => Promise<void>;
}

/**
 * 同一协调者/协调者集合的组件共享一份蜂巢快照：卡片、回复卡、输入框与舞台不再
 * 各自持有 setState、各自轮询、各自合并整份文档。快照只在本组件集合卸载后释放。
 */
const liveEntries = new Map<string, LiveEntry>();

function notifyEntry(entry: LiveEntry): void {
	for (const listener of [...entry.subscribers]) listener();
}

function replaceEntrySessions(
	entry: LiveEntry,
	update: (current: readonly SwarmSessionDocument[]) => readonly SwarmSessionDocument[],
): void {
	if (entry.disposed) return;
	const next = update(entry.sessions);
	if (next === entry.sessions) return;
	entry.sessions = next;
	notifyEntry(entry);
}

function applyEntryPush(entry: LiveEntry, next: SwarmSessionDocument): void {
	entry.pushSeq += 1;
	entry.pushed.set(next.id, { epoch: entry.epoch, seq: entry.pushSeq });
	replaceEntrySessions(entry, updateSession(next));
}

function syncCoordinatorSubscriptions(entry: LiveEntry): void {
	const wanted = new Set(entry.coordinatorIds);
	pruneReleases(entry.coordinatorReleases, wanted);
	if (wanted.size === 0) return;
	const api = window.astravia?.agentSwarm;
	if (typeof api?.subscribeCoordinator !== "function") return;
	const subscribeCoordinator = api.subscribeCoordinator.bind(api);
	for (const id of wanted) {
		if (entry.coordinatorReleases.has(id)) continue;
		const release = acquireSharedSubscription(
			sharedCoordinatorSubscriptions,
			id,
			(session) => applyEntryPush(entry, session),
			subscribeCoordinator,
		);
		entry.coordinatorReleases.set(id, release);
	}
}

function mergeEntry(
	entry: LiveEntry,
	selected: readonly SwarmSessionDocument[],
	epoch: number,
	seqAtStart: number,
): void {
	const selectedIds = new Set(selected.map((session) => session.id));
	pruneReleases(entry.sessionReleases, selectedIds);
	replaceEntrySessions(entry, (current) =>
		mergeSelected(current, selected, (id) => {
			const pushed = entry.pushed.get(id);
			return pushed !== undefined && pushed.epoch === epoch && pushed.seq > seqAtStart;
		}),
	);
	const api = window.astravia?.agentSwarm;
	if (typeof api?.subscribe !== "function") return;
	const subscribe = api.subscribe.bind(api);
	for (const session of selected) {
		if (entry.sessionReleases.has(session.id)) continue;
		const release = acquireSharedSubscription(
			sharedSwarmSubscriptions,
			session.id,
			(next) => applyEntryPush(entry, next),
			subscribe,
		);
		entry.sessionReleases.set(session.id, release);
	}
}

async function refreshEntry(entry: LiveEntry): Promise<void> {
	const epoch = entry.epoch;
	const seqAtStart = entry.pushSeq;
	try {
		const loaded = await entry.load();
		if (entry.disposed || entry.epoch !== epoch) return;
		mergeEntry(entry, loaded, epoch, seqAtStart);
	} catch {
		// 预加载不可用或宿主未就绪时保持当前状态。
	}
}

function ensureEntryTimer(entry: LiveEntry): void {
	const shouldRun =
		!entry.disposed && entry.subscribers.size > 0 && [...entry.keyConnections.keys()].some((key) => key.length > 0);
	if (shouldRun) {
		if (entry.timer === undefined) {
			entry.timer = setInterval(() => void entry.refresh(), REFRESH_INTERVAL_MS);
		}
		return;
	}
	if (entry.timer !== undefined) {
		clearInterval(entry.timer);
		entry.timer = undefined;
	}
}

function disposeEntry(entry: LiveEntry): void {
	if (entry.disposed) return;
	entry.disposed = true;
	entry.epoch += 1;
	entry.pushed.clear();
	if (entry.timer !== undefined) {
		clearInterval(entry.timer);
		entry.timer = undefined;
	}
	for (const release of entry.sessionReleases.values()) release();
	entry.sessionReleases.clear();
	for (const release of entry.coordinatorReleases.values()) release();
	entry.coordinatorReleases.clear();
	entry.keyConnections.clear();
	if (liveEntries.get(entry.id) === entry) liveEntries.delete(entry.id);
}

function createEntry(id: string): LiveEntry {
	const entry: LiveEntry = {
		id,
		sessions: EMPTY_SESSIONS,
		subscribers: new Set(),
		subscribe: () => noop,
		load: async () => EMPTY_SESSIONS,
		coordinatorIds: [],
		keyConnections: new Map(),
		timer: undefined,
		epoch: 0,
		pushSeq: 0,
		pushed: new Map(),
		sessionReleases: new Map(),
		coordinatorReleases: new Map(),
		disposed: false,
		refresh: async () => undefined,
	};
	entry.refresh = () => refreshEntry(entry);
	entry.subscribe = (listener) => {
		// StrictMode 会重放订阅：已释放的条目在重新挂上监听者时恢复登记。
		if (entry.disposed) {
			entry.disposed = false;
			liveEntries.set(entry.id, entry);
		}
		entry.subscribers.add(listener);
		if (entry.coordinatorIds.length > 0) syncCoordinatorSubscriptions(entry);
		ensureEntryTimer(entry);
		return () => {
			entry.subscribers.delete(listener);
			if (entry.subscribers.size === 0) disposeEntry(entry);
			else ensureEntryTimer(entry);
		};
	};
	return entry;
}

function getOrCreateEntry(id: string): LiveEntry {
	const existing = liveEntries.get(id);
	if (existing) return existing;
	const entry = createEntry(id);
	liveEntries.set(id, entry);
	return entry;
}

function normalizeCoordinatorKey(coordinatorIds: readonly string[] | undefined): string {
	if (!coordinatorIds || coordinatorIds.length === 0) return "";
	const unique: string[] = [];
	for (const id of coordinatorIds) {
		if (id.length === 0 || unique.includes(id)) continue;
		unique.push(id);
	}
	return unique.join("\u0000");
}

function entryIdFor(coordinatorKey: string): string {
	// 没有协调者 id 的调用方（测试或空场景）共用一个条目，key 变化时只重新加载，
	// 不丢掉已经收到的最新状态；真实协调者切换由 coordinatorKey 变化立即隔离。
	return coordinatorKey || "__unkeyed__";
}

interface SelectorOptions<Value> {
	readonly select: (sessions: readonly SwarmSessionDocument[]) => Value;
	readonly equals: (left: Value, right: Value) => boolean;
}

/**
 * 共享蜂巢快照上的选择器：仅当选择结果变化时才触发渲染（例如活动面板标签
 * 只关心「有没有蜂巢 + 在忙工蜂数」，不关心留言板或任务变化）。
 */
export function useLiveSwarmSelector<Value>(
	load: () => Promise<readonly SwarmSessionDocument[]>,
	key: string,
	coordinatorIds: readonly string[] | undefined,
	{ select, equals }: SelectorOptions<Value>,
): { readonly value: Value; readonly refresh: () => Promise<void> } {
	const coordinatorKey = normalizeCoordinatorKey(coordinatorIds);
	// key 字符串相同即内容相同，避免调用方每次渲染传新数组导致反复订阅/退订。
	const normalizedCoordinatorIds = useMemo(
		() => (coordinatorKey ? coordinatorKey.split("\u0000") : []),
		[coordinatorKey],
	);
	const entry = getOrCreateEntry(entryIdFor(coordinatorKey));
	const loadRef = useRef(load);
	loadRef.current = load;
	const selectRef = useRef(select);
	selectRef.current = select;
	const equalsRef = useRef(equals);
	equalsRef.current = equals;
	const entryRef = useRef(entry);
	entryRef.current = entry;
	entry.load = loadRef.current;
	entry.coordinatorIds = normalizedCoordinatorIds;

	const cacheRef = useRef<
		| { readonly entry: LiveEntry; readonly sessions: readonly SwarmSessionDocument[]; readonly value: Value }
		| undefined
	>(undefined);
	const getSnapshot = useCallback(() => {
		const sessions = entry.sessions;
		const cached = cacheRef.current;
		if (cached && cached.entry === entry && cached.sessions === sessions) return cached.value;
		const value = selectRef.current(sessions);
		if (cached && cached.entry === entry && equalsRef.current(cached.value, value)) {
			cacheRef.current = { entry, sessions, value: cached.value };
			return cached.value;
		}
		cacheRef.current = { entry, sessions, value };
		return value;
	}, [entry]);
	const value = useSyncExternalStore(entry.subscribe, getSnapshot, getSnapshot);

	useEffect(() => {
		entry.load = loadRef.current;
		entry.coordinatorIds = normalizedCoordinatorIds;
		syncCoordinatorSubscriptions(entry);
		const count = entry.keyConnections.get(key) ?? 0;
		entry.keyConnections.set(key, count + 1);
		if (count === 0) {
			entry.epoch += 1;
			entry.pushed.clear();
			// 会话被删除或活动会话清空时立即撤下旧蜂巢，不等异步加载返回。
			if (!key) replaceEntrySessions(entry, () => EMPTY_SESSIONS);
			void entry.refresh();
		}
		ensureEntryTimer(entry);
		return () => {
			const current = entry.keyConnections.get(key) ?? 0;
			if (current <= 1) entry.keyConnections.delete(key);
			else entry.keyConnections.set(key, current - 1);
			ensureEntryTimer(entry);
		};
	}, [entry, key, normalizedCoordinatorIds]);

	const refresh = useCallback(() => entryRef.current.refresh(), []);
	return { value, refresh };
}

function selectAllSessions(sessions: readonly SwarmSessionDocument[]): readonly SwarmSessionDocument[] {
	return sessions;
}

function sameValue<Value>(left: Value, right: Value): boolean {
	return left === right;
}

/**
 * 蜂巢会话的实时数据源：按调用方给定的加载器低频刷新（兜底），并对每个选中蜂巢
 * 以及每个协调者会话建立推送订阅。同一协调者/协调者集合的多个组件共享同一份
 * 状态、同一个轮询与同一条 IPC 订阅。
 *
 * `key` 变化代表加载条件（会话 id / 工作区会话列表）变了，此时重启定时器并重新加载。
 * `coordinatorIds` 为需要按协调者会话 id 订阅的列表，可与蜂巢订阅同时存在。
 */
export function useLiveSwarmSessions(
	load: () => Promise<readonly SwarmSessionDocument[]>,
	key: string,
	coordinatorIds?: readonly string[],
): { readonly sessions: readonly SwarmSessionDocument[]; readonly refresh: () => Promise<void> } {
	const { value, refresh } = useLiveSwarmSelector(load, key, coordinatorIds, {
		select: selectAllSessions,
		equals: sameValue,
	});
	return { sessions: value, refresh };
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
