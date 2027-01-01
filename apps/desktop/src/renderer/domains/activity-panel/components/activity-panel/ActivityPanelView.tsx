import { TabBar } from "@shared/components/ui/tab-bar";
import { ACTIVITY_PANEL_MIN_CHAT_AREA } from "@shared/store/atoms";
import type { ActivityTabKey } from "@shared/lib/project-profile";
import { ActivityPanel as ActivityPanelPrimitive } from "@astravia-org/theme-ui/activity/ActivityPanel";
import { ActivityStandaloneButton } from "@astravia-org/theme-ui/activity";
import { type ComponentType, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useDockedContentReady } from "../../hooks/useDockedContentReady";
import { useDockedOutlet } from "../../hooks/useDockedOutlet";
import { PluginTabPicker } from "../PluginTabPicker";
import { ActivityTabContextMenu } from "./ActivityTabContextMenu";
import { ActivityTabSurface } from "./ActivityTabSurface";
import type { ActivityPanelFrameProps } from "./ActivityPanelFrame";
import type { ActivityPanelActions, ActivityPanelModel } from "./types";

interface ActivityPanelViewProps {
	actions: ActivityPanelActions;
	Frame: ComponentType<ActivityPanelFrameProps>;
	model: ActivityPanelModel;
}

export function ActivityPanelView({
	actions,
	Frame,
	model,
}: ActivityPanelViewProps): JSX.Element {
	const { t } = useTranslation("project");
	const removeLabel = t("tabPicker.hideTab");
	const [tabMenu, setTabMenu] = useState<{ key: ActivityTabKey; x: number; y: number } | null>(null);
	// A closed docked panel must not keep its measurement-heavy visual tree alive.
	// Floating tabs are independent windows and remain mounted below.
	const renderDockedPanel = model.isOpen;
	// 面板滑出是主线程上的 width 过渡，tab 内容的首次挂载（插件面板还要先取回并求值
	// 懒加载 chunk）若与之同帧，长任务一来动画就卡在半路。壳与标签栏照常随开随挂，
	// 内容等过渡结束再挂；浮出的标签不受影响。
	const surfaceRef = useRef<HTMLDivElement>(null);
	const dockedContentReady = useDockedContentReady(
		// 独立模式切回分栏时内容已经在场，直接搬回来；等滑出过渡会先卸载，丢掉里面的状态。
		model.isOpen || model.standalone.enabled,
		model.narrowSheet,
		surfaceRef,
	);
	const mountDockedContent = renderDockedPanel && dockedContentReady;
	const tabBar =
		renderDockedPanel &&
		(model.tabItems.length > 0 || model.floatingTabs.length > 0 || model.showTabPicker) ? (
				<TabBar
					className="min-w-0 flex-1"
					items={model.tabItems}
					activateOnFileDragHover
					listRef={model.mainTabListRef}
					value={model.activeTab}
					onChange={actions.onTabChange}
					onTabDragStart={model.narrowSheet ? undefined : actions.onTabDragStart}
					onTabDragMove={model.narrowSheet ? undefined : actions.onTabDragMove}
					onTabDragEnd={model.narrowSheet ? undefined : actions.onTabDragEnd}
					suppressLayoutAnimation={model.isResizing}
					onRemove={model.knowledgeHistory ? undefined : actions.onRemoveTab}
					removeLabel={removeLabel}
					onReorder={model.knowledgeHistory ? undefined : actions.onReorderTabs}
					onOverflowChange={model.knowledgeHistory ? undefined : actions.onOverflowChange}
					onTabContextMenu={
						model.knowledgeHistory
							? undefined
							: (key, point) => setTabMenu({ key, x: point.x, y: point.y })
					}
				/>
			) : null;

	const tabPicker = renderDockedPanel && model.showTabPicker ? (
				<PluginTabPicker
					hiddenTabs={model.restorableTabs}
					onRestore={actions.onRestoreTab}
					overflowTabs={model.overflowTabs}
					onSelectOverflow={(key) => actions.onTabChange(key as ActivityTabKey)}
					availableTabs={model.availableTabs}
					onAttachTab={actions.onAttachTab}
				/>
		) : null;
	const [standaloneOutlet, registerStandaloneOutlet] = useDockedOutlet();
	const canEnterStandalone =
		model.standalone.available &&
		!model.standalone.enabled &&
		model.tabItems.some((item) => item.key === model.activeTab);
	const standaloneButton = canEnterStandalone ? (
		<ActivityStandaloneButton
			label={t("standalone.enter")}
			onClick={() => actions.onEnterStandalone(model.activeTab)}
		/>
	) : null;
	const [dockedOutlet, registerDockedOutlet] = useDockedOutlet();

	const panelBody = renderDockedPanel ? (
		<>
			{tabBar || tabPicker || standaloneButton ? (
				<ActivityPanelPrimitive.Header>
					{tabBar}
					{standaloneButton}
					{tabPicker}
				</ActivityPanelPrimitive.Header>
			) : null}
			{/* 有标签栏时左上角用 6px 小圆角：这个角露在第一个标签左侧，与标签同档。 */}
			<Frame compactTopLeft={Boolean(tabBar)}>
				<ActivityPanelPrimitive.Body ref={model.panelRef}>
					<div
						ref={registerDockedOutlet}
						className="relative flex min-h-0 flex-1 flex-col"
						data-resize-pin="start"
					/>
				</ActivityPanelPrimitive.Body>
			</Frame>
		</>
	) : null;

	return (
		<>
			<ActivityPanelPrimitive.Root
				isOpen={model.isOpen}
				isResizing={model.isResizing}
				width={model.width}
				minWidth={model.minWidth}
				maxWidth={model.maxWidth}
				onOpenChange={(open) => {
					if (!open) actions.onClose();
				}}
				onResizeStart={actions.onResizeStart}
				onResize={actions.onResize}
				onResizeEnd={actions.onResizeEnd}
				onResizeReset={actions.onResizeReset}
			>
				<ActivityPanelPrimitive.Desktop
					present={!model.narrowSheet}
					data-activity-panel-dock={model.isOpen ? "open" : "closed"}
					style={{
						// JS 宽度只是意图，布局上再兜一层：即使窗口刚被分屏、宽度同步晚了一帧，
						// 面板也不能把对话区压到最小阅读宽度以下。
						maxWidth: `max(${model.minWidth}px, calc(100% - ${ACTIVITY_PANEL_MIN_CHAT_AREA}px))`,
					}}
				>
					<ActivityPanelPrimitive.Surface ref={surfaceRef}>{panelBody}</ActivityPanelPrimitive.Surface>
					<ActivityPanelPrimitive.ResizeHandle />
				</ActivityPanelPrimitive.Desktop>
				<ActivityPanelPrimitive.Sheet present={model.bottomSheet}>
					{panelBody}
				</ActivityPanelPrimitive.Sheet>
			</ActivityPanelPrimitive.Root>
			{model.standalone.enabled && (
				// 盖住会话列，由外层内容行定位；会话在前台时藏起但不卸载。
				// 隐藏时不用 display:none：保持内部布局与测量结果，切回标签只改可见性，避免整棵重内容重新布局。
				<div
					data-activity-standalone-stage=""
					// 顶栏浮在内容上方时独立舞台从顶栏下缘开始（44px 顶栏 + 8px 间隙），否则内容会被页头压住。
					className={
						model.standalone.active !== null
							? "absolute inset-0 z-10 flex min-w-0 flex-col [[data-header-overlay=true]_&]:top-13"
							: "pointer-events-none invisible absolute inset-0 z-10 flex min-w-0 flex-col [[data-header-overlay=true]_&]:top-13"
					}
					inert={model.standalone.active === null}
					aria-hidden={model.standalone.active === null ? true : undefined}
					data-activity-tab-inactive={model.standalone.active === null ? "" : undefined}
				>
					{/* 与顶栏标签连成一整块：不画边线与圆角，底色取页面底色。 */}
					<Frame className="rounded-none border-0 bg-background [--activity-surface:var(--background)]">
						<div ref={registerStandaloneOutlet} className="relative flex min-h-0 flex-1 flex-col" />
					</Frame>
				</div>
			)}
			{model.dockPreviewBounds && (
				<div
					aria-hidden
					className="pointer-events-none fixed z-30 rounded-t-lg border border-primary/50 bg-primary/10"
					style={{
						left: model.dockPreviewBounds.left,
						top: model.dockPreviewBounds.top,
						width: model.dockPreviewBounds.width,
						height: model.dockPreviewBounds.height,
					}}
				/>
			)}
			{model.mountedTabs.map((tab) => {
				const floating = model.floatingTabs.find((placement) => placement.key === tab.id) ?? null;
				const isStandalone = model.standalone.keys.has(tab.id as ActivityTabKey);
				if (!mountDockedContent && floating === null && !isStandalone) return null;
				return (
					<ActivityTabSurface
						key={`${model.workspaceId}:${tab.id}`}
						actions={actions}
						dockedOutlet={dockedOutlet}
						Frame={Frame}
						floating={floating}
						isActiveDocked={floating === null && tab.id === model.activeTab}
						standalone={
							isStandalone
								? { outlet: standaloneOutlet, isActive: model.standalone.active === tab.id }
								: undefined
						}
						removeLabel={removeLabel}
						tab={tab}
					/>
				);
			})}
			{tabMenu && (
				<ActivityTabContextMenu
					items={model.tabItems}
					labels={{
						closeTab: t("tabPicker.closeTab"),
						closeLeft: t("tabPicker.closeLeft"),
						closeRight: t("tabPicker.closeRight"),
						closeOthers: t("tabPicker.closeOthers"),
						closeAll: t("tabPicker.closeAll"),
					}}
					tabKey={tabMenu.key}
					x={tabMenu.x}
					y={tabMenu.y}
					onClose={() => setTabMenu(null)}
					onCloseTabs={actions.onCloseTabs}
				/>
			)}
		</>
	);
}
