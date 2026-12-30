import type { TabBarItem } from "@shared/components/ui/tab-bar";
import type { ActivityTabKey } from "@shared/lib/project-profile";
import {
	resolveStandaloneView,
	type StandaloneAddableTab,
	standaloneActivityHostAtom,
	standaloneStateByScopeAtom,
} from "@shared/store/standalone-activity-atoms";
import { useAtomValue, useSetAtom } from "jotai";
import { useLayoutEffect, useMemo } from "react";

export interface StandaloneActivityTabs {
	/** 这个页面有没有独立模式（会话页和新会话页有）。 */
	readonly available: boolean;
	readonly enabled: boolean;
	readonly keys: ReadonlySet<ActivityTabKey>;
	readonly active: ActivityTabKey | null;
}

/** 面板一侧的独立模式：上报可用、可添加的标签卡，读回本会话的布局。 */
export function useStandaloneActivityTabs({
	scope,
	workspaceId,
	tabItems,
	restorableTabs,
	availableTabs,
}: {
	scope: string | null;
	workspaceId: string;
	tabItems: readonly TabBarItem<ActivityTabKey>[];
	restorableTabs: readonly StandaloneAddableTab[];
	availableTabs: readonly StandaloneAddableTab[];
}): StandaloneActivityTabs {
	const stateOf = useAtomValue(standaloneStateByScopeAtom);
	const setHost = useSetAtom(standaloneActivityHostAtom);
	const state = scope ? stateOf(scope) : undefined;

	// 布局前上报：顶栏标签、会话列的显隐与面板内容在同一帧切换。
	useLayoutEffect(() => {
		if (!scope) return;
		const host = { scope, workspaceId, tabs: tabItems, offBar: [...restorableTabs, ...availableTabs] };
		setHost(host);
		return () => setHost((current) => (current === host ? null : current));
	}, [availableTabs, restorableTabs, scope, setHost, tabItems, workspaceId]);

	return useMemo(() => {
		const view = resolveStandaloneView(state, tabItems);
		return {
			available: scope !== null,
			enabled: view.enabled,
			keys: new Set(view.tabs.map((tab) => tab.key)),
			active: view.active,
		};
	}, [scope, state, tabItems]);
}
