import type { SwarmSessionDocument } from "@astravia/agent-swarm";
import { useCallback, useRef } from "react";
import { useLiveSwarmSessions } from "../../agent-swarm/useLiveSwarmSessions";

/**
 * 活动面板的蜂巢数据：按工作区聚合的 runtime 会话找到对应的蜂巢（协调者为其中任一会话，最新的在前），
 * 订阅每个蜂巢的实时更新，任务完成时立即反映到概览与卡片。
 */
export function useSwarmActivity(runtimeIds: readonly string[]) {
	const runtimeKey = runtimeIds.join(",");
	const runtimeIdsRef = useRef(runtimeIds);
	runtimeIdsRef.current = runtimeIds;
	const load = useCallback(async () => {
		const ids = runtimeIdsRef.current;
		if (ids.length === 0) return [];
		const found = await Promise.all(
			ids.map((id) => window.astravia.agentSwarm.findByCoordinator(id).catch(() => null)),
		);
		const unique = new Map(
			found
				.filter((candidate): candidate is SwarmSessionDocument => candidate !== null)
				.map((candidate) => [candidate.id, candidate]),
		);
		return [...unique.values()].sort((left, right) => right.updatedAt - left.updatedAt);
	}, []);
	const { sessions, refresh } = useLiveSwarmSessions(load, runtimeKey, runtimeIds);
	return { sessions, session: sessions[0], refresh };
}
