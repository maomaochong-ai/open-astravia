import { lazy } from "react";
import { useTranslation } from "react-i18next";
import { swarmViewModelFromDocument } from "../../agent-swarm/swarm-view-model-mapping";
import { useSwarmActivity } from "../hooks/useSwarmActivity";
import { useActivityRuntimeIds } from "../registry/context";
import type { ActivityTabDefinition } from "../registry/types";

const SwarmActivityTabPanel = lazy(() =>
	import("../components/SwarmActivityTabPanel").then((module) => ({ default: module.SwarmActivityTabPanel })),
);

/** 工作区里只要有会话跑过蜂巢就出现，结束后仍保留以便回看。 */
export const swarmTabDefinition: ActivityTabDefinition = {
	id: "swarm",
	order: 35,
	removable: true,
	source: "builtin",
	useMeta: () => {
		const { t } = useTranslation("agent-swarm");
		const runtimeIds = useActivityRuntimeIds();
		const { session } = useSwarmActivity(runtimeIds);
		if (!session) return null;
		const model = swarmViewModelFromDocument(session);
		const busy = model.workers.filter(
			(worker) => worker.status.kind === "working" || worker.status.kind === "waiting",
		).length;
		return {
			label: (t as unknown as (key: string) => string)("tab"),
			icon: "icon-[mdi--beehive-outline]",
			badge: busy || undefined,
		};
	},
	component: SwarmActivityTabPanel,
};
