import { useBatchTasks } from "@domains/batch-tasks/hooks/useBatchTasks";
import { notifyTeamSessionsChanged } from "@shared/agent-teams/team-session-events";
import { decodeNewSessionCwd, newSessionTarget } from "@shared/app-shell/new-session-route";
import { i18n } from "@shared/i18n";
import { listBusySessionPaths } from "@shared/lib/session-busy-paths";
import { pathBasename } from "@shared/lib/utils";
import type { SessionInfo } from "@shared/store/atoms";
import {
	activeSessionAtom,
	archivedSessionPathsAtom,
	batchProjectsAtom,
	confirmDialogAtom,
	conversationFilterSource,
	defaultConversationCwdAtom,
	defaultConversationFilterAtom,
	defaultImConversationCwdAtom,
	expandedBatchProjectsAtom,
	pendingSessionOpenAtom,
} from "@shared/store/atoms";
import { forgetRemovedSessionReferences } from "@shared/store/session-reference-cleanup";
import { sidebarSessionGroupingAtom } from "@shared/store/sidebar-session-view-atoms";
import { MAIN_SPACE, spacesAtom } from "@shared/store/spaces";
import { revealNewSessionTab, revealSessionTab } from "@shared/store/standalone-activity-atoms";
import { showToast } from "@shared/store/toast-atoms";
import { assignmentKey, groupOf, workspaceStateAtom } from "@shared/workspace/workspace-atoms";
import { useMatches, useNavigate, useSearch } from "@tanstack/react-router";
import { useAtom, useAtomValue, useSetAtom, useStore } from "jotai";
import { selectAtom } from "jotai/utils";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { resolveProjectGoneCleanup } from "../../../../hooks/project-gone-cleanup";
import { resolveSessionOpenTarget } from "../../../../hooks/session-open-target";
import { useProjects } from "../../../../hooks/useProjects";
import { rememberSpaceLocation } from "../../../../hooks/useSpaceNavigation";
import { useTeamSidebarConversations } from "../../../../hooks/useTeamSidebarConversations";
import {
	projectSidebarConversations,
	type SidebarConversationInfo,
	sessionsInSelectedSpace,
} from "../../../../services/sidebar-conversation-projection";
import { flattenSidebarConversations } from "../../../../services/sidebar-flat-conversations";
import { resolveSidebarSelectionState } from "./sidebar-selection-state";
import type { BatchProjectEntry, ProjectsPanelModel, ProjectsPanelProps } from "./types";
import { useSidebarSelectionIntent } from "./useSidebarSelectionIntent";

const EMPTY_SESSIONS: SessionInfo[] = [];
const EMPTY_BATCH_PROJECTS: BatchProjectEntry[] = [];

/**
 * 侧栏只关心当前会话的 path / cwd。订阅 activeSession 整个对象会让 session 上任何字段
 * 变动（token 计数、运行状态）都把整块项目面板重渲染一遍。
 */
const activeSessionPathAtom = selectAtom(activeSessionAtom, (session) => session?.sessionPath ?? "");
const activeSessionCwdAtom = selectAtom(activeSessionAtom, (session) => session?.cwd ?? "");
const pendingSessionPathAtom = selectAtom(pendingSessionOpenAtom, (session) => session?.sessionPath ?? "");

export function useProjectsPanelModel({
	filter,
	onOpenSession,
}: Pick<ProjectsPanelProps, "filter" | "onOpenSession">): ProjectsPanelModel {
	const { t } = useTranslation("project");
	const {
		projects,
		projectsInitialized,
		sessionsMap,
		sessionLoadingCwds,
		expandedProjects,
		expandProject,
		collapseProject,
		deleteSession,
		renameSession,
		archiveProject,
		removeProject,
		loadSessions,
		removeArchivedSessions,
		removePinnedSessions,
	} = useProjects();
	const archivedSessionPaths = useAtomValue(archivedSessionPathsAtom);
	const teamSidebar = useTeamSidebarConversations();
	const agentConversations = useMemo(() => [...teamSidebar.conversations], [teamSidebar.conversations]);
	const activeSessionPathValue = useAtomValue(activeSessionPathAtom);
	const pendingSessionPath = useAtomValue(pendingSessionPathAtom);
	const activeSessionCwd = useAtomValue(activeSessionCwdAtom);
	const store = useStore();
	const imCwd = useAtomValue(defaultImConversationCwdAtom);
	const setActiveSession = useSetAtom(activeSessionAtom);
	const setConfirm = useSetAtom(confirmDialogAtom);
	const navigate = useNavigate();
	const matches = useMatches();
	const currentPath = matches[matches.length - 1]?.pathname ?? "/";
	const routeParams = matches[matches.length - 1]?.params as
		| { path?: string; cwd?: string; sessionId?: string }
		| undefined;
	const routeSearch = useSearch({ strict: false }) as { cwd?: string; origin?: string };
	// 子代理/工蜂的只读查看是覆盖在当前对话上的视图，不改变侧栏选中的会话。
	const viewerSessionPath =
		routeParams?.path && routeSearch.origin !== "subagent" ? decodeURIComponent(routeParams.path) : "";
	const newSessionSearchCwd = routeSearch;
	/**
	 * `/project/$cwd` 的参数值本身是编码过的（见导航处的 encodeURIComponent）；
	 * 新会话页则把 cwd 放在 search 上，没有 `$cwd` 路径参数。两者都要落到同一个「当前路由
	 * 属于哪个项目」上，否则项目被移除时守卫认不出还停在该项目的新会话页。
	 */
	const routeCwd = routeParams?.cwd
		? decodeURIComponent(routeParams.cwd)
		: (decodeNewSessionCwd(newSessionSearchCwd.cwd) ?? "");
	const routeActiveTeamSessionId =
		currentPath.startsWith("/agent-teams/") && routeParams?.sessionId
			? decodeURIComponent(routeParams.sessionId)
			: "";
	const { fallbackSelection, settledSelection } = resolveSidebarSelectionState({
		currentPath,
		activeSessionPath: activeSessionPathValue,
		pendingSessionPath,
		viewerSessionPath,
		routeTeamSessionId: routeActiveTeamSessionId,
	});
	const { selectionIntent: sidebarSelectionIntent, selectAfterPaint } = useSidebarSelectionIntent(settledSelection);
	const selectedSession = sidebarSelectionIntent ?? fallbackSelection;
	const activeSessionPath = selectedSession?.kind === "conversation" ? selectedSession.path : "";
	const activeTeamSessionId = selectedSession?.kind === "agent-team" ? selectedSession.sessionId : "";
	const batchProjects = useAtomValue(batchProjectsAtom);
	const [expandedBatchProjects, setExpandedBatchProjects] = useAtom(expandedBatchProjectsAtom);
	const { deleteTask: deleteBatchTask, deleteProject: deleteBatchProject } = useBatchTasks();
	const storedConversationFilter = useAtomValue(defaultConversationFilterAtom);
	// 会话可以单独归到某个工作空间：默认对话区必须与项目区用同一套归属判定，否则切空间后
	// 别人的会话仍然留在列表里（看着像没切）。团队会话用 teamSessionId，普通会话用文件路径。
	const spacesState = useAtomValue(spacesAtom);
	// claw 会话属于 im-gateway 自己的目录，不归任何空间；非主空间不提供这个档，
	// 否则切到别的空间仍能看到并点开它们。
	const defaultConversationFilter =
		spacesState.selected !== MAIN_SPACE && storedConversationFilter === "claw"
			? "conversation"
			: storedConversationFilter;
	// 标签档只是「对话」的一个子集视图，会话来源仍取普通对话目录。
	const defaultConversationSource = conversationFilterSource(defaultConversationFilter);
	const defaultConversationCwd = useAtomValue(defaultConversationCwdAtom);

	const expandBatchProject = useCallback(
		(cwd: string) => {
			setExpandedBatchProjects((prev) => {
				if (prev.has(cwd)) return prev;
				const next = new Set(prev);
				next.add(cwd);
				return next;
			});
		},
		[setExpandedBatchProjects],
	);

	const collapseBatchProject = useCallback(
		(cwd: string) => {
			setExpandedBatchProjects((prev) => {
				if (!prev.has(cwd)) return prev;
				const next = new Set(prev);
				next.delete(cwd);
				return next;
			});
		},
		[setExpandedBatchProjects],
	);

	const visibleBatchProjects = useMemo(
		() => batchProjects.filter((project) => project.tasks.some((task) => task.sessionPath)),
		[batchProjects],
	);

	const batchAsProjects = useMemo<BatchProjectEntry[]>(
		() =>
			visibleBatchProjects.map((batchProject) => {
				const tasksWithSession = batchProject.tasks.filter((task) => task.sessionPath);
				return {
					project: {
						cwd: batchProject.id,
						name: batchProject.name,
						sessionCount: tasksWithSession.length,
						type: "batch",
					},
					sessions: tasksWithSession.map((task) => ({
						kind: "conversation" as const,
						id: task.id,
						path: task.sessionPath!,
						cwd: task.cwd,
						name: task.name || undefined,
						firstMessage: task.name || task.id,
						modifiedAt: task.updatedAt,
					})),
				};
			}),
		[visibleBatchProjects],
	);

	const showBatchGroup = filter === "all" || filter === "batch";
	const defaultProject = useMemo(() => projects.find((project) => project.isDefault), [projects]);
	// 默认区的会话来源 cwd：claw 过滤读 im-gateway 自己的 cwd，
	// 与 defaultProject.cwd 是两个物理目录，选中 / 重命名都必须用这个值。
	const defaultSessionsCwd = defaultConversationSource === "claw" ? imCwd : defaultProject?.cwd;
	// 工作空间过滤：只显示属于当前分组的项目（未归属的落在主分组）。
	const workspaceState = useAtomValue(workspaceStateAtom);

	const filteredProjects = useMemo(() => {
		const visible = projects
			.filter((project) => project.type !== "batch" && !project.isDefault)
			// 只显示属于当前分组的项目；未归属的落在主分组。
			.filter(
				(project) => groupOf(workspaceState, assignmentKey("project", project.cwd)) === workspaceState.activeId,
			);
		if (filter === "all") return visible;
		return visible.filter((project) => project.type === filter);
	}, [projects, filter, workspaceState]);

	const navigateProject = useCallback(
		(cwd: string) => {
			void (async () => {
				// 内嵌预览由文件 tab 的挂载/卸载按 cwd 记忆与恢复，这里不主动清空，
				// 否则切回原项目时预览会丢失（见 file-preview-atoms 的 remember/restore）。
				await navigate({ to: "/project/$cwd", params: { cwd: encodeURIComponent(cwd) } });
				setActiveSession(null);
			})();
		},
		[navigate, setActiveSession],
	);

	const newSession = useCallback(
		(cwd: string) => {
			revealNewSessionTab(cwd);
			void navigate(newSessionTarget(cwd));
		},
		[navigate],
	);

	/**
	 * 标签档下新建的会话会继承当前标签（见 applyActiveTagFilterToNewConversation），
	 * 所以档位保持不动：切回「对话」反而会把用户从自己选的标签视图里踢出去。
	 */
	const defaultNewSession = newSession;

	// sessionsMap 每次 listSessions 回填都会换 Map 引用。openSessionByTarget 作为
	// onSelectSession 传进每个 memo 的 ProjectGroup，若直接依赖 sessionsMap，任意一次
	// 回填都会击穿所有项目组的 memo。事件回调只在点击时才需要最新值，走 ref 读取。
	const sessionsMapRef = useRef(sessionsMap);
	useEffect(() => {
		sessionsMapRef.current = sessionsMap;
	}, [sessionsMap]);
	const openInteractiveSession = useCallback(
		async (cwd: string, path: string, executionMode?: Parameters<ProjectsPanelProps["onOpenSession"]>[2]) => {
			const previousPath = store.get(activeSessionAtom)?.sessionPath;
			// 从侧栏打开会话先回到它的对话标签；已打开的面板标签和独立模式布局照旧保留。
			revealSessionTab(path, store);
			if (executionMode === undefined) await onOpenSession(cwd, path);
			else await onOpenSession(cwd, path, executionMode);
			const activePath = store.get(activeSessionAtom)?.sessionPath;
			if (!activePath) return false;
			return activePath === previousPath ? undefined : ({ kind: "conversation", path: activePath } as const);
		},
		[onOpenSession, store],
	);

	const openSessionByTarget = useCallback(
		(cwd: string, path: string) => {
			const target = resolveSessionOpenTarget(sessionsMapRef.current.get(cwd), path);
			if (target === "unavailable") {
				// 文件头读不出来的残档既不能交互式恢复也不能进只读视图。以前这里直接 return，
				// 用户点下去毫无反应，只能反复点。说清楚它坏了、而且可以删。
				showToast({ variant: "warning", message: i18n.t("chat:session.unavailableNotice") });
				return;
			}
			if (target === "viewer") {
				selectAfterPaint({ kind: "conversation", path }, () =>
					(async () => {
						// 记住这个空间上次停在哪个只读会话，切走再回来才不会落到另一个会话上。
						rememberSpaceLocation(store, { kind: "conversation", cwd, path, viewer: true });
						await navigate({ to: "/viewer/$path", params: { path: encodeURIComponent(path) } });
					})(),
				);
				return;
			}
			selectAfterPaint({ kind: "conversation", path }, () => openInteractiveSession(cwd, path));
		},
		[navigate, openInteractiveSession, selectAfterPaint, store],
	);

	const selectSidebarSession = useCallback(
		(cwd: string, session: SidebarConversationInfo) => {
			if (session.kind === "agent-team") {
				selectAfterPaint({ kind: "agent-team", sessionId: session.teamSessionId }, () =>
					navigate({
						to: "/agent-teams/$teamId/sessions/$sessionId",
						params: { teamId: session.teamId, sessionId: session.teamSessionId },
					}),
				);
				return;
			}
			openSessionByTarget(cwd, session.path);
		},
		[navigate, openSessionByTarget, selectAfterPaint],
	);

	const selectBatchSession = useCallback(
		(_cwd: string, session: SidebarConversationInfo) => {
			const task = visibleBatchProjects
				.flatMap((project) => project.tasks)
				.find((item) => item.sessionPath === session.path);
			if (!task) return;
			selectAfterPaint({ kind: "conversation", path: session.path }, () =>
				openInteractiveSession(task.cwd, session.path, task.executionMode),
			);
		},
		[openInteractiveSession, selectAfterPaint, visibleBatchProjects],
	);

	// 默认区（含 claw）与项目区共用同一套判定；cwd 由 defaultSessionsCwd 逐层传下，
	// 保证查 access 用的是会话真正所属的 cwd。
	const defaultSelectSession = selectSidebarSession;

	const deletePanelSession = useCallback(
		(session: SidebarConversationInfo) => {
			if (session.kind === "agent-team") {
				const wasActive = activeTeamSessionId === session.teamSessionId;
				void window.astravia.agentTeams
					.deleteSession({ id: session.teamSessionId, coordinationSessionPath: session.path })
					.then(() => {
						notifyTeamSessionsChanged(session.teamId);
						if (wasActive) void navigate({ to: "/" });
					});
				return;
			}
			const wasActive = activeSessionPathValue === session.path;
			const goToProjectDetail = (projectCwd: string): void => {
				if (!wasActive) return;
				setActiveSession(null);
				if (currentPath === "/") {
					void navigate(newSessionTarget(projectCwd));
				}
			};
			const batchMatch = batchProjects.find((project) =>
				project.tasks.some((task) => task.sessionPath === session.path),
			);
			if (batchMatch) {
				const task = batchMatch.tasks.find((item) => item.sessionPath === session.path);
				if (task) {
					void deleteBatchTask(batchMatch.id, task.id);
					goToProjectDetail(batchMatch.id);
					return;
				}
			}
			void deleteSession(session.cwd, session.path).catch((error: unknown) => {
				showToast({
					variant: "error",
					message: i18n.t("project:sidebar.dialogs.deleteSessionFailed", {
						reason: error instanceof Error ? error.message : String(error),
					}),
				});
				void loadSessions(session.cwd).catch(() => undefined);
			});
			goToProjectDetail(session.cwd);
		},
		[
			activeSessionPathValue,
			activeTeamSessionId,
			batchProjects,
			deleteBatchTask,
			deleteSession,
			setActiveSession,
			currentPath,
			navigate,
			loadSessions,
		],
	);

	const renamePanelSession = useCallback(
		(cwd: string, sessionPath: string, name: string) => {
			void renameSession(cwd, sessionPath, name);
		},
		[renameSession],
	);

	const cleanupAfterProjectGone = useCallback(
		(projectCwd: string, sessionPathsInProject: string[]) => {
			const { clearActiveSession, navigation } = resolveProjectGoneCleanup(projectCwd, sessionPathsInProject, {
				currentPath,
				routeCwd,
				routeSessionPath: viewerSessionPath,
				activeSessionCwd,
				activeSessionPath: activeSessionPathValue,
				defaultConversationCwd,
			});
			if (clearActiveSession) setActiveSession(null);
			if (navigation.kind === "new-session") {
				void navigate(newSessionTarget(navigation.cwd));
				return;
			}
			if (navigation.kind === "home") void navigate({ to: "/" });
		},
		[
			activeSessionCwd,
			activeSessionPathValue,
			setActiveSession,
			currentPath,
			routeCwd,
			viewerSessionPath,
			defaultConversationCwd,
			navigate,
		],
	);

	const confirmDeleteBatchProject = useCallback(
		(batch: (typeof batchProjects)[number]) => {
			const taskPaths = batch.tasks.map((task) => task.sessionPath).filter((path): path is string => Boolean(path));
			setConfirm({
				title: t("sidebar.dialogs.deleteBatchTitle"),
				message: t("sidebar.dialogs.deleteBatchMessage", { name: batch.name }),
				confirmLabel: t("sidebar.dialogs.deleteConfirm"),
				variant: "danger",
				onConfirm: async () => {
					await deleteBatchProject(batch.id);
					cleanupAfterProjectGone(batch.id, taskPaths);
				},
			});
		},
		[cleanupAfterProjectGone, deleteBatchProject, setConfirm, t],
	);

	const removePanelProject = useCallback(
		(cwd: string) => {
			const batch = batchProjects.find((project) => project.id === cwd);
			if (batch) {
				confirmDeleteBatchProject(batch);
				return;
			}
			const project = projects.find((item) => item.cwd === cwd);
			const displayName = project?.name ?? pathBasename(cwd);
			const sessionPaths = (sessionsMap.get(cwd) ?? []).map((session) => session.path);
			setConfirm({
				title: t("sidebar.dialogs.removeTitle"),
				message: t("sidebar.dialogs.removeMessage", { name: displayName }),
				confirmLabel: t("sidebar.dialogs.removeConfirm"),
				variant: "default",
				onConfirm: async () => {
					await removeProject(cwd);
					cleanupAfterProjectGone(cwd, sessionPaths);
				},
			});
		},
		[
			batchProjects,
			confirmDeleteBatchProject,
			projects,
			sessionsMap,
			setConfirm,
			t,
			removeProject,
			cleanupAfterProjectGone,
		],
	);

	const clearConversation = useCallback(
		(cwd: string) => {
			// 默认对话目录由所有工作空间共用：不算清当前空间的会话，就会把别的空间的会话一起删掉。
			// 先过侧栏投影：它才是「一个会话行算哪种会话」的唯一来源，这里不再另写一套键规则。
			const allSessions = sessionsInSelectedSpace(
				projectSidebarConversations(sessionsMap.get(cwd) ?? EMPTY_SESSIONS, [], { kind: "default" }),
				spacesState,
			);
			setConfirm({
				title: t("sidebar.dialogs.clearConversationTitle"),
				message: t("sidebar.dialogs.clearConversationMessage", { count: allSessions.length }),
				confirmLabel: t("sidebar.dialogs.clearConfirm"),
				variant: "danger",
				onConfirm: async () => {
					const current = store.get(spacesAtom);
					const paths = sessionsInSelectedSpace(allSessions, current);
					// 运行中的会话正在往自己的历史里追加，先删文件只会让 runtime 继续往已删除的路径写。
					const running = new Set(await listBusySessionPaths());
					if (paths.some((session) => running.has(session.path))) return;
					if (current.selected === MAIN_SPACE && Object.keys(current.conversations).length === 0) {
						await window.astravia.session.clearDefaultConversation("conversation");
					} else {
						for (const session of paths) await window.astravia.session.delete(session.path);
					}
					const removedPaths = new Set(paths.map((session) => session.path));
					forgetRemovedSessionReferences(store, removedPaths);
					removePinnedSessions(removedPaths);
					removeArchivedSessions?.(removedPaths);
					if (removedPaths.has(activeSessionPathValue) || (activeSessionCwd === cwd && !removedPaths.size)) {
						setActiveSession(null);
						void navigate(newSessionTarget(cwd));
					}
					await loadSessions(cwd);
				},
			});
		},
		[
			store,
			setConfirm,
			sessionsMap,
			spacesState,
			activeSessionPathValue,
			activeSessionCwd,
			setActiveSession,
			navigate,
			loadSessions,
			removeArchivedSessions,
			removePinnedSessions,
			t,
		],
	);

	const clearClaw = useCallback(
		(cwd: string) => {
			const imSessions = sessionsMap.get(imCwd) ?? [];
			setConfirm({
				title: t("sidebar.dialogs.clearClawTitle"),
				message: t("sidebar.dialogs.clearClawMessage", { count: imSessions.length }),
				confirmLabel: t("sidebar.dialogs.clearConfirm"),
				variant: "danger",
				onConfirm: async () => {
					await window.astravia.session.clearDefaultConversation("claw");
					const removedPaths = new Set(imSessions.map((session) => session.path));
					forgetRemovedSessionReferences(store, removedPaths);
					removePinnedSessions(removedPaths);
					removeArchivedSessions?.(removedPaths);
					if (removedPaths.has(activeSessionPathValue)) {
						setActiveSession(null);
						void navigate(newSessionTarget(cwd));
					}
					if (imCwd) await loadSessions(imCwd);
				},
			});
		},
		[
			setConfirm,
			sessionsMap,
			imCwd,
			activeSessionPathValue,
			setActiveSession,
			navigate,
			loadSessions,
			removeArchivedSessions,
			removePinnedSessions,
			store,
			t,
		],
	);

	const activeProjectCandidates = useMemo(() => {
		if (!currentPath.startsWith("/project/")) return new Set<string>();
		const raw = currentPath.slice("/project/".length);
		if (!raw) return new Set<string>();
		const variants = new Set<string>([raw]);
		let value = raw;
		for (let i = 0; i < 3; i++) {
			try {
				const decoded = decodeURIComponent(value);
				if (decoded === value) break;
				variants.add(decoded);
				value = decoded;
			} catch {
				break;
			}
		}
		return variants;
	}, [currentPath]);

	const isProjectActive = useCallback((cwd: string) => activeProjectCandidates.has(cwd), [activeProjectCandidates]);

	// 批量任务不属于任何空间；切到非主空间时整组隐藏（与项目区、对话区一致）。
	const spaceScopedBatchProjects = useMemo(
		() => (spacesState.selected === MAIN_SPACE ? batchAsProjects : EMPTY_BATCH_PROJECTS),
		[batchAsProjects, spacesState.selected],
	);

	const noOtherProjects = filteredProjects.length === 0 && (!showBatchGroup || spaceScopedBatchProjects.length === 0);

	useEffect(() => {
		if (defaultConversationSource === "claw" && imCwd) {
			void loadSessions(imCwd);
		}
	}, [defaultConversationSource, imCwd, loadSessions]);

	const ordinaryDefaultSessions = defaultSessionsCwd
		? (sessionsMap.get(defaultSessionsCwd) ?? EMPTY_SESSIONS)
		: EMPTY_SESSIONS;
	const allDefaultSessions = useMemo(
		() =>
			sessionsInSelectedSpace(
				projectSidebarConversations(
					ordinaryDefaultSessions,
					defaultConversationSource === "conversation" ? agentConversations : [],
					{ kind: "default" },
				),
				spacesState,
			),
		[defaultConversationSource, ordinaryDefaultSessions, agentConversations, spacesState],
	);
	const defaultSessions = useMemo(
		() =>
			archivedSessionPaths.size === 0
				? allDefaultSessions
				: allDefaultSessions.filter((session) => !archivedSessionPaths.has(session.path)),
		[allDefaultSessions, archivedSessionPaths],
	);
	const allProjectSidebarSessions = useMemo(() => {
		const result = new Map<string, SidebarConversationInfo[]>();
		for (const project of filteredProjects) {
			result.set(
				project.cwd,
				projectSidebarConversations(sessionsMap.get(project.cwd) ?? EMPTY_SESSIONS, agentConversations, {
					kind: "project",
					projectPath: project.cwd,
				}),
			);
		}
		return result;
	}, [filteredProjects, sessionsMap, agentConversations]);
	const projectSidebarSessions = useMemo(() => {
		if (archivedSessionPaths.size === 0) return allProjectSidebarSessions;
		const result = new Map<string, SidebarConversationInfo[]>();
		for (const [cwd, sessions] of allProjectSidebarSessions) {
			result.set(
				cwd,
				sessions.filter((session) => !archivedSessionPaths.has(session.path)),
			);
		}
		return result;
	}, [allProjectSidebarSessions, archivedSessionPaths]);
	const archivedSessions = useMemo<import("./types").ArchivedSidebarSessionEntry[]>(() => {
		if (archivedSessionPaths.size === 0) return [];
		const entries: import("./types").ArchivedSidebarSessionEntry[] = [];
		const seen = new Set<string>();
		const defaultCwdValue = defaultSessionsCwd ?? "";
		const allowDefaultMutations = defaultConversationSource !== "claw";
		for (const session of allDefaultSessions) {
			const archivedAt = archivedSessionPaths.get(session.path)?.archivedAt;
			if (archivedAt === undefined || seen.has(session.path)) continue;
			seen.add(session.path);
			entries.push({ archivedAt, allowMutations: allowDefaultMutations, cwd: defaultCwdValue, session });
		}
		for (const project of filteredProjects) {
			const projectLabel = project.name ?? pathBasename(project.cwd);
			for (const session of allProjectSidebarSessions.get(project.cwd) ?? []) {
				const archivedAt = archivedSessionPaths.get(session.path)?.archivedAt;
				if (archivedAt === undefined || seen.has(session.path)) continue;
				seen.add(session.path);
				entries.push({ archivedAt, allowMutations: true, cwd: project.cwd, projectLabel, session });
			}
		}
		entries.sort((a, b) => b.archivedAt - a.archivedAt);
		return entries;
	}, [
		allDefaultSessions,
		allProjectSidebarSessions,
		archivedSessionPaths,
		defaultConversationSource,
		defaultSessionsCwd,
		filteredProjects,
	]);

	// 平铺：把各项目会话并进默认对话区；项目区随之隐藏。首帧之后再逐个项目补读，避免打开侧栏就卡。
	const grouping = useAtomValue(sidebarSessionGroupingAtom);
	// 平铺列表里的行来自不同项目，选中/重命名必须回到行所属项目的 cwd。
	// 合并结果里的 projectOrigins 就是这个映射，早先只取 .sessions 把它丢掉了，
	// 导致项目会话被当成默认区会话：查不到 access，于是用默认区 cwd 起了一次错误的运行时。
	const flatConversations = useMemo(
		() =>
			grouping === "flat"
				? flattenSidebarConversations(
						defaultSessions,
						filteredProjects.map((project) => ({
							project,
							sessions: projectSidebarSessions.get(project.cwd) ?? [],
						})),
					)
				: undefined,
		[defaultSessions, filteredProjects, grouping, projectSidebarSessions],
	);
	const flatSessions = flatConversations?.sessions ?? defaultSessions;
	const defaultProjectOrigins = flatConversations?.projectOrigins;
	useEffect(() => {
		if (grouping !== "flat") return;
		for (const project of filteredProjects) {
			if (sessionsMap.has(project.cwd) || sessionLoadingCwds.has(project.cwd)) continue;
			void loadSessions(project.cwd);
		}
	}, [filteredProjects, grouping, loadSessions, sessionLoadingCwds, sessionsMap]);
	useEffect(() => {
		if (!activeTeamSessionId) return;
		for (const [cwd, sessions] of projectSidebarSessions) {
			if (
				!expandedProjects.has(cwd) &&
				sessions.some((session) => session.kind === "agent-team" && session.teamSessionId === activeTeamSessionId)
			) {
				expandProject(cwd);
				return;
			}
		}
	}, [activeTeamSessionId, expandProject, expandedProjects, projectSidebarSessions]);

	const defaultSessionsLoaded = Boolean(defaultSessionsCwd && sessionsMap.has(defaultSessionsCwd));

	return {
		activeSessionPath,
		activeTeamSessionId,
		archivedSessions,
		batchProjects: spaceScopedBatchProjects,
		defaultConversationFilter,
		defaultProject,
		// 平铺时这里已经是合并后的列表；按项目分组时就是默认对话区自己的会话。
		defaultSessions: flatSessions,
		defaultProjectOrigins,
		defaultSessionsCwd: defaultSessionsCwd ?? "",
		defaultSessionsLoading:
			Boolean(defaultSessionsCwd && sessionLoadingCwds.has(defaultSessionsCwd) && !defaultSessionsLoaded) ||
			(defaultConversationSource === "conversation" && !defaultSessionsLoaded && teamSidebar.loading),
		expandedBatchProjects,
		expandedProjects,
		filteredProjects,
		grouping,
		imCwd,
		noOtherProjects,
		projectSessions: (cwd) => projectSidebarSessions.get(cwd) ?? [],
		projectSessionsLoading: (cwd) => !sessionsMap.has(cwd) && (sessionLoadingCwds.has(cwd) || teamSidebar.loading),
		projectsLoading: !projectsInitialized,
		showBatchGroup,
		actions: {
			archiveProject: (cwd) => {
				void archiveProject(cwd);
			},
			batchNewSession: newSession,
			clearClaw,
			clearConversation,
			collapseBatchProject,
			collapseProject,
			removeProject: removePanelProject,
			deleteSession: deletePanelSession,
			defaultNewSession,
			defaultSelectSession,
			expandBatchProject,
			expandProject,
			isProjectActive,
			navigateProject,
			openClawSettings: () => {
				void navigate({ to: "/settings/$tab", params: { tab: "im" } });
			},
			renameSession: renamePanelSession,
			selectBatchSession,
			selectSession: selectSidebarSession,
			loadSessions: (cwd) => {
				void loadSessions(cwd);
			},
		},
	};
}
