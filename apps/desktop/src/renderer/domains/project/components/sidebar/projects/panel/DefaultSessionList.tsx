import type { DefaultConversationFilter } from "@shared/store/atoms";
import { DefaultSessionListView } from "@astravia-org/theme-ui/project/DefaultSessionListView";
import { DefaultSessionRowView } from "@astravia-org/theme-ui/project/DefaultSessionRowView";
import { memo, useCallback } from "react";
import { useSessionWorktree } from "@domains/conversation/components/WorktreeBadge";
import {
	type DefaultSessionListItemView,
	useDefaultSessionListModel,
} from "../../../../hooks/useDefaultSessionListModel";
import type { SidebarConversationInfo } from "../../../../services/sidebar-conversation-projection";
import type { SidebarConversationOrigin } from "../../../../services/sidebar-flat-conversations";
import {
	cancelSessionHistoryPrefetch,
	scheduleSessionHistoryPrefetch,
} from "../../../../services/session-history-prefetch";

/**
 * 每行一个 memo 组件，per-row 回调在这里用 useCallback 固定住。
 * 直接在 renderSession 里现造 onSelect/onRename/onOpenContextMenu 的话，
 * 三个箭头函数每次渲染都换引用，下游 DefaultSessionRowView 的 memo 会全部落空。
 */
const DefaultSessionRow = memo(function DefaultSessionRow({
	item,
	contextMenuEnabled,
	moreLabel,
	onOpenContextMenu,
	onRename,
	onRenameDone,
	onSelect,
	onToggleGroup,
}: {
	item: DefaultSessionListItemView;
	contextMenuEnabled: boolean;
	moreLabel: string;
	onOpenContextMenu: (event: React.MouseEvent, session: SidebarConversationInfo) => void;
	onRename: (session: SidebarConversationInfo, name: string) => void;
	onRenameDone: () => void;
	onSelect: (session: SidebarConversationInfo) => void;
	onToggleGroup: (taskId: string) => void;
}): JSX.Element {
	const { session, groupTaskId } = item;
	const { worktree } = useSessionWorktree(session.kind === "conversation" ? session.cwd : null);
	const branch = worktree?.branch ?? null;
	const titleExtra = branch ? `${item.titleExtra ? `${item.titleExtra} · ` : ""}${branch}` : item.titleExtra;
	const handleContextMenu = useCallback(
		(event: React.MouseEvent) => onOpenContextMenu(event, session),
		[onOpenContextMenu, session],
	);
	const handleRename = useCallback((name: string) => onRename(session, name), [onRename, session]);
	// 悬停即预取这份会话的历史：点下去时首屏直接命中缓存，而不是开始一次解析。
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
		<DefaultSessionRowView
			active={item.active}
			contextMenuEnabled={contextMenuEnabled && !groupTaskId}
			groupCount={item.groupCount}
			groupExpanded={item.groupExpanded}
			nested={item.nested}
			iconClassName={item.iconClassName}
			label={item.label}
			moreLabel={moreLabel}
			pinned={item.pinned}
			renaming={item.renaming}
			running={item.running}
			waiting={item.waiting}
			secondaryLabel={item.projectLabel}
			scheduled={item.scheduled}
			tagColors={item.tagColors}
			trailingAvatarUrls={item.trailingAvatarUrls}
			titleExtra={titleExtra}
			onOpenContextMenu={handleContextMenu}
			onRename={handleRename}
			onRenameDone={onRenameDone}
			onPrefetch={handlePrefetch}
			onPrefetchCancel={handlePrefetchCancel}
			onSelect={handleSelect}
		/>
	);
});

interface DefaultSessionListProps {
	activeSessionPath: string;
	activeTeamSessionId: string;
	className?: string;
	cwd: string;
	filter: DefaultConversationFilter;
	loading: boolean;
	onNewSession?: () => void;
	onRenameSession: (cwd: string, sessionPath: string, name: string) => void;
	onSelectSession: (cwd: string, session: SidebarConversationInfo) => void;
	/** 平铺视图里每行会话真正所属的项目；不在表里的行属于默认「对话」区。 */
	projectOrigins?: ReadonlyMap<string, SidebarConversationOrigin>;
	scrollParent: HTMLElement | null;
	sessions: SidebarConversationInfo[];
}

export const DefaultSessionList = memo(function DefaultSessionList(
	props: DefaultSessionListProps,
): JSX.Element {
	const model = useDefaultSessionListModel(props);

	return (
		<DefaultSessionListView
			className={props.className}
			hasMore={model.hasMore}
			labels={model.labels}
			loading={props.loading}
			onEmptyAction={model.actions.emptyAction}
			onToggleShowAll={model.actions.toggleShowAll}
			scrollParent={props.scrollParent}
			sessions={model.sessions}
			showAll={model.showAll}
			totalCount={model.totalCount}
			visibleSessions={model.visibleSessions}
			renderSession={(item) => (
				<DefaultSessionRow
					key={item.key}
					item={item}
					contextMenuEnabled={model.contextMenuEnabled}
					moreLabel={model.labels.more}
					onOpenContextMenu={model.actions.openContextMenu}
					onRename={model.actions.rename}
					onRenameDone={model.actions.renameDone}
					onSelect={model.actions.select}
					onToggleGroup={model.actions.toggleGroup}
				/>
			)}
		/>
	);
});
