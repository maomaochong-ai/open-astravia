import { type SwarmMemberId, SwarmTurnCardView } from "@astravia-org/theme-ui/swarm";
import { useWindowActive } from "@shared/hooks/useWindowActive";
import { useSetAtom } from "jotai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSwarmLabels } from "../../../agent-swarm/swarm-labels";
import { swarmFocusRequestAtom } from "../../../agent-swarm/swarm-panel-state";
import { loadSwarmByCoordinator, useLiveSwarmSessions } from "../../../agent-swarm/useLiveSwarmSessions";
import { useOpenSwarmPanel } from "../../../agent-swarm/useOpenSwarmPanel";
import { swarmViewModelFromDocument } from "../../../agent-swarm/swarm-view-model-mapping";

/**
 * 对话页的蜂巢回合卡：当前会话是某个蜂巢的协调者时，在消息末尾显示目标、任务进展、
 * 工蜂与整体进度（与主题的回合卡一致），整张卡点开进入蜂巢面板，点工蜂打开面板并定位到它；
 * 暂停、继续与结束在蜂巢面板里操作；没有蜂巢时不占位置。
 */
export function SwarmConversationCard({ runtimeId }: { readonly runtimeId: string | undefined }): JSX.Element | null {
	const labels = useSwarmLabels();
	const load = useCallback(
		() => (runtimeId ? loadSwarmByCoordinator(runtimeId) : Promise.resolve([])),
		[runtimeId],
	);
	const { sessions } = useLiveSwarmSessions(load, runtimeId ?? "");
	const session = sessions[0] ?? null;
	const openPanel = useOpenSwarmPanel(session?.cwd);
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
			setFocusRequest({
				coordinatorSessionId: session.coordinator.sessionId,
				swarmId: session.id,
				memberId,
			});
			openPanel();
		},
		[session, setFocusRequest, openPanel],
	);

	const model = useMemo(() => (session ? swarmViewModelFromDocument(session) : null), [session]);

	if (!session || !model) return null;

	return (
		<div ref={cardRef} data-swarm-card>
			<SwarmTurnCardView
				model={model}
				labels={labels}
				onOpen={openPanel}
				onSelectWorker={openWorker}
				motionPaused={!windowActive || !inViewport}
			/>
		</div>
	);
}
