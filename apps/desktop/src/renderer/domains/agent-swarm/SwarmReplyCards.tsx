import { RendererMarkdownContent } from "@shared/components/RendererMarkdownContent";
import { prepareSubagentRecord } from "@domains/conversation/services/open-subagent-record";
import { prefetchViewerPreview } from "@domains/conversation/services/viewer-preview-cache";
import { SwarmWorkerReplyCardView, type SwarmWorkerReplyCardLabels } from "@astravia-org/theme-ui/swarm";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { createSwarmReplyCardLabels } from "./swarm-labels";
import { swarmDirectExchanges } from "./swarm-timeline";
import { loadSwarmByCoordinator, useLiveSwarmSessions } from "./useLiveSwarmSessions";

function swarmLive(status: string): boolean {
	return status === "running" || status === "paused" || status === "ending";
}

/**
 * 用户直接私信工蜂的指示与它们的回复，显示在蜂后对话末尾。它们不经过蜂后，
 * 所以以工蜂自己的卡片出现在对话下方；蜂巢结束后不再显示。
 */
export function SwarmReplyCards({ runtimeId }: { readonly runtimeId?: string }): JSX.Element | null {
	const { t } = useTranslation("agent-swarm");
	const navigate = useNavigate();
	const load = useCallback(
		() => (runtimeId ? loadSwarmByCoordinator(runtimeId) : Promise.resolve([])),
		[runtimeId],
	);
	const { sessions } = useLiveSwarmSessions(load, runtimeId ?? "");
	const session = sessions.find((candidate) => swarmLive(candidate.status)) ?? null;
	const exchanges = useMemo(() => (session ? swarmDirectExchanges(session) : []), [session]);
	const replied = useMemo(() => createSwarmReplyCardLabels(t), [t]);
	const pending = useMemo<SwarmWorkerReplyCardLabels>(
		() => ({ ...replied, title: (name) => t("reply.pendingTitle", { name }) }),
		[replied, t],
	);
	const openWorker = useCallback(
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
	// 后台预热有会话记录的工蜂首屏，点「查看记录」时首帧就有内容。
	useEffect(() => {
		if (!session) return;
		let warmed = 0;
		for (const worker of session.workers) {
			if (!worker.sessionPath) continue;
			void prefetchViewerPreview(worker.sessionPath);
			warmed += 1;
			if (warmed >= 6) break;
		}
	}, [session]);
	if (!session || exchanges.length === 0) return null;
	return (
		<div className="flex flex-col gap-4 py-2" data-swarm-replies>
			{exchanges.map((exchange) => {
				const worker = session.workers.find((candidate) => candidate.handle === exchange.worker);
				if (!worker) return null;
				const dispatchIndex = session.workers.indexOf(worker);
				const sessionPath = worker.sessionPath;
				return (
					<SwarmWorkerReplyCardView
						key={exchange.key}
						worker={{ id: worker.handle, name: worker.handle, dispatchIndex }}
						instruction={exchange.instruction || undefined}
						labels={exchange.reply ? replied : pending}
						onOpenWorker={
							sessionPath ? () => openWorker(sessionPath, worker.handle) : undefined
						}
					>
						{exchange.reply ? (
							<RendererMarkdownContent text={exchange.reply} cwd={session.cwd} />
						) : (
							<span className="text-[13px] text-muted-foreground">{t("reply.pending")}</span>
						)}
					</SwarmWorkerReplyCardView>
				);
			})}
		</div>
	);
}
