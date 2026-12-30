import type { ActivityTabKey } from "@shared/lib/project-profile";
import { atom } from "jotai";
import { activityPanelOpenAtom, activityPanelTabByProjectAtom } from "./activity-atoms";
import {
	addStandaloneTab,
	standaloneActivityActiveAtom,
	standaloneActivityHostAtom,
	updateStandaloneActivityAtom,
} from "./standalone-activity-atoms";

/** 分栏 → 独立模式：右侧面板收掉，当前这张成为会话旁边的标签；上次开过的标签一并恢复。 */
export const enterStandaloneModeAtom = atom(null, (_get, set, key: ActivityTabKey) => {
	set(updateStandaloneActivityAtom, (state) => ({ ...addStandaloneTab(state, key, true), enabled: true }));
});

/** 独立模式 → 分栏：右侧面板回来，停在刚才看的那张。 */
export const exitStandaloneModeAtom = atom(null, (get, set) => {
	const host = get(standaloneActivityHostAtom);
	const active = get(standaloneActivityActiveAtom);
	if (!host) return;
	if (active) set(activityPanelTabByProjectAtom, (previous) => new Map(previous).set(host.workspaceId, active));
	set(updateStandaloneActivityAtom, (state) => ({ ...state, enabled: false }));
	set(activityPanelOpenAtom, true);
});
