import { activityPanelOpenAtom, openOrRestoreActivityTabAtom } from "@shared/store/activity-atoms";
import { useSetAtom } from "jotai";
import { useCallback } from "react";

/** Opens the activity panel (or standalone tab bar) on this project's swarm tab. */
export function useOpenSwarmPanel(cwd: string | null | undefined): () => void {
	const setPanelOpen = useSetAtom(activityPanelOpenAtom);
	const openOrRestoreTab = useSetAtom(openOrRestoreActivityTabAtom);
	return useCallback(() => {
		if (cwd) {
			// 统一入口会处理分栏展开、独立模式上栏/焦点以及隐藏记录；旧实现只改 map 与 panelOpen，
			// 在独立模式下点击蜂群卡片看起来完全没反应。
			openOrRestoreTab({ workspaceId: cwd, key: "swarm" });
			return;
		}
		setPanelOpen(true);
	}, [cwd, openOrRestoreTab, setPanelOpen]);
}
