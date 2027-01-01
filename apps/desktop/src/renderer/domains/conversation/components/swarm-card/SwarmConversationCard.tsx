import { type SwarmMemberId, SwarmTurnCardView } from "@astravia-org/theme-ui/swarm";
import { useWindowActive } from "@shared/hooks/useWindowActive";
import { activeSessionAtom } from "@shared/store/atoms";
import { useAtomValue } from "jotai";
import { useSetAtom } from "jotai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSwarmViewModel } from "../../../agent-swarm/swarm-hooks";
import { useSwarmLabels } from "../../../agent-swarm/swarm-labels";
import { swarmFocusRequestAtom } from "../../../agent-swarm/swarm-panel-state";
import {
	resolveSwarmWorkerRecordPath,
	swarmWorkerRecordTitle,
	useSwarmWorkerRecordOpener,
} from "../../../agent-swarm/swarm-worker-record";

import { loadSwarmByCoordinator, useLiveSwarmSessions } from "../../../agent-swarm/useLiveSwarmSessions";
import { useOpenSwarmPanel } from "../../../agent-swarm/useOpenSwarmPanel";

/**
 * 对话页的蜂巢回合卡：当前会话是某个蜂巢的协调者时，在消息末尾显示目标、任务进展、
 * 工蜂与整体进度（与主题的回合卡一致）。整张卡点开进入蜂巢面板，点工蜂直接打开它的
 * 子会话记录（没有记录时回退到面板定位）；暂停、继续与结束在蜂巢面板里操作；没有蜂巢时不占位置。
 */
export function SwarmConversationCard({ runtimeId }: { readonly runtimeId: string | undefined }): JSX.Element | null {
	const labels = useSwarmLabels();
	const load = useCallback(
		() => (runtimeId ? loadSwarmByCoordinator(runtimeId) : Promise.resolve([])),
		[runtimeId],
	);
	const coordinatorIds = useMemo(() => (runtimeId ? [runtimeId] : []), [runtimeId]);
	const { sessions } = useLiveSwarmSessions(load, runtimeId ?? "", coordinatorIds);
	const session = sessions[0] ?? null;
	// 活动面板的 workspace id 取当前会话 cwd（对话项目会归一到会话子目录），
	// 不能用蜂巢文档里记录的协调者 cwd，否则标签会写到另一个 workspace 上。
	const activeSessionCwd = useAtomValue(activeSessionAtom)?.cwd;
	const openPanel = useOpenSwarmPanel(activeSessionCwd ?? session?.cwd);
	const openRecord = useSwarmWorkerRecordOpener();
	const setFocusRequest = useSetAtom(swarmFocusRequestAtom);
	const windowActive = useWindowActive();
	const cardRef = useRef<HTMLDivElement>(null);
	const [inViewport, setInViewport] = useState(true);
	useEffect(() => {
		const node = cardRef.current;
		if (!node || typeof IntersectionObserver !== "function") return;
		const observer = new IntersectionObserver((entries) =>
			setInViewport(entries.some((entry) => entry.isIntersecting)),
		);
		observer.observe(node);
		return () => observer.disconnect();
	}, [session?.id]);

	const openWorker = useCallback(
		(memberId: SwarmMemberId) => {
			if (!session) return;
			const worker = session.workers.find((candidate) => candidate.id === memberId || candidate.handle === memberId);
			if (!worker) return;
			const focusPanel = (): void => {
				setFocusRequest({
					coordinatorSessionId: session.coordinator.sessionId,
					swarmId: session.id,
					memberId,
				});
				openPanel();
			};
			const title = swarmWorkerRecordTitle(worker, memberId);
			if (worker.sessionPath) {
				openRecord(worker.sessionPath, title);
				return;
			}
			void resolveSwarmWorkerRecordPath(session, worker).then((path) => {
				if (path) openRecord(path, title);
				else focusPanel();
			});
		},
		[session, openRecord, setFocusRequest, openPanel],
	);

	const model = useSwarmViewModel(session);

	if (!session || !model) return null;

	return (
		<div ref={cardRef} data-swarm-card>
			<SwarmTurnCardView
				model={model}
				labels={labels}
				onOpen={openPanel}
				onSelectWorker={openWorker}
				motionPaused={!windowActive || !inViewport || model.ended || model.paused}
			/>
		</div>
	);
}
