import { useSidebarState } from "@shared/app-shell/sidebar-state";
import type { TabBarItem } from "@shared/components/ui/tab-bar";
import { useNarrowScreen, useWindowWidth } from "@shared/hooks/useNarrowScreen";
import { type ActivityTabKey, useProjectProfile } from "@shared/lib/project-profile";
import { withTabVisibility } from "@shared/lib/tab-visibility";
import { enterStandaloneModeAtom } from "@shared/store/activity-standalone-actions";
import {
	ACTIVITY_PANEL_MIN_CHAT_AREA,
	ACTIVITY_PANEL_MIN_WIDTH,
	activityPanelMaxWidth,
	activityPanelOpenAtom,
	activityPanelResizingAtom,
	activityPanelTabByProjectAtom,
	activityPanelWidthAtom,
	activityTabOrderAtom,
	attachedPluginTabsAtom,
	FILE_PREVIEW_TAB_PREFIX,
	type FloatingActivityTabPlacement,
	filePreviewTabPath,
	filePreviewTabsByWorkspaceAtom,
	hiddenActivityTabsAtom,
	openOrRestoreActivityTabAtom,
	resetActivityPanelWidthAtom,
	setActivityPanelSidebarReserveAtom,
	setActivityPanelWidthTabAtom,
	syncActivityPanelPreviewAvailabilityAtom,
	syncActivityPanelWidthToWindowAtom,
} from "@shared/store/atoms";
import { useAtom, useSetAtom } from "jotai";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ActivityPanelActions, ActivityPanelModel } from "../components/activity-panel/types";
import { resolveActivityTabs } from "../registry/resolve-activity-tabs";
import type { ActivityTabDefinition, ActivityTabId, ActivityTabMeta, ResolvedActivityTab } from "../registry/types";
import { mergeDockedTabOrder } from "../services/floating-activity-tab";
import { useActivityTabResidency } from "./useActivityTabResidency";
import { useFloatingActivityTabs } from "./useFloatingActivityTabs";
import { useStandaloneActivityTabs } from "./useStandaloneActivityTabs";

const NON_HIDEABLE_TABS = new Set<string>(["file", "knowledge-history"]);
const EMPTY_FLOATING_TABS: readonly FloatingActivityTabPlacement[] = [];

function toTabBarItem(tab: ResolvedActivityTab): TabBarItem<ActivityTabKey> {
	return {
		key: tab.id as ActivityTabKey,
		label: tab.label,
		icon: tab.icon,
		badge: tab.badge,
		removable: tab.removable,
	};
}

export interface UseActivityPanelModelInput {
	definitions: readonly ActivityTabDefinition[];
	metaById: ReadonlyMap<ActivityTabId, ActivityTabMeta | null>;
	knowledgeHistory?: boolean;
	/** 已由外层解析的 cwd（与 Context 一致）。 */
	cwd: string | null;
	workspaceId: string;
	/** 会话标识；为 null 时不提供独立模式。 */
	standaloneScope?: string | null;
	/** 宿主是否展示插件标签；禁用时不能沿用记住的插件标签作为激活项。 */
	enablePluginTabs?: boolean;
}

export function useActivityPanelModel({
	cwd,
	workspaceId,
	definitions,
	metaById,
	knowledgeHistory = false,
	standaloneScope = null,
	enablePluginTabs = true,
}: UseActivityPanelModelInput): { actions: ActivityPanelActions; model: ActivityPanelModel } {
	const [dockOpen, setOpen] = useAtom(activityPanelOpenAtom);
	const narrow = useNarrowScreen();
	const [attachedPluginTabsMap, setAttachedPluginTabsMap] = useAtom(attachedPluginTabsAtom);
	const [width, setWidth] = useAtom(activityPanelWidthAtom);
	const [isResizing, setIsResizing] = useAtom(activityPanelResizingAtom);
	const syncPreviewAvailability = useSetAtom(syncActivityPanelPreviewAvailabilityAtom);
	const syncWidthToWindow = useSetAtom(syncActivityPanelWidthToWindowAtom);
	const setSidebarReserve = useSetAtom(setActivityPanelSidebarReserveAtom);
	const [overflowKeys, setOverflowKeys] = useState<ActivityTabKey[]>([]);
	const [tabByProject, setTabByProject] = useAtom(activityPanelTabByProjectAtom);
	const windowWidth = useWindowWidth();
	const sidebar = useSidebarState();
	const sidebarReserve = sidebar.width;
	const maxWidth = activityPanelMaxWidth(windowWidth, sidebarReserve);
	/**
	 * 面板何时不再占内容行、改为从底部抽屉滑出。
	 *
	 * 侧栏常驻后，一列面板必须同时容下侧栏占位、面板最小宽与聊天区最小宽；窗口放不下时
	 * 继续占列会把聊天区压成一条窄条，输入栏直接挤变形。改走抽屉后聊天区宽度不变，
	 * 侧栏也不用因此让位。用户手动收起侧栏时占位变 0，阈值随之回落。
	 */
	const panelSheetThreshold = sidebarReserve + ACTIVITY_PANEL_MIN_WIDTH + ACTIVITY_PANEL_MIN_CHAT_AREA;
	const liveWidthRef = useRef(width);
	const { profile } = useProjectProfile(cwd);
	const mainTabListRef = useRef<HTMLDivElement | null>(null);
	const panelRef = useRef<HTMLDivElement | null>(null);

	const tabVisibilityRecords = useMemo(
		() => attachedPluginTabsMap.get(workspaceId) ?? [],
		[attachedPluginTabsMap, workspaceId],
	);
	const [hiddenTabsMap, setHiddenTabsMap] = useAtom(hiddenActivityTabsAtom);
	const [tabOrderMap, setTabOrderMap] = useAtom(activityTabOrderAtom);
	const setFilePreviewTabsByWorkspace = useSetAtom(filePreviewTabsByWorkspaceAtom);
	const hiddenKeys = useMemo(() => hiddenTabsMap.get(workspaceId) ?? [], [workspaceId, hiddenTabsMap]);
	const tabOrder = useMemo(() => tabOrderMap.get(workspaceId) ?? [], [workspaceId, tabOrderMap]);

	const resolved = useMemo(
		() =>
			resolveActivityTabs({
				definitions,
				metaById,
				tabVisibilityRecords,
				hiddenKeys,
				tabOrder,
			}),
		[definitions, metaById, tabVisibilityRecords, hiddenKeys, tabOrder],
	);

	const tabItems = useMemo(() => resolved.onBar.map(toTabBarItem), [resolved.onBar]);
	const restorableTabs = useMemo(
		() =>
			resolved.restorable.map((item) => ({
				key: item.id,
				label: item.label,
				icon: item.icon,
			})),
		[resolved.restorable],
	);
	const availableTabs = useMemo(
		() =>
			resolved.available.map((item) => ({
				key: item.id,
				label: item.label,
				icon: item.icon,
				subtitle: item.pluginName,
			})),
		[resolved.available],
	);

	const standalone = useStandaloneActivityTabs({
		scope: standaloneScope,
		workspaceId,
		tabItems,
		restorableTabs,
		availableTabs,
	});
	// 独立模式没有右侧面板：宽度、侧边栏让位、停靠内容都按「面板关着」处理。
	const isOpen = dockOpen && !standalone.enabled;
	const panelAsSheet = !standalone.enabled && (narrow || windowWidth < panelSheetThreshold);

	const definitionById = useMemo(() => {
		const map = new Map<string, ActivityTabDefinition>();
		for (const def of definitions) map.set(def.id, def);
		return map;
	}, [definitions]);
	/**
	 * 本帧固定上栏的页签。可关闭性只认解析结果：注册声明里的 `removable` 对插件恒为 true，
	 * 而 `pinned` 是 useMeta 每帧算出来的，两者不同步时以解析结果为准。
	 */
	const pinnedKeys = useMemo(
		() => new Set(resolved.candidates.filter((item) => item.pinned).map((item) => item.id)),
		[resolved.candidates],
	);
	const onTabChange = useCallback(
		(next: ActivityTabKey) => {
			setTabByProject((previous) => {
				const map = new Map(previous);
				map.set(workspaceId, next);
				return map;
			});
		},
		[workspaceId, setTabByProject],
	);
	const onTabOrderChange = useCallback(
		(keys: ActivityTabKey[]) => {
			const next = new Map(tabOrderMap);
			next.set(workspaceId, keys);
			setTabOrderMap(next);
		},
		[workspaceId, setTabOrderMap, tabOrderMap],
	);
	const allTabKeys = useMemo(() => tabItems.map((item) => item.key), [tabItems]);
	const floating = useFloatingActivityTabs({
		allTabKeys,
		mainTabListRef,
		onActiveTabChange: onTabChange,
		onTabOrderChange,
		panelRef,
		panelWidth: width,
		scopeKey: workspaceId,
	});
	const visibleFloatingTabs = useMemo(
		() =>
			panelAsSheet || standalone.enabled
				? EMPTY_FLOATING_TABS
				: floating.model.floatingTabs.filter((placement) => !standalone.keys.has(placement.key)),
		[panelAsSheet, standalone.enabled, standalone.keys, floating.model.floatingTabs],
	);
	const floatingKeys = useMemo(
		() => (panelAsSheet || standalone.enabled ? new Set<ActivityTabKey>() : new Set(floating.model.floatingKeys)),
		[panelAsSheet, standalone.enabled, floating.model.floatingKeys],
	);
	const dockedTabItems = useMemo(
		() => tabItems.filter((item) => !floatingKeys.has(item.key)),
		[tabItems, floatingKeys],
	);

	const resizeStartWidthRef = useRef(width);
	const onResizeStart = useCallback(() => {
		liveWidthRef.current = width;
		resizeStartWidthRef.current = width;
		setIsResizing(true);
	}, [setIsResizing, width]);
	const onResize = useCallback(
		(liveWidth: number) => {
			liveWidthRef.current = liveWidth;
			syncPreviewAvailability(liveWidth);
		},
		[syncPreviewAvailability],
	);
	const onResizeEnd = useCallback(
		(finalWidth: number) => {
			liveWidthRef.current = finalWidth;
			// 只点了一下（含双击的前两次按下）没拖动：不算用户定了宽度，否则「拉满」会被固化成像素。
			if (finalWidth !== resizeStartWidthRef.current) setWidth(finalWidth);
			setIsResizing(false);
		},
		[setIsResizing, setWidth],
	);
	// 双击分隔条：当前这张卡回到它的默认宽度（清掉用户宽度与临时宽度）。
	const resetWidth = useSetAtom(resetActivityPanelWidthAtom);
	const onResizeReset = useCallback(() => {
		setIsResizing(false);
		resetWidth();
	}, [resetWidth, setIsResizing]);
	const onClose = useCallback(() => setOpen(false), [setOpen]);
	useEffect(() => () => setIsResizing(false), [setIsResizing]);

	// 侧栏可见性变化时把占位宽度写进宽度原子：面板上限要扣除它，侧栏本身不动。
	useEffect(() => {
		setSidebarReserve(sidebarReserve);
	}, [setSidebarReserve, sidebarReserve]);

	// 窗口尺寸变化时按宽度意图重解析：拉满态跟着窗口一起变宽，固定像素则夹紧/回弹。
	useEffect(() => {
		syncWidthToWindow(windowWidth);
	}, [syncWidthToWindow, windowWidth]);

	/**
	 * 打开面板时按**当下**的窗口宽度再解析一次。
	 *
	 * 像素宽度是在写入那一刻用 window.innerWidth 算出来的，而上面那次同步只在面板挂载
	 * 期间跑。面板关着时窗口若变过尺寸（或宽度意图是「拉满」而上次解析用的是更窄的窗口），
	 * 重新打开就会沿用过期宽度：面板比该占的位置窄，右侧露出一条空白，直到用户拖一下分隔条
	 * 才恢复。这里直接读 window.innerWidth 而不是 windowWidth——后者本身可能就是那个过期值。
	 * 宽度没变时 atom 内部会跳过写入，因此重复触发无代价。
	 */
	useEffect(() => {
		if (!isOpen) return;
		syncWidthToWindow(window.innerWidth);
	}, [isOpen, syncWidthToWindow]);

	const activeTab = useMemo<ActivityTabKey>(() => {
		if (knowledgeHistory && dockedTabItems.some((item) => item.key === "knowledge-history")) {
			return "knowledge-history";
		}
		{
			const remembered = tabByProject.get(workspaceId);
			if (remembered && dockedTabItems.some((item) => item.key === remembered)) return remembered;
			// Keep plugin tab sticky while contributions briefly disappear (reload / hot reload).
			// Falling back to "file" mounts FileTabContent and its unmount cleanup can reset width.
			// When the host explicitly disables plugin tabs (e.g. the read-only session viewer),
			// the remembered plugin key can never render, so it must not win over builtin tabs.
			if (
				enablePluginTabs &&
				remembered?.startsWith("plugin:") &&
				!tabItems.some((item) => item.key === remembered)
			) {
				return remembered;
			}
		}
		const fallback = profile?.defaultActivityTab ?? "file";
		if (dockedTabItems.some((item) => item.key === fallback)) return fallback;
		return dockedTabItems[0]?.key ?? fallback;
	}, [knowledgeHistory, workspaceId, tabByProject, profile, dockedTabItems, tabItems, enablePluginTabs]);
	// closeTabs 是 actions 的一部分；若直接闭包 activeTab，每切一次标签都会重建 actions，
	// 进而让所有常驻标签的包装层与内容一起重渲。事件触发时读 ref 取最新值即可。
	const activeTabRef = useRef(activeTab);
	activeTabRef.current = activeTab;
	const dockedTabItemsRef = useRef(dockedTabItems);
	dockedTabItemsRef.current = dockedTabItems;
	// 面板宽度跟着选中的停靠标签卡走（各卡各记各的，见 activity-atoms）。布局前上报，
	// 避免先按上一张卡的宽度画一帧再跳。
	const setWidthTab = useSetAtom(setActivityPanelWidthTabAtom);
	useLayoutEffect(() => {
		setWidthTab(activeTab);
	}, [activeTab, setWidthTab]);
	// 程序切到某 tab 时若它在 hidden 列表，自动恢复（与旧行为一致）。
	useEffect(() => {
		const remembered = tabByProject.get(workspaceId);
		if (!remembered || !hiddenKeys.includes(remembered)) return;
		if (!resolved.candidates.some((item) => item.id === remembered)) return;
		const next = new Map(hiddenTabsMap);
		next.set(
			workspaceId,
			(next.get(workspaceId) ?? []).filter((key) => key !== remembered),
		);
		setHiddenTabsMap(next);
	}, [workspaceId, tabByProject, hiddenKeys, resolved.candidates, hiddenTabsMap, setHiddenTabsMap]);

	const onTabDragStart = useCallback<ActivityPanelActions["onTabDragStart"]>(
		(event) => {
			floating.actions.onDockedTabDragStart(event);
			onTabChange(event.key);
		},
		[onTabChange, floating.actions.onDockedTabDragStart],
	);

	const residentActiveTab = standalone.enabled && standalone.active ? standalone.active : activeTab;
	const residentKeys = useMemo(
		() => new Set<ActivityTabKey>([...floatingKeys, ...standalone.keys]),
		[floatingKeys, standalone.keys],
	);
	const mountedTabs = useActivityTabResidency({
		activeTab: residentActiveTab,
		candidates: resolved.candidates,
		floatingKeys: residentKeys,
		scopeKey: workspaceId,
		warmEligibleTabs: resolved.onBar,
	});

	/**
	 * 批量关闭：单个和批量走同一条路径，避免逐次调用时基于同一份快照覆写 hidden 列表。
	 */
	const closeTabs = useCallback(
		(keys: readonly ActivityTabKey[]) => {
			const targets = keys.filter((key) => {
				if (NON_HIDEABLE_TABS.has(key)) return false;
				if (pinnedKeys.has(key)) return false;
				const def = definitionById.get(key);
				return !(def && def.removable === false);
			});
			if (targets.length === 0) return;
			const targetSet = new Set<ActivityTabKey>(targets);
			for (const key of targets) floating.actions.clearFloatingTab(key);

			// 插件 tab：写显式下栏，回到「+」可添加池（不进 hidden 列表）。
			let nextAttached = attachedPluginTabsMap;
			for (const key of targets) {
				if (!key.startsWith("plugin:")) continue;
				const attachKey = key.slice("plugin:".length);
				const updated = withTabVisibility(nextAttached, workspaceId, attachKey, false);
				if (updated) nextAttached = updated;
			}
			if (nextAttached !== attachedPluginTabsMap) setAttachedPluginTabsMap(nextAttached);

			const previewPaths = new Set(
				targets
					.filter((key) => key.startsWith(FILE_PREVIEW_TAB_PREFIX))
					.flatMap((key) => {
						const path = filePreviewTabPath(key);
						return path === null ? [] : [path];
					}),
			);
			if (previewPaths.size > 0) {
				setFilePreviewTabsByWorkspace((previous) => {
					const tabs = previous.get(workspaceId);
					if (!tabs) return previous;
					const remaining = tabs.filter((tab) => !previewPaths.has(tab.path));
					const next = new Map(previous);
					if (remaining.length > 0) next.set(workspaceId, remaining);
					else next.delete(workspaceId);
					return next;
				});
			}

			const nativeKeys = targets.filter(
				(key) => !key.startsWith("plugin:") && !key.startsWith(FILE_PREVIEW_TAB_PREFIX),
			);
			if (nativeKeys.length > 0) {
				const next = new Map(hiddenTabsMap);
				const current = next.get(workspaceId) ?? [];
				const merged = [...current];
				for (const key of nativeKeys) if (!merged.includes(key)) merged.push(key);
				next.set(workspaceId, merged);
				setHiddenTabsMap(next);
			}

			if (targetSet.has(activeTabRef.current)) {
				onTabChange(dockedTabItemsRef.current.find((item) => !targetSet.has(item.key))?.key ?? "file");
			}
		},
		[
			workspaceId,
			definitionById,
			pinnedKeys,
			attachedPluginTabsMap,
			setAttachedPluginTabsMap,
			hiddenTabsMap,
			setHiddenTabsMap,
			setFilePreviewTabsByWorkspace,
			onTabChange,
			floating.actions.clearFloatingTab,
		],
	);
	const onRemoveTab = useCallback((key: ActivityTabKey) => closeTabs([key]), [closeTabs]);
	const onCloseTabs = closeTabs;
	const openOrRestoreTab = useSetAtom(openOrRestoreActivityTabAtom);
	/**
	 * 从「+」菜单恢复/添加标签卡：与独立模式顶栏的「+」共用同一条路径，内置与插件都写显式上栏记录
	 * 并清掉隐藏记录，分栏下展开面板、独立模式下加入顶栏。
	 */
	const onRestoreTab = useCallback(
		(key: string) => {
			openOrRestoreTab({ workspaceId, key: key as ActivityTabKey });
		},
		[workspaceId, openOrRestoreTab],
	);
	const onAttachTab = useCallback(
		(key: string) => {
			if (!definitionById.has(key)) return;
			openOrRestoreTab({ workspaceId, key: key as ActivityTabKey });
		},
		[workspaceId, definitionById, openOrRestoreTab],
	);
	const onReorderTabs = useCallback(
		(keys: ActivityTabKey[]) => {
			const merged = mergeDockedTabOrder(allTabKeys, floatingKeys, keys);
			onTabOrderChange(merged);
		},
		[allTabKeys, floatingKeys, onTabOrderChange],
	);
	const overflowTabs = useMemo(
		() =>
			tabItems
				.filter((item) => overflowKeys.includes(item.key))
				.map((item) => ({ key: item.key, label: item.label, icon: item.icon })),
		[tabItems, overflowKeys],
	);
	const showTabPicker =
		!knowledgeHistory &&
		cwd !== null &&
		(restorableTabs.length > 0 || overflowTabs.length > 0 || availableTabs.length > 0);

	const onEnterStandalone = useSetAtom(enterStandaloneModeAtom);
	const actions = useMemo<ActivityPanelActions>(
		() => ({
			onAttachTab,
			onClose,
			onCloseTabs,
			onEnterStandalone,
			onFloatingResize: floating.actions.onFloatingResize,
			onFloatingResizeEnd: floating.actions.onFloatingResizeEnd,
			onFloatingTabDragEnd: floating.actions.onFloatingTabDragEnd,
			onFloatingTabDragMove: floating.actions.onFloatingTabDragMove,
			onFloatingTabDragStart: floating.actions.onFloatingTabDragStart,
			onFloatingTabFocus: floating.actions.onFloatingTabFocus,
			onOverflowChange: setOverflowKeys,
			onRemoveTab,
			onReorderTabs,
			onResizeStart,
			onResize,
			onResizeEnd,
			onResizeReset,
			onRestoreTab,
			onTabChange,
			onTabDragEnd: floating.actions.onDockedTabDragEnd,
			onTabDragMove: floating.actions.onDockedTabDragMove,
			onTabDragStart,
		}),
		[
			onAttachTab,
			onClose,
			onEnterStandalone,
			floating.actions.onDockedTabDragEnd,
			floating.actions.onDockedTabDragMove,
			floating.actions.onFloatingResize,
			floating.actions.onFloatingResizeEnd,
			floating.actions.onFloatingTabDragEnd,
			floating.actions.onFloatingTabDragMove,
			floating.actions.onFloatingTabDragStart,
			floating.actions.onFloatingTabFocus,
			onRemoveTab,
			onCloseTabs,
			onReorderTabs,
			onResizeStart,
			onResize,
			onResizeEnd,
			onResizeReset,
			onRestoreTab,
			onTabChange,
			onTabDragStart,
		],
	);
	return {
		actions,
		model: {
			activeTab,
			availableTabs,
			bottomSheet: panelAsSheet && isOpen,
			cwd,
			workspaceId,
			dockPreviewBounds: panelAsSheet ? null : floating.model.dockPreviewBounds,
			floatingTabs: visibleFloatingTabs,
			isOpen,
			isResizing,
			knowledgeHistory,
			maxWidth,
			mainTabListRef,
			minWidth: ACTIVITY_PANEL_MIN_WIDTH,
			mountedTabs,
			narrowSheet: panelAsSheet,
			overflowTabs,
			panelRef,
			restorableTabs,
			showTabPicker,
			standalone,
			tabItems: dockedTabItems,
			width,
		},
	};
}
