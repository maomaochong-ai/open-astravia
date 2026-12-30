import type { Project } from "@shared/store/atoms";
import { ProjectGroupView } from "@astravia-org/theme-ui/project/ProjectGroupView";
import { SessionRowView } from "@astravia-org/theme-ui/project/SessionRowView";
import { memo, useCallback } from "react";
import {
	type ProjectGroupSessionView,
	useProjectGroupModel,
} from "../../../hooks/useProjectGroupModel";
import type { SidebarConversationInfo } from "../../../services/sidebar-conversation-projection";
import { cancelSessionHistoryPrefetch, scheduleSessionHistoryPrefetch } from "../../../services/session-history-prefetch";

/** 每行一个 memo 组件，per-row 回调在这里固定引用（理由同 DefaultSessionRow）。 */
const ProjectSessionRow = memo(function ProjectSessionRow({
	item,
	onOpenContextMenu,
	onRename,
	onRenameDone,
	onSelect,
	onToggleGroup,
}: {
	item: ProjectGroupSessionView;
	onOpenContextMenu: (event: React.MouseEvent, session: SidebarConversationInfo) => void;
	onRename: (session: SidebarConversationInfo, name: string) => void;
	onRenameDone: () => void;
	onSelect: (session: SidebarConversationInfo) => void;
	onToggleGroup: (taskId: string) => void;
}): JSX.Element {
	const { session, groupTaskId } = item;
	const handleContextMenu = useCallback(
		(event: React.MouseEvent) => onOpenContextMenu(event, session),
		[onOpenContextMenu, session],
	);
	const handleRename = useCallback((name: string) => onRename(session, name), [onRename, session]);
	// 悬停预取历史：与 DefaultSessionList 同一套纪律（停留才发、同路径只发一次）。
	const handlePrefetch = useCallback(() => {
		scheduleSessionHistoryPrefetch(session.path);
	}, [session.path]);
	const handlePrefetchCancel = useCallback(() => {
		cancelSessionHistoryPrefetch(session.path);
	}, [session.path]);
	// 自动化会话组组头：点击展开/收起历次运行，不直接打开某一次。
	const handleSelect = useCallback(
		() => (groupTaskId ? onToggleGroup(groupTaskId) : onSelect(session)),
		[groupTaskId, onSelect, onToggleGroup, session],
	);

	return (
		<SessionRowView
			active={item.active}
			groupCount={item.groupCount}
			groupExpanded={item.groupExpanded}
			nested={item.nested}
			iconClassName={item.iconClassName}
			label={item.label}
			pinned={item.pinned}
			renaming={item.renaming}
			running={item.running}
			waiting={item.waiting}
			scheduled={item.scheduled}
			trailingAvatarUrls={item.trailingAvatarUrls}
			titleExtra={item.titleExtra}
			tagColors={item.tagColors}
			onOpenContextMenu={handleContextMenu}
			onRename={handleRename}
			onRenameDone={onRenameDone}
			onPrefetch={handlePrefetch}
			onPrefetchCancel={handlePrefetchCancel}
			onSelect={handleSelect}
		/>
	);
});

interface ProjectGroupProps {
	project: Project;
	scrollParent: HTMLElement | null;
	sessions: SidebarConversationInfo[];
	sessionsLoading: boolean;
	isExpanded: boolean;
	isActive?: boolean;
	activeSessionPath: string;
	activeTeamSessionId: string;
	onExpand: (cwd: string) => void;
	onCollapse: (cwd: string) => void;
	onNavigateProject: (cwd: string) => void;
	onNewSession: (cwd: string) => void;
	onSelectSession: (cwd: string, session: SidebarConversationInfo) => void;
	onRenameSession: (cwd: string, sessionPath: string, name: string) => void;
}

export const ProjectGroup = memo(function ProjectGroup(props: ProjectGroupProps): JSX.Element {
	const model = useProjectGroupModel(props);

	return (
		<ProjectGroupView
			projectRow={{
				badge: model.projectBadge,
				displayName: model.displayName,
				expanded: model.expanded,
				hasRunning: model.hasRunning,
				// 组标题的角标：只要这一组里有会话在等用户，就用琥珀问号盖住运行灯。
				hasWaiting: model.sessionViews.some((session) => session.waiting),
				loading: props.sessionsLoading,
				isActive: model.isActive,
				newSessionTitle: model.newSessionTitle,
				onCollapse: model.actions.collapse,
				onExpand: model.actions.expand,
				onNavigateProject: model.actions.navigateProject,
				onNewSession: model.actions.newSession,
				onOpenContextMenu: model.actions.openProjectContextMenu,
				projectCwd: model.project.cwd,
				projectType: model.projectType,
				remote: model.remote,
			}}
			emptySessions={
				<p className="px-2.5 py-1.5 pl-[36px] text-[12px] text-muted-foreground">
					{model.noSessionsLabel}
				</p>
			}
			sessions={{
				expanded: model.expanded,
				hasMore: model.hasMoreSessions,
				loading: props.sessionsLoading,
				labels: model.showMoreLabels,
				onToggleShowAll: model.actions.toggleShowAll,
				scrollParent: props.scrollParent,
				sessions: model.sessionViews,
				showAll: model.showAllSessions,
				renderSession: (session) => (
					<ProjectSessionRow
						key={session.key}
						item={session}
						onOpenContextMenu={model.actions.openSessionContextMenu}
						onRename={model.actions.renameSession}
						onRenameDone={model.actions.renameDone}
						onSelect={model.actions.selectSession}
						onToggleGroup={model.actions.toggleGroup}
					/>
				),
			}}
		/>
	);
});
