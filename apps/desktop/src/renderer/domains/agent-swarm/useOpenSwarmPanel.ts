import { activityPanelOpenAtom, activityPanelTabByProjectAtom } from "@shared/store/activity-atoms";
import { useSetAtom } from "jotai";
import { useCallback } from "react";

/** Opens the activity panel on the swarm tab of this project. */
export function useOpenSwarmPanel(cwd: string | null | undefined): () => void {
	const setPanelOpen = useSetAtom(activityPanelOpenAtom);
	const setTabByProject = useSetAtom(activityPanelTabByProjectAtom);
	return useCallback(() => {
		if (cwd) {
			setTabByProject((previous) => new Map(previous).set(cwd, "swarm"));
		}
		setPanelOpen(true);
	}, [cwd, setPanelOpen, setTabByProject]);
}
