import { TabBar } from "@shared/components/ui/tab-bar";
import type { ActivityTabKey } from "@shared/lib/project-profile";
import type { FloatingActivityTabPlacement } from "@shared/store/atoms";
import { FloatingActivityTabView } from "@astravia-org/theme-ui/activity/FloatingActivityTabView";
import { type ComponentType, type JSX, memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { ActivityTabActivationContextProvider, ActivityTabLayoutContextProvider } from "../../registry/activation-context";
import type { ResolvedActivityTab } from "../../registry/types";
import type { ActivityPanelFrameProps } from "./ActivityPanelFrame";
import type { ActivityPanelActions } from "./types";

export interface ActivityTabSurfaceProps {
	actions: ActivityPanelActions;
	dockedOutlet: HTMLDivElement | null;
	Frame: ComponentType<ActivityPanelFrameProps>;
	floating: FloatingActivityTabPlacement | null;
	isActiveDocked: boolean;
	/** 独立模式下这张标签 portal 到独立舞台；没有时不渲染在停靠面板。 */
	standalone?: {
		readonly outlet: HTMLDivElement | null;
		readonly isActive: boolean;
	};
	removeLabel: string;
	tab: ResolvedActivityTab;
}

/**
 * 懒加载标签的占位：保留最低成本的结构，不在首帧只留下面前一层空背景（深色主题下就是一片黑）。
 * 故意不做动画，避免首个 chunk 还没到就多一层动画开销。
 */
function ActivityTabLoadingFallback(): JSX.Element {
	return (
		<div aria-hidden data-activity-tab-loading="" className="flex min-h-0 flex-1 flex-col gap-2 p-3">
			<div className="h-4 w-1/3 max-w-40 rounded bg-foreground/[0.06]" />
			<div className="h-3 w-2/3 max-w-80 rounded bg-foreground/[0.04]" />
			<div className="mt-1 h-3 w-1/2 max-w-64 rounded bg-foreground/[0.04]" />
			<div className="h-3 w-3/5 max-w-72 rounded bg-foreground/[0.04]" />
		</div>
	);
}

function floatingEqual(
	left: FloatingActivityTabPlacement | null,
	right: FloatingActivityTabPlacement | null,
): boolean {
	if (left === right) return true;
	if (!left || !right) return false;
	return (
		left.key === right.key &&
		left.x === right.x &&
		left.y === right.y &&
		left.width === right.width &&
		left.height === right.height &&
		left.zIndex === right.zIndex
	);
}

function standaloneEqual(
	left: ActivityTabSurfaceProps["standalone"],
	right: ActivityTabSurfaceProps["standalone"],
): boolean {
	if (left === right) return true;
	if (!left || !right) return false;
	return left.outlet === right.outlet && left.isActive === right.isActive;
}

/**
 * 父级每次切换标签都会新建 `standalone` 对象与模型引用；按实际字段比较，
 * 让未受影响的标签跳过重渲（否则每个常驻标签的整棵内容树都会跟着切换重渲）。
 * 停靠/独立模式的包装层不使用 actions，因此那两种模式下 actions 变化不影响结果。
 */
function sameSurfaceProps(previous: ActivityTabSurfaceProps, next: ActivityTabSurfaceProps): boolean {
	if (
		previous.tab !== next.tab ||
		previous.Frame !== next.Frame ||
		previous.dockedOutlet !== next.dockedOutlet ||
		previous.removeLabel !== next.removeLabel ||
		previous.isActiveDocked !== next.isActiveDocked ||
		!floatingEqual(previous.floating, next.floating) ||
		!standaloneEqual(previous.standalone, next.standalone)
	) {
		return false;
	}
	if (previous.floating === null && next.floating === null) return true;
	const before = previous.actions;
	const after = next.actions;
	return (
		before.onFloatingResize === after.onFloatingResize &&
		before.onFloatingResizeEnd === after.onFloatingResizeEnd &&
		before.onFloatingTabDragEnd === after.onFloatingTabDragEnd &&
		before.onFloatingTabDragMove === after.onFloatingTabDragMove &&
		before.onFloatingTabDragStart === after.onFloatingTabDragStart &&
		before.onFloatingTabFocus === after.onFloatingTabFocus &&
		before.onRemoveTab === after.onRemoveTab
	);
}

export const ActivityTabSurface = memo(function ActivityTabSurface({
	actions,
	dockedOutlet,
	Frame,
	floating,
	isActiveDocked,
	standalone,
	removeLabel,
	tab,
}: ActivityTabSurfaceProps): JSX.Element {
	const [contentHost] = useState(() => {
		const host = document.createElement("div");
		host.className = "flex min-h-0 flex-1 flex-col";
		host.dataset.activityTabContent = tab.id;
		return host;
	});
	const attachContentHost = useCallback(
		(node: HTMLDivElement | null): void => {
			if (node && contentHost.parentElement !== node) node.appendChild(contentHost);
		},
		[contentHost],
	);

	useLayoutEffect(() => () => contentHost.remove(), [contentHost]);
	const floatingKey = floating?.key;
	useEffect(() => {
		if (!floatingKey) return;
		const focus = (): void => actions.onFloatingTabFocus(floatingKey);
		contentHost.addEventListener("pointerdown", focus);
		return () => contentHost.removeEventListener("pointerdown", focus);
	}, [actions.onFloatingTabFocus, contentHost, floatingKey]);

	const Content = tab.definition.component;
	// 激活状态/浮动位置变化会重渲本包装层；内容组件只随定义变化重渲一次。
	// 订阅了激活上下文的子组件仍会随 provider 值更新，未订阅的整棵子树直接跳过。
	const MemoizedContent = useMemo(() => memo(Content), [Content]);
	const content = useMemo(
		() => (
			<Suspense fallback={<ActivityTabLoadingFallback />}>
				<MemoizedContent />
			</Suspense>
		),
		[MemoizedContent],
	);
	const layout = floating ? "floating" : standalone ? "standalone" : "docked";
	const active = floating !== null || (standalone ? standalone.isActive : isActiveDocked);
	const contentPortal = createPortal(
		<ActivityTabLayoutContextProvider value={layout}>
			<ActivityTabActivationContextProvider value={active}>{content}</ActivityTabActivationContextProvider>
		</ActivityTabLayoutContextProvider>,
		contentHost,
		`activity-tab-content:${tab.id}`,
	);
	if (floating) {
		const tabItem = {
			key: tab.id as ActivityTabKey,
			label: tab.label,
			icon: tab.icon,
			badge: tab.badge,
			removable: tab.removable,
		};
		const floatingTabBar = (
			<TabBar
				className="min-w-0 flex-1"
				items={[tabItem]}
				value={tabItem.key}
				onChange={() => actions.onFloatingTabFocus(tabItem.key)}
				onRemove={tab.removable ? actions.onRemoveTab : undefined}
				removeLabel={removeLabel}
				onTabDragStart={actions.onFloatingTabDragStart}
				onTabDragMove={actions.onFloatingTabDragMove}
				onTabDragEnd={actions.onFloatingTabDragEnd}
			/>
		);
		return (
			<>
				{contentPortal}
				<FloatingActivityTabView
					Frame={Frame}
					rect={floating}
					zIndex={40 + floating.zIndex}
					tabBar={floatingTabBar}
					onFocus={() => actions.onFloatingTabFocus(tabItem.key)}
					onResize={(delta) => actions.onFloatingResize(tabItem.key, delta)}
					onResizeEnd={() => actions.onFloatingResizeEnd(tabItem.key)}
				>
					<div ref={attachContentHost} className="flex min-h-0 flex-1 flex-col" />
				</FloatingActivityTabView>
			</>
		);
	}

	const outlet = standalone ? standalone.outlet : dockedOutlet;
	const visible = standalone ? standalone.isActive : isActiveDocked;
	return (
		<>
			{contentPortal}
			{outlet
				? createPortal(
						<div
							ref={attachContentHost}
							// 非激活标签不再用 display:none：保留布局与测量结果，切回时只改可见性，
							// 不触发文件树/编辑器/预览整棵重内容的重新布局（切换闪黑与卡顿的来源）。
							// 绝对覆盖同一个 outlet，配合 invisible + inert 保证不抢绘制、焦点与指针事件。
							className={
								visible
									? "absolute inset-0 flex min-h-0 flex-col"
									: "invisible pointer-events-none absolute inset-0 flex min-h-0 flex-col"
							}
							inert={!visible}
							aria-hidden={visible ? undefined : true}
							data-activity-tab-inactive={visible ? undefined : ""}
						/>,
						outlet,
						`activity-tab-docked:${tab.id}`,
					)
				: null}
		</>
	);
}, sameSurfaceProps);
