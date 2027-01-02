import type { SwarmSessionDocument } from "@astravia/agent-swarm";
import { useCallback, useRef } from "react";
import { swarmBusyWorkerCount } from "../../agent-swarm/swarm-view-model-mapping";
import { useLiveSwarmSelector, useLiveSwarmSessions } from "../../agent-swarm/useLiveSwarmSessions";

async function loadSwarmsByCoordinators(ids: readonly string[]): Promise<readonly SwarmSessionDocument[]> {
	if (ids.length === 0) return [];
	const found = await Promise.all(ids.map((id) => window.astravia.agentSwarm.findByCoordinator(id).catch(() => null)));
	const unique = new Map(
		found
			.filter((candidate): candidate is SwarmSessionDocument => candidate !== null)
			.map((candidate) => [candidate.id, candidate]),
	);
	return [...unique.values()].sort((left, right) => right.updatedAt - left.updatedAt);
}

/**
 * 活动面板的蜂巢数据：按工作区聚合的 runtime 会话找到对应的蜂巢（协调者为其中任一会话，最新的在前），
 * 订阅每个蜂巢的实时更新，任务完成时立即反映到概览与卡片。
 */
export function useSwarmActivity(runtimeIds: readonly string[]) {
	const runtimeKey = runtimeIds.join(",");
	const runtimeIdsRef = useRef(runtimeIds);
	runtimeIdsRef.current = runtimeIds;
	const load = useCallback(() => loadSwarmsByCoordinators(runtimeIdsRef.current), []);
	const { sessions, refresh } = useLiveSwarmSessions(load, runtimeKey, runtimeIds);
	return { sessions, session: sessions[0], refresh };
}

export interface SwarmActivitySummary {
	/** 工作区里至少有一个蜂巢（运行中或可回看的历史蜂巢）。 */
	readonly hasSwarm: boolean;
	/** 正在工作的工蜂数；活动面板标签只显示这个数字。 */
	readonly busy: number;
}

const EMPTY_SUMMARY: SwarmActivitySummary = { hasSwarm: false, busy: 0 };

function selectActivitySummary(sessions: readonly SwarmSessionDocument[]): SwarmActivitySummary {
	const latest = sessions[0];
	if (!latest) return EMPTY_SUMMARY;
	return { hasSwarm: true, busy: swarmBusyWorkerCount(latest) };
}

function sameActivitySummary(left: SwarmActivitySummary, right: SwarmActivitySummary): boolean {
	return left.hasSwarm === right.hasSwarm && left.busy === right.busy;
}

/**
 * 活动面板标签元数据专用：与面板共享同一份蜂巢快照和轮询，但只订阅
 * 「是否有蜂巢 + 忙碌工蜂数」这一个投影，留言板、任务与进度变化不再触发标签栏重渲染。
 */
export function useSwarmActivitySummary(runtimeIds: readonly string[]): SwarmActivitySummary {
	const runtimeKey = runtimeIds.join(",");
	const runtimeIdsRef = useRef(runtimeIds);
	runtimeIdsRef.current = runtimeIds;
	const load = useCallback(() => loadSwarmsByCoordinators(runtimeIdsRef.current), []);
	const { value } = useLiveSwarmSelector(load, runtimeKey, runtimeIds, {
		select: selectActivitySummary,
		equals: sameActivitySummary,
	});
	return value;
}
