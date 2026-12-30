import type { ActivityTabKey } from "@shared/lib/project-profile";
import { openActivityTabAtom } from "@shared/store/atoms";
import { useSetAtom } from "jotai";
import { useCallback } from "react";

/** 打开活动面板并切到指定 tab；`workspaceId` 缺省时（尚无会话）不做任何事。 */
export function useOpenActivityTab(workspaceId: string | undefined): (tabId: ActivityTabKey) => void {
	const openActivityTab = useSetAtom(openActivityTabAtom);
	return useCallback(
		(tabId) => {
			if (!workspaceId) return;
			openActivityTab({ workspaceId, key: tabId });
		},
		[openActivityTab, workspaceId],
	);
}
