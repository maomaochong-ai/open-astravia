import type { AgentTeamDocument } from "@astravia/agent-team";
import { useLocalizedAgentTeamDocument } from "@shared/agent-teams/agent-team-localization";
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";

/**
 * Agent Team 名录（模块级缓存）。
 *
 * 新会话页、自动化表单等会同时消费同一份名录：各自拉一次就会重复打 IPC，
 * 而且可能拿到不同 revision 的文档、显示不一致的名字。这里合并同一时刻的请求并缓存最后一次结果，
 * 让后挂载的消费者先用缓存立即出内容。
 */
let cached: AgentTeamDocument | undefined;
let inflight: Promise<AgentTeamDocument> | undefined;
/** 每次主进程配置变更就推进一代，丢弃变更前发出的在途请求，避免旧文档覆盖新文档。 */
let generation = 0;

export interface AgentTeamDirectorySnapshot {
	readonly document: AgentTeamDocument | undefined;
	readonly loading: boolean;
	readonly error: Error | undefined;
}

const INITIAL_SNAPSHOT: AgentTeamDirectorySnapshot = {
	document: undefined,
	loading: false,
	error: undefined,
};

let snapshot: AgentTeamDirectorySnapshot = INITIAL_SNAPSHOT;
const documentListeners = new Set<() => void>();
const stateListeners = new Set<() => void>();
/** 主进程侧「配置已变」的订阅，整个模块共一份。 */
let unsubscribeChanged: (() => void) | undefined;

function toError(cause: unknown): Error {
	return cause instanceof Error ? cause : new Error(String(cause));
}

function updateSnapshot(next: AgentTeamDirectorySnapshot): void {
	if (next.document === snapshot.document && next.loading === snapshot.loading && next.error === snapshot.error) {
		return;
	}
	const documentChanged = next.document !== snapshot.document;
	snapshot = next;
	for (const listener of [...stateListeners]) listener();
	if (documentChanged) {
		for (const listener of [...documentListeners]) listener();
	}
}

/**
 * 跟随主进程的配置变更刷新缓存。
 *
 * 插件装卸与热重载会重铺插件贡献的智能体与团队，而这份缓存活到页面卸载之前都不会过期——不听
 * 这条事件，新会话页会一直摆着上一版的阵容。
 */
function watchAgentTeamDocument(): void {
	if (unsubscribeChanged) return;
	unsubscribeChanged = window.astravia.agentTeams.onChanged(() => {
		generation += 1;
		inflight = undefined;
		// 保留上一版文档直到新文档到达，避免同屏消费者短暂变空；新请求由 generation 标记为最新一代。
		updateSnapshot({ ...snapshot, loading: true, error: undefined });
		loadAgentTeamDocument().catch(() => {
			// 刷新失败就留着旧缓存：下一个消费者挂载时自然会重试。
		});
	});
}

export function cachedAgentTeamDocument(): AgentTeamDocument | undefined {
	return cached;
}

export function getAgentTeamDirectorySnapshot(): AgentTeamDirectorySnapshot {
	return snapshot;
}

function subscribeAgentTeamDirectory(listener: () => void): () => void {
	watchAgentTeamDocument();
	stateListeners.add(listener);
	return () => {
		stateListeners.delete(listener);
	};
}

export function subscribeAgentTeamDocument(listener: () => void): () => void {
	watchAgentTeamDocument();
	documentListeners.add(listener);
	return () => {
		documentListeners.delete(listener);
	};
}

/** 拉取名录：已有在途请求时复用它，成功后更新缓存并通知订阅者。失败记录到快照，下次重试。 */
export function loadAgentTeamDocument(): Promise<AgentTeamDocument> {
	if (inflight) return inflight;
	const requestGeneration = generation;
	const request = window.astravia.agentTeams
		.list()
		.then((document) => {
			if (requestGeneration === generation) {
				cached = document;
				updateSnapshot({ document, loading: false, error: undefined });
			}
			return document;
		})
		.catch((cause: unknown) => {
			if (requestGeneration === generation) {
				updateSnapshot({ ...snapshot, loading: false, error: toError(cause) });
			}
			throw cause;
		})
		.finally(() => {
			if (inflight === request) inflight = undefined;
		});
	inflight = request;
	updateSnapshot({ ...snapshot, loading: true, error: undefined });
	return request;
}

/** 仅供测试：清掉跨用例残留的缓存。 */
export function resetAgentTeamDirectoryForTest(): void {
	generation += 1;
	cached = undefined;
	inflight = undefined;
	snapshot = INITIAL_SNAPSHOT;
	documentListeners.clear();
	stateListeners.clear();
	unsubscribeChanged?.();
	unsubscribeChanged = undefined;
}

export interface AgentTeamDirectoryModel extends AgentTeamDirectorySnapshot {
	readonly retry: () => void;
}

/**
 * 订阅名录缓存与加载状态。`enabled: false` 时不触发请求也不订阅主进程事件，
 * 供不展示智能体选择器的表单（如审批）使用。
 */
export function useAgentTeamDirectory(options: { readonly enabled?: boolean } = {}): AgentTeamDirectoryModel {
	const enabled = options.enabled ?? true;
	const subscribe = useCallback(
		(listener: () => void) => (enabled ? subscribeAgentTeamDirectory(listener) : () => {}),
		[enabled],
	);
	const state = useSyncExternalStore(subscribe, getAgentTeamDirectorySnapshot, getAgentTeamDirectorySnapshot);
	useEffect(() => {
		if (!enabled) return;
		loadAgentTeamDocument().catch(() => {
			// 错误已写进快照，由展示层决定是否提示。
		});
	}, [enabled]);
	const retry = useCallback(() => {
		if (enabled) {
			loadAgentTeamDocument().catch(() => {
				// 错误已写进快照，由展示层决定是否提示。
			});
		}
	}, [enabled]);
	const document = useLocalizedAgentTeamDocument(state.document);
	return useMemo(
		() => ({
			document,
			loading: enabled && state.loading,
			error: state.error,
			retry,
		}),
		[document, enabled, retry, state.error, state.loading],
	);
}

/**
 * 订阅名录缓存的智能体/团队文档。
 *
 * 加载失败静默：同屏的选择器已经有重试入口，不要为同一次失败在多处提示。
 */
export function useAgentTeamDirectoryDocument(): AgentTeamDocument | undefined {
	return useAgentTeamDirectory().document;
}
