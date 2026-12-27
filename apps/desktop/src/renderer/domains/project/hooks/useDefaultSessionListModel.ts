import { notifyTeamSessionsChanged } from "@shared/agent-teams/team-session-events";
import type { DefaultConversationFilter } from "@shared/store/atoms";
import {
	automationSessionLinksAtom,
	conversationFilterTagId,
	conversationTagsAtom,
	pinnedSessionPathsAtom,
	renamingSessionPathAtom,
	runningSessionPathsAtom,
	scheduledSessionPathsAtom,
	sessionContextMenuAtom,
	sessionDisplayLabel,
} from "@shared/store/atoms";
import { waitingSessionPathsAtom } from "@shared/store/session-waiting-atoms";
import { sidebarSessionSortAtom } from "@shared/store/sidebar-session-view-atoms";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { type ConversationTagsSnapshot, conversationTagIds } from "../../../../shared/conversation-tags";
import {
	type AutomationGroupRowFields,
	automationGroupContaining,
	collapseAutomationSessions,
	expandAutomationGroupRows,
} from "../services/automation-session-groups";
import {
	isSidebarConversationActive,
	type SidebarConversationInfo,
	sidebarConversationIdentity,
	sidebarConversationKey,
} from "../services/sidebar-conversation-projection";
import type { SidebarConversationOrigin } from "../services/sidebar-flat-conversations";
import { buildSidebarSessionOrdering } from "../services/sidebar-session-order";
import { reuseUnchangedSessionViews } from "./stableSessionViews";

const DEFAULT_VISIBLE_DEFAULT_SESSIONS = 5;

/**
 * 未按标签筛选时，行首图标换成标签色点——这是「哪些会话打过标」的唯一线索。
 * 标签档下所有行都属于同一个标签，再画一遍色点只是噪音，故返回 undefined。
 */
function sessionTagColors(
	tags: ConversationTagsSnapshot,
	colorByTagId: ReadonlyMap<string, string>,
	sessionPath: string,
): readonly string[] | undefined {
	const colors: string[] = [];
	for (const id of conversationTagIds(tags, sessionPath)) {
		const color = colorByTagId.get(id);
		if (color) colors.push(color);
	}
	return colors.length > 0 ? colors : undefined;
}

export interface DefaultSessionListItemView extends AutomationGroupRowFields {
	key: string;
	path: string;
	label: string;
	active: boolean;
	renaming: boolean;
	running: boolean;
	/** 会话正在等用户处理；优先于 running 显示等待图标。 */
	waiting?: boolean;
	scheduled: boolean;
	pinned: boolean;
	iconClassName?: string;
	trailingAvatarUrls?: readonly string[];
	titleExtra?: string;
	/** 平铺视图里显示在行尾的所属项目名；按项目分组时为空。 */
	projectLabel?: string;
	tagColors?: readonly string[];
	session: SidebarConversationInfo;
}

interface UseDefaultSessionListModelArgs {
	activeSessionPath: string;
	activeTeamSessionId: string;
	cwd: string;
	filter: DefaultConversationFilter;
	onNewSession?: () => void;
	onRenameSession: (cwd: string, sessionPath: string, name: string) => void;
	onSelectSession: (cwd: string, session: SidebarConversationInfo) => void;
	/** 平铺视图里每行会话真正所属的项目；不在表里的行用 `cwd`。 */
	projectOrigins?: ReadonlyMap<string, SidebarConversationOrigin>;
	sessions: SidebarConversationInfo[];
}

export function useDefaultSessionListModel({
	activeSessionPath,
	activeTeamSessionId,
	cwd,
	filter,
	onNewSession,
	onRenameSession,
	onSelectSession,
	projectOrigins,
	sessions,
}: UseDefaultSessionListModelArgs) {
	const { t, i18n } = useTranslation("project");
	const setContextMenu = useSetAtom(sessionContextMenuAtom);
	const viewCacheRef = useRef(new Map<string, DefaultSessionListItemView>());
	const [renamingSessionPath, setRenamingSessionPath] = useAtom(renamingSessionPathAtom);
	const runningSessionPaths = useAtomValue(runningSessionPathsAtom);
	const pinnedSessionPaths = useAtomValue(pinnedSessionPathsAtom);
	const scheduledSessionPaths = useAtomValue(scheduledSessionPathsAtom);
	const waitingSessionPaths = useAtomValue(waitingSessionPathsAtom);
	const sessionSort = useAtomValue(sidebarSessionSortAtom);
	// 按回复时间排序时，运行中或等用户处理的会话提前；按创建时间排时不参与。
	const activePaths = useMemo(
		() => new Set([...runningSessionPaths, ...waitingSessionPaths]),
		[runningSessionPaths, waitingSessionPaths],
	);
	const scheduledBasenames = useMemo(() => {
		const basenames = new Set<string>();
		for (const path of scheduledSessionPaths) basenames.add(path.slice(path.lastIndexOf("/") + 1));
		return basenames;
	}, [scheduledSessionPaths]);
	const [showAll, setShowAll] = useState(false);
	const tags = useAtomValue(conversationTagsAtom);
	const tagFilterId = conversationFilterTagId(filter);
	// 标签档只收窄可见集合，不改变来源与排序；「对话」档仍包含已打标的会话。
	const taggedSessions = useMemo(
		() =>
			tagFilterId === null
				? sessions
				: sessions.filter((session) => conversationTagIds(tags, session.path).includes(tagFilterId)),
		[sessions, tagFilterId, tags],
	);
	const tagColorById = useMemo(() => new Map(tags.tags.map((tag) => [tag.id, tag.color])), [tags.tags]);
	// 同一自动化「每次新建会话」产生的会话折叠成一行，排序与「显示更多」都按折叠后的行数算。
	const automationLinks = useAtomValue(automationSessionLinksAtom);
	const collapsed = useMemo(
		() => collapseAutomationSessions(taggedSessions, automationLinks, pinnedSessionPaths),
		[automationLinks, pinnedSessionPaths, taggedSessions],
	);
	const [expandedTaskIds, setExpandedTaskIds] = useState<ReadonlySet<string>>(() => new Set<string>());
	const ordering = useMemo(
		() =>
			buildSidebarSessionOrdering(
				collapsed.sessions,
				pinnedSessionPaths,
				DEFAULT_VISIBLE_DEFAULT_SESSIONS,
				showAll,
				{
					sort: sessionSort,
					activePaths,
				},
			),
		[collapsed.sessions, pinnedSessionPaths, showAll, sessionSort, activePaths],
	);
	const revealedActiveSessionRef = useRef<string | null>(null);
	const [prevFilter, setPrevFilter] = useState(filter);
	if (prevFilter !== filter) {
		setPrevFilter(filter);
		setShowAll(false);
	}

	const activeConversationKey = activeTeamSessionId
		? `agent-team:${activeTeamSessionId}`
		: activeSessionPath
			? `conversation:${activeSessionPath}`
			: "";
	// 换了排序方式，正在看的会话位置随之改变，需要按新顺序再判断一次是否要展开；
	// 同一排序下的普通刷新（运行状态变化等）不再重复展开，尊重用户手动收起。
	const revealDecisionKey = activeConversationKey ? `${sessionSort}|${activeConversationKey}` : "";
	useEffect(() => {
		if (!revealDecisionKey) {
			revealedActiveSessionRef.current = null;
			return;
		}
		if (revealedActiveSessionRef.current === revealDecisionKey) return;
		// 正在看的会话藏在会话组里时展开该组，并以组的位置判断是否要「显示更多」。
		const groupTaskId = activeTeamSessionId
			? undefined
			: automationGroupContaining(collapsed.groupsByHeadPath, activeSessionPath);
		const groupHeadPath = groupTaskId
			? [...collapsed.groupsByHeadPath].find(([, group]) => group.taskId === groupTaskId)?.[0]
			: undefined;
		const activeIndex = ordering.all.findIndex((session) =>
			groupHeadPath ? session.path === groupHeadPath : sidebarConversationKey(session) === activeConversationKey,
		);
		if (activeIndex < 0) return;
		revealedActiveSessionRef.current = revealDecisionKey;
		if (groupTaskId) setExpandedTaskIds((prev) => (prev.has(groupTaskId) ? prev : new Set(prev).add(groupTaskId)));
		const collapsedOrdering = buildSidebarSessionOrdering(
			collapsed.sessions,
			pinnedSessionPaths,
			DEFAULT_VISIBLE_DEFAULT_SESSIONS,
			false,
			{ sort: sessionSort, activePaths },
		);
		if (activeIndex >= collapsedOrdering.visible.length) setShowAll(true);
	}, [
		activeConversationKey,
		revealDecisionKey,
		activeSessionPath,
		activeTeamSessionId,
		collapsed,
		ordering.all,
		pinnedSessionPaths,
		sessionSort,
		activePaths,
	]);

	const isClaw = filter === "claw";

	// t 在 changeLanguage 后可能保持同一引用；读 i18n.language 强制语言切换时重算未命名团队会话文案。
	const { allViews, visibleKeys } = useMemo(() => {
		void i18n.language;
		const toView = (session: SidebarConversationInfo): DefaultSessionListItemView => {
			const identity = sidebarConversationIdentity(session, {
				conversationLabel: session.kind === "conversation" ? sessionDisplayLabel(session) : undefined,
				untitledTeamLabel: t("sidebar.session.untitledTeam"),
			});
			const isActive = isSidebarConversationActive(session, activeSessionPath, activeTeamSessionId);
			const isRenaming = identity.mutable && renamingSessionPath === session.path;
			const isRunning = runningSessionPaths.has(session.path);
			const isSchedule =
				identity.mutable &&
				(scheduledSessionPaths.has(session.path) ||
					scheduledBasenames.has(session.path.slice(session.path.lastIndexOf("/") + 1)));
			return {
				key: identity.key,
				path: session.path,
				label: identity.label,
				active: isActive,
				pinned: pinnedSessionPaths.has(session.path),
				renaming: isRenaming,
				running: isRunning,
				waiting: waitingSessionPaths.has(session.path),
				scheduled: isSchedule,
				iconClassName: identity.iconClassName,
				trailingAvatarUrls: identity.trailingAvatarUrls,
				// 平铺列表里会话自带项目名（由合并步骤写入）；按项目分组时退回身份自带的那条。
				titleExtra: session.titleExtra ?? identity.titleExtra,
				projectLabel: session.titleExtra ?? undefined,
				tagColors: tagFilterId === null ? sessionTagColors(tags, tagColorById, session.path) : undefined,
				session,
			};
		};
		const viewsByPath = new Map<string, DefaultSessionListItemView>();
		const cachedToView = (session: SidebarConversationInfo): DefaultSessionListItemView => {
			const cached = viewsByPath.get(session.path);
			if (cached) return cached;
			const view = toView(session);
			viewsByPath.set(session.path, view);
			return view;
		};
		const rows = expandAutomationGroupRows(
			ordering.all.map(cachedToView),
			collapsed.groupsByHeadPath,
			expandedTaskIds,
			cachedToView,
		);
		const visibleRows = expandAutomationGroupRows(
			ordering.visible.map(cachedToView),
			collapsed.groupsByHeadPath,
			expandedTaskIds,
			cachedToView,
		);
		return {
			// 未变的行还回旧引用，让下游行组件的 memo 生效。
			allViews: reuseUnchangedSessionViews(viewCacheRef.current, rows),
			visibleKeys: new Set(visibleRows.map((row) => row.key)),
		};
	}, [
		activeSessionPath,
		activeTeamSessionId,
		collapsed.groupsByHeadPath,
		expandedTaskIds,
		ordering.visible,
		i18n.language,
		renamingSessionPath,
		runningSessionPaths,
		waitingSessionPaths,
		pinnedSessionPaths,
		scheduledBasenames,
		scheduledSessionPaths,
		ordering.all,
		tagColorById,
		tagFilterId,
		tags,
		t,
	]);

	const visibleViews = allViews.filter(({ key }) => visibleKeys.has(key));

	// per-row 回调必须引用稳定，否则行组件的 memo 永远命中不了。
	// 平铺列表里同一列混着多个项目的会话：选中 / 重命名必须回到行自己的 cwd。
	// 用默认区 cwd 去查会查不到 access，回退成「交互式恢复」后用错目录起运行时。
	const sessionCwd = useCallback(
		(session: SidebarConversationInfo) => projectOrigins?.get(sidebarConversationKey(session))?.cwd ?? cwd,
		[cwd, projectOrigins],
	);
	const openContextMenu = useCallback(
		(event: React.MouseEvent, session: SidebarConversationInfo) => {
			setContextMenu({
				x: event.clientX,
				y: event.clientY,
				session,
				allowMutations: !isClaw,
				canTag: !isClaw,
				// 平铺列表里的项目会话也要跟着项目走，否则菜单里能把会话单独搬到别的空间，
				// 而它其实只在原空间的项目行下显示。
				independent: !isClaw && !projectOrigins?.has(sidebarConversationKey(session)),
			});
		},
		[isClaw, projectOrigins, setContextMenu],
	);
	const rename = useCallback(
		(session: SidebarConversationInfo, name: string) => {
			if (session.kind === "conversation") {
				onRenameSession(sessionCwd(session), session.path, name);
				return;
			}
			if (session.kind === "agent-swarm") return;
			void window.astravia.agentTeams
				.renameSession({ id: session.teamSessionId, coordinationSessionPath: session.path }, name)
				.then(() => {
					notifyTeamSessionsChanged(session.teamId);
				});
		},
		[onRenameSession, sessionCwd],
	);
	const renameDone = useCallback(() => setRenamingSessionPath(null), [setRenamingSessionPath]);
	const select = useCallback(
		(session: SidebarConversationInfo) => onSelectSession(sessionCwd(session), session),
		[onSelectSession, sessionCwd],
	);
	const toggleShowAll = useCallback(() => setShowAll((value) => !value), []);
	const toggleGroup = useCallback((taskId: string) => {
		setExpandedTaskIds((prev) => {
			const next = new Set(prev);
			if (!next.delete(taskId)) next.add(taskId);
			return next;
		});
	}, []);

	const emptyLabels = tagFilterId
		? {
				emptyTitle: t("sidebar.defaultConversation.emptyTagTitle"),
				emptyDescription: t("sidebar.defaultConversation.emptyTagDescription"),
				emptyAction: t("sidebar.defaultConversation.emptyAction"),
			}
		: isClaw
			? {
					emptyTitle: t("sidebar.defaultConversation.emptyClawTitle"),
					emptyDescription: t("sidebar.defaultConversation.emptyClawDescription"),
				}
			: {
					emptyTitle: t("sidebar.defaultConversation.emptyTitle"),
					emptyDescription: t("sidebar.defaultConversation.emptyDescription"),
					emptyAction: t("sidebar.defaultConversation.emptyAction"),
				};

	return {
		contextMenuEnabled: true,
		hasMore: ordering.hasMore,
		labels: {
			collapse: t("sidebar.projects.collapseSessions"),
			more: t("actions.more"),
			expand: t("sidebar.projects.expandMore", { count: ordering.hiddenCount }),
			...emptyLabels,
		},
		sessions: allViews,
		showAll,
		totalCount: ordering.all.length,
		visibleSessions: visibleViews,
		actions: {
			// 标签档下也给「开始新对话」：新建的会话会继承当前标签，不会开完就看不见。
			emptyAction: !isClaw && onNewSession ? onNewSession : undefined,
			openContextMenu,
			rename,
			renameDone,
			select,
			toggleGroup,
			toggleShowAll,
		},
	};
}
