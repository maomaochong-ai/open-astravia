import { useCallback, useEffect, useRef, useState } from "react";
import { useOpenActivityTab } from "../../hooks/useOpenActivityTab";

/** 输入栏抽屉和活动面板的组合状态。 */
export function useInputBarPanelModel(
	activeSession: { cwd: string; runtimeId: string } | null,
	activityWorkspaceId?: string,
	/** 需要立刻呈现给用户的抽屉页签（如待处理的沙箱提权）；出现时自动展开，消失时只收起它自己。 */
	attentionTabId?: string | null,
) {
	const [drawerActiveTab, setDrawerActiveTab] = useState<string | null>(null);
	const openActivityTab = useOpenActivityTab(activityWorkspaceId ?? activeSession?.cwd);
	const attentionTabRef = useRef<string | null>(null);

	useEffect(() => {
		if (!activeSession) setDrawerActiveTab(null);
	}, [activeSession]);

	useEffect(() => {
		const previous = attentionTabRef.current;
		attentionTabRef.current = attentionTabId ?? null;
		if (attentionTabId) {
			setDrawerActiveTab(attentionTabId);
		} else if (previous) {
			setDrawerActiveTab((current) => (current === previous ? null : current));
		}
	}, [attentionTabId]);

	const openTodoPanel = useCallback(() => {
		if (!(activityWorkspaceId ?? activeSession?.cwd)) return;
		setDrawerActiveTab(null);
		openActivityTab("todo");
	}, [activityWorkspaceId, activeSession?.cwd, openActivityTab]);

	return { drawerActiveTab, openTodoPanel, setDrawerActiveTab };
}
