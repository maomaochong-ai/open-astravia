import { lazy } from "react";
import { useTranslation } from "react-i18next";
import { useSwarmActivitySummary } from "../hooks/useSwarmActivity";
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
		const summary = useSwarmActivitySummary(runtimeIds);
		if (!summary.hasSwarm) return null;
		return {
			label: (t as unknown as (key: string) => string)("tab"),
			icon: "icon-[mdi--beehive-outline]",
			badge: summary.busy || undefined,
		};
	},
	component: SwarmActivityTabPanel,
};
