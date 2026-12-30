import type { RuntimeHost } from "@astravia/runtime-core";

export interface BusySessionPathSources {
	/** 蜂后有工蜂在干活的蜂巢对应的蜂后会话 id。 */
	readonly swarmWorkingCoordinatorSessionIds?: readonly string[];
	/** 其它已解析好的忙碌会话路径（例如专家团的协调会话）。 */
	readonly extraSessionPaths?: readonly string[];
}

export type BusySessionPathRuntime = Pick<RuntimeHost, "getRunningSessionPaths" | "getSessionPath">;

/** 汇总所有不应被清空、回收或冻结的会话路径：自身回合 + 专家团 + 工作中的蜂群。 */
export function collectBusySessionPaths(
	runtime: BusySessionPathRuntime,
	sources: BusySessionPathSources = {},
): string[] {
	const paths = new Set<string>([...runtime.getRunningSessionPaths(), ...(sources.extraSessionPaths ?? [])]);
	for (const sessionId of sources.swarmWorkingCoordinatorSessionIds ?? []) {
		const path = runtime.getSessionPath(sessionId);
		if (path) paths.add(path);
	}
	return [...paths];
}
