import { TabBar } from "@shared/components/ui/tab-bar";
import { isMac } from "@shared/lib/platform";
import { ACTIVITY_PANEL_MIN_CHAT_AREA } from "@shared/store/atoms";
import type { ActivityTabKey } from "@shared/lib/project-profile";
import { ActivityPanel as ActivityPanelPrimitive } from "@astravia-org/theme-ui/activity/ActivityPanel";
import { ActivityStandaloneButton } from "@astravia-org/theme-ui/activity";
import { type ComponentType, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useDockedContentReady } from "../../hooks/useDockedContentReady";
import { useDockedOutlet } from "../../hooks/useDockedOutlet";
import { useActivityTabMaximize } from "../../hooks/useActivityTabMaximize";
import { resolveActivityPanelTopInset } from "./top-inset";
import { FullScreenToggleButton } from "../FullScreenToggleButton";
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
	const desktopRef = useRef<HTMLElement>(null);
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
	// 全屏按钮和标签菜单同属右侧的工具位，只要面板可见就一直可用；
	// 不跟随「没有溢出标签」等条件隐藏，否则用户进入全屏后找不到退出口。
	const fullScreen = useActivityTabMaximize(desktopRef);
	const { isMaximized, exit: exitFullScreen } = fullScreen;
	// 铺满只在内容行内部：面板是这一行最右的兄弟节点，宽度涨到行宽时从右往左
	// 收上去（宽度过渡 0.2s），消息列被压到 0。宿主窗口不动——整窗全屏是窗口
	// 自己的最大化控件的事，两者不该绑定。由 isMaximized 单一状态驱动。
	// 铺满时页头与侧边栏都已让位，面板顶栏从窗口第一像素开始，会盖住 macOS 红绿灯。
	// 这里让出红绿灯那一截空白，并把它做成拖拽区：铺满后没有顶栏可拖了。
	const macTrafficLightGutter = isMaximized && isMac;
	/*
	 * 铺满态面板贴窗口顶：macOS 必须让出红绿灯高度（系统绘制、不占布局），否则页签与
	 * 面板上分割线正好压在圆点下方；Windows / Linux 必须给 0，多给就是一条空带。
	 */
	const topInset = resolveActivityPanelTopInset({ isMac, isMaximized });
	const fullScreenToggle = renderDockedPanel ? (
		<FullScreenToggleButton isFullScreen={isMaximized} onToggle={fullScreen.toggle} />
	) : null;
	// 面板铺满时宽度直接取内容行的实测值；首帧还没量到时先沿旧宽度，
	// 避免出现一帧 width=0 的闪烁。
	const panelWidth = isMaximized && fullScreen.width > 0 ? fullScreen.width : model.width;
	// 面板关闭后不把「铺满」带到下一次打开，否则再开时会铺满且没有可拖的边界。
	useEffect(() => {
		if (!model.isOpen) exitFullScreen();
	}, [exitFullScreen, model.isOpen]);
	const [dockedOutlet, registerDockedOutlet] = useDockedOutlet();

	const panelBody = renderDockedPanel ? (
		<>
			{tabBar || tabPicker || fullScreenToggle || standaloneButton ? (
				<ActivityPanelPrimitive.Header
					className={[
						macTrafficLightGutter ? "pl-[78px]" : "",
						// 铺满时去掉 Header 默认的 pt-3，再由下面的 topInset 精确给值：
						// macOS 让红绿灯、Windows / Linux 贴 0。
						isMaximized ? "pt-0" : "",
					]
						.filter(Boolean)
						.join(" ") || undefined}
					style={topInset > 0 ? { paddingTop: topInset } : undefined}
				>
					{macTrafficLightGutter ? (
						// 拖拽区高度跟顶栏走，不铺满整块面板：`inset-y-0` 会把内容顶部也盖住。
						<div aria-hidden className="drag-region absolute top-0 left-0 w-[78px]" style={{ height: topInset || undefined }} />
					) : null}
					{tabBar}
					{standaloneButton}
					{fullScreenToggle}
					{tabPicker}
				</ActivityPanelPrimitive.Header>
			) : null}
			{/* 有标签栏时左上角用 6px 小圆角：这个角露在第一个标签左侧，与标签同档。 */}
			<Frame compactTopLeft={Boolean(tabBar)}>
				<ActivityPanelPrimitive.Body ref={model.panelRef}>
					<div ref={registerDockedOutlet} className="flex min-h-0 flex-1 flex-col" data-resize-pin="start" />
				</ActivityPanelPrimitive.Body>
			</Frame>
		</>
	) : null;

	return (
		<>
			<ActivityPanelPrimitive.Root
				isOpen={model.isOpen}
				isResizing={model.isResizing}
				width={panelWidth}
				minWidth={isMaximized ? panelWidth : model.minWidth}
				maxWidth={isMaximized ? panelWidth : model.maxWidth}
				onOpenChange={(open) => {
					if (!open) actions.onClose();
				}}
				onResizeStart={actions.onResizeStart}
				onResize={actions.onResize}
				onResizeEnd={actions.onResizeEnd}
				onResizeReset={actions.onResizeReset}
			>
				<ActivityPanelPrimitive.Desktop
					ref={desktopRef}
					present={!model.narrowSheet}
					data-activity-panel-dock={model.isOpen ? "open" : "closed"}
					style={
						isMaximized
							? undefined
							: {
									// JS 宽度只是意图，布局上再兜一层：即使窗口刚被分屏、宽度同步晚了一帧，
									// 面板也不能把对话区压到最小阅读宽度以下。
									maxWidth: `max(${model.minWidth}px, calc(100% - ${ACTIVITY_PANEL_MIN_CHAT_AREA}px))`,
								}
					}
				>
					<ActivityPanelPrimitive.Surface ref={surfaceRef}>{panelBody}</ActivityPanelPrimitive.Surface>
					{isMaximized ? null : <ActivityPanelPrimitive.ResizeHandle />}
				</ActivityPanelPrimitive.Desktop>
				<ActivityPanelPrimitive.Sheet present={model.bottomSheet}>
					{panelBody}
				</ActivityPanelPrimitive.Sheet>
			</ActivityPanelPrimitive.Root>
			{model.standalone.enabled && (
				// 盖住会话列，由外层内容行定位；会话在前台时藏起但不卸载。
				<div
					data-activity-standalone-stage=""
				// 顶栏浮在内容上方时独立舞台从顶栏下缘开始（44px 顶栏 + 8px 间隙），否则内容会被页头压住。
				className={
					model.standalone.active !== null
						? "absolute inset-0 z-10 flex min-w-0 flex-col [[data-header-overlay=true]_&]:top-13"
						: "hidden"
				}
			>
				{/* 与顶栏标签连成一整块：不画边线与圆角，底色取页面底色。 */}
				<Frame className="rounded-none border-0 bg-background [--activity-surface:var(--background)]">
					<div ref={registerStandaloneOutlet} className="flex min-h-0 flex-1 flex-col" />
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
