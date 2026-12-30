import type { SwarmSessionDocument, SwarmWorker } from "@astravia/agent-swarm";
import { memberDisplayName } from "@astravia-org/theme-ui/swarm";
import { prepareSubagentRecord } from "@domains/conversation/services/open-subagent-record";
import { useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";

/** 工蜂记录页标题：与蜂巢里显示的名字一致。 */
export function swarmWorkerRecordTitle(worker: Pick<SwarmWorker, "handle"> | undefined, id: string): string {
	return memberDisplayName(worker?.handle ?? id);
}

/**
 * 解析工蜂会话记录路径：优先用已持久化路径同步打开，缺省时再让主进程按运行时会话查找。
 */
export async function resolveSwarmWorkerRecordPath(
	session: Pick<SwarmSessionDocument, "id">,
	worker: Pick<SwarmWorker, "id" | "sessionPath">,
): Promise<string | null> {
	if (worker.sessionPath) return worker.sessionPath;
	try {
		const resolve = window.astravia.agentSwarm?.resolveWorkerRecordPath;
		if (!resolve) return null;
		return (await resolve(session.id, worker.id)) ?? null;
	} catch {
		return null;
	}
}

/** 打开工蜂的只读子会话：与对话区里其他子代理记录共用同一套路由与预热。 */
export function useSwarmWorkerRecordOpener(): (path: string, title: string) => void {
	const navigate = useNavigate();
	return useCallback(
		(path: string, title: string) => {
			prepareSubagentRecord(path);
			void navigate({
				to: "/viewer/$path",
				params: { path: encodeURIComponent(path) },
				search: { origin: "subagent", title },
			});
		},
		[navigate],
	);
}
