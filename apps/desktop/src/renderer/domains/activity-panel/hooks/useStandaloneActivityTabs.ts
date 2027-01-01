import type { TabBarItem } from "@shared/components/ui/tab-bar";
import type { ActivityTabKey } from "@shared/lib/project-profile";
import {
	registerStandaloneActivityHostAtom,
	resolveStandaloneView,
	type StandaloneActivityHost,
	type StandaloneAddableTab,
	standaloneStateByScopeAtom,
	unregisterStandaloneActivityHostAtom,
	updateStandaloneActivityHostAtom,
} from "@shared/store/standalone-activity-atoms";
import { useAtomValue, useSetAtom } from "jotai";
import { useLayoutEffect, useMemo, useRef } from "react";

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
	const registerHost = useSetAtom(registerStandaloneActivityHostAtom);
	const updateHost = useSetAtom(updateStandaloneActivityHostAtom);
	const unregisterHost = useSetAtom(unregisterStandaloneActivityHostAtom);
	const state = scope ? stateOf(scope) : undefined;
	const host = useMemo<StandaloneActivityHost | null>(
		() => (scope ? { scope, workspaceId, tabs: tabItems, offBar: [...restorableTabs, ...availableTabs] } : null),
		[availableTabs, restorableTabs, scope, tabItems, workspaceId],
	);
	const hostRef = useRef(host);
	hostRef.current = host;
	const tokenRef = useRef<symbol | null>(null);

	// 挂载 / 切换 scope 才登记并成为当前 host。tab 增减只走下面的更新，不会让旧页面重新抢走 host。
	useLayoutEffect(() => {
		if (!scope) {
			tokenRef.current = null;
			return;
		}
		const latest = hostRef.current;
		if (!latest) return;
		const token = Symbol("standalone-activity-host");
		tokenRef.current = token;
		registerHost({ scope, token, host: latest });
		return () => {
			if (tokenRef.current === token) tokenRef.current = null;
			unregisterHost({ scope, token });
		};
	}, [registerHost, scope, unregisterHost]);

	// 布局前更新：顶栏标签、会话列的显隐与面板内容在同一帧切换。
	useLayoutEffect(() => {
		if (!host || !scope) return;
		const token = tokenRef.current;
		if (!token) return;
		updateHost({ scope, token, host });
	}, [host, scope, updateHost]);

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
