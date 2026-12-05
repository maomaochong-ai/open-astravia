import { Outlet } from "@tanstack/react-router";
import { cn } from "@shared/lib/utils";
import { PerfSendProfiler } from "@shared/lib/perf-send";
import { activityPanelFocusAtom } from "@shared/store/activity-atoms";
import { ThemeSurface } from "@astravia-org/theme-ui/appearance/ThemeSurface";
import { RouteContentLoadingView } from "@astravia-org/theme-ui/app/RouteContentLoadingView";
import { AppFrame } from "@astravia-org/theme-ui/layout/AppFrame";
import { MainContentFrame } from "@astravia-org/theme-ui/layout/MainContentFrame";
import { SidebarDock } from "@astravia-org/theme-ui/layout/SidebarDock";
import { SidebarOverlay } from "@astravia-org/theme-ui/layout/SidebarOverlay";
import { useThemeComponent, useThemeSurface } from "@astravia-org/theme-sdk";
import { useAtomValue } from "jotai";
import { memo, useCallback } from "react";
import { CommandMenu } from "../domains/command-menu/components/CommandMenu";
import { SpaceEditorDialog } from "../domains/project/components/SpaceEditorDialog";
import { useActiveWorkspaceViewHeader } from "../domains/plugins/components/WorkspaceViewHeaderSlot";
import { Sidebar } from "../domains/project/components/sidebar/Sidebar";
import { PageHeader } from "../shared/app-shell/page-header";
import { SessionOpenProvider } from "../shared/app-shell/session-open-context";
import { TooltipProvider } from "../shared/components/ui/tooltip";
import { pageHeaderImmersiveAtom } from "../shared/store/atoms";
import { useActiveThemePageRoute } from "../shared/theme/pages";
import { SidebarTour } from "../shared/tour";
import { AppBackground } from "./app-background/AppBackground";
import { RootGlobalOverlays } from "./RootGlobalOverlays";
import { useTitlebarAnchor } from "./useTitlebarAnchor";
import { TITLEBAR_CENTER_FALLBACK } from "@/shared/ui-zoom";
import type { RootLayoutModel } from "./types";

/**
 * 路由内容独立成 memo：侧边栏折叠状态就在本文件的 model 里，不隔离的话每次展开/收起都会
 * 把整棵内容树重渲染一遍——插件的整页工作区视图动辄几十个节点一棵（风格墙一屏 25 张卡），
 * 一次 toggle 实测多出 ~28ms 的同步渲染，正好吃掉滑动的第一帧。
 *
 * 内容树不需要这个状态：形态走 AppFrame 上的 data-sidebar-* 属性（CSS 自适应），需要响应
 * 的插件走 ctx.ui 的订阅，两条都不经过这里的 render。
 */
const RouteContent = memo(function RouteContent({
	routePending,
	onOpenSession,
}: {
	routePending: boolean;
	onOpenSession: RootLayoutModel["onOpenSession"];
}): JSX.Element {
	return (
		<PerfSendProfiler id="RouteOutlet">
			<SessionOpenProvider onOpenSession={onOpenSession}>
				{routePending ? <RouteContentLoadingView /> : <Outlet />}
			</SessionOpenProvider>
		</PerfSendProfiler>
	);
});

interface RootLayoutViewProps {
	model: RootLayoutModel;
}

export function RootLayoutView({ model }: RootLayoutViewProps): JSX.Element {
	const ThemedAppBackground = useThemeComponent("app.background", AppBackground);
	const appFrameSurface = useThemeSurface("app.frame");
	const themePageRoute = useActiveThemePageRoute();
	const pageLayout = themePageRoute?.page ? themePageRoute.layout : "content";
	// 插件工作区视图可声明沉浸式页头：页头浮在内容之上（拖拽区/触发器照常在最上层），
	// 内容占满全高，视图自己的门面从窗口第一像素开始，不再被 44px 页头推出一条空带。
	const workspaceViewHeader = useActiveWorkspaceViewHeader();
	// 会话页声明沉浸式页头：页头浮在消息流之上，内容占满全高（见 ChatView 的 pageHeaderImmersiveAtom）。
	const pageImmersive = useAtomValue(pageHeaderImmersiveAtom);
	// 活动面板铺满时，宿主外壳（侧边栏 + 全局顶栏）整体让位：面板的按钮和
	// 根布局的让位都读同一个 atom，避免出现「面板铺满但侧栏还在」的半吊子形态。
	const activityFocus = useAtomValue(activityPanelFocusAtom);
	const {
		actions,
		narrow,
		onOpenSession,
		overlayOpen,
		routePending,
		sidebarCollapsed,
		sidebarWidth,
	} = model;
	const showSidebar = pageLayout !== "app" && !activityFocus;
	// 铺满态：页头与侧边栏都消失，红绿灯没有锚点可量，用默认中线；layoutKey 纳入 activityFocus
	// 让铺满/退出铺满都会重新测一次（此前漏了它，红绿灯会停在「还有页头」时测的旧位置上）。
	const titlebarFallbackCenter = activityFocus ? TITLEBAR_CENTER_FALLBACK : undefined;
	// macOS 红绿灯按页头图标的实测中线摆放；页头形态（布局、窄窗、侧栏、铺满、沉浸式）变了就重新量。
	useTitlebarAnchor(
		`${pageLayout}:${narrow}:${sidebarCollapsed}:${activityFocus}:${workspaceViewHeader?.immersive === true || pageImmersive}`,
		titlebarFallbackCenter,
	);

	const ensureSidebarVisible = useCallback(() => {
		if (narrow) actions.openOverlay();
	}, [actions.openOverlay, narrow]);

	const pageHeader =
		pageLayout === "content" && !activityFocus ? (
			<PerfSendProfiler id="PageHeader">
				<PageHeader
				// 顶栏左簇（展开侧边栏 / 新会话 / 标题）用统一的 4px 间距：
				// 图标按钮自带内边距，默认 8px 会让两枚图标看起来散开。
				classNames={{ left: "gap-1" }}
				sidebarCollapsed={sidebarCollapsed}
				narrow={narrow}
				onExpandSidebar={actions.toggleSidebar}
				onOverlayOpen={actions.openOverlay}
				onOverlayClose={actions.scheduleOverlayClose}
				/>
			</PerfSendProfiler>
		) : null;

	return (
		<TooltipProvider>
			<PerfSendProfiler id="Root(total)">
			<AppFrame
				className={cn("app-frame", appFrameSurface?.rootClassName)}
				// 侧边栏形态挂到整帧根节点上，让任意深度的子树（含插件视图）只靠 CSS 就能自适应，
				// 不必订阅状态再重渲染。始终写死 true/false，选择器才好写。
				// 与 ctx.ui.getSidebarState() / useSidebarState() 同源，见 shared/app-shell/sidebar-state.ts。
				data-sidebar-collapsed={sidebarCollapsed ? "true" : "false"}
				data-sidebar-narrow={narrow ? "true" : "false"}
				data-sidebar-visible={!narrow && !sidebarCollapsed ? "true" : "false"}
				// 铺满态：面板占满内容行，同时取消 AppFrame 的 8px 外边，四边真正贴到窗口。
				data-activity-focus={activityFocus ? "true" : "false"}
				contentClassName={activityFocus ? "p-0" : undefined}
				decoration={<ThemedAppBackground />}
				overlay={<ThemeSurface className="z-20" slot="app.frameOverlay" />}
			>
				{showSidebar && (
					<>
						<SidebarDock
							className="sidebar-dock"
							visible={!narrow && !sidebarCollapsed}
							width={sidebarWidth}
						>
							<PerfSendProfiler id="Sidebar">
								<Sidebar onOpenSession={onOpenSession} onCollapse={actions.toggleSidebar} />
							</PerfSendProfiler>
						</SidebarDock>
						<SidebarOverlay
							visible={narrow && overlayOpen}
							onMouseEnter={actions.openOverlay}
							onMouseLeave={actions.scheduleOverlayClose}
						>
							<Sidebar onOpenSession={onOpenSession} onCollapse={actions.closeOverlay} floating />
						</SidebarOverlay>
						<SidebarTour onEnsureSidebarVisible={ensureSidebarVisible} />
					</>
				)}
				{pageLayout === "app" ? (
					<div className="app-main-frame relative flex min-h-0 min-w-[320px] flex-1 overflow-visible">
						<RouteContent routePending={routePending} onOpenSession={onOpenSession} />
					</div>
				) : (
					<MainContentFrame
						className="app-main-frame"
						header={pageHeader}
						/*
						 * 铺满态没有页头可浮（`header` 已是 null）。此时仍挂 overlay 会留下
						 * `.main-content-header` 的 8px 上内边距——面板顶部就多出一条空带，
						 * 在无边框窗口（Windows / Linux）上尤其明显。
						 */
						headerOverlay={!activityFocus && (workspaceViewHeader?.immersive === true || pageImmersive)}
					>
						<RouteContent routePending={routePending} onOpenSession={onOpenSession} />
				{/* 工作空间新建/编辑：入口散在切换器、设置页与「移动到工作空间」，
				    由根布局统一渲染一份，避免每个入口各挂一个弹窗。 */}
				<SpaceEditorDialog />
					</MainContentFrame>
				)}
				{/* 复用 Sidebar 那条 onOpenSession：会话打开的落点逻辑只应有一处宿主实现。 */}
				<CommandMenu onOpenSession={onOpenSession} />
				<PerfSendProfiler id="RootGlobalOverlays">
					<RootGlobalOverlays />
				</PerfSendProfiler>
			</AppFrame>
			</PerfSendProfiler>
		</TooltipProvider>
	);
}
