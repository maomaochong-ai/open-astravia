import type { CodingAgentPlanReviewRequest } from "@astravia/coding-agent/function-extensions";
import type {
	DesktopMcpElicitationRequest,
	DesktopMcpTask,
	DesktopMcpTasksChangedEvent,
	DesktopUserQuestionRequest,
} from "@preload/api";
import { MAIN_SPACE, spacesAtom } from "@shared/store/spaces";
import { stepWorkspaceAtom } from "@shared/workspace/workspace-atoms";
import { useMatches, useNavigate } from "@tanstack/react-router";
import { getDefaultStore, useAtom, useAtomValue, useSetAtom } from "jotai";
import { useCallback, useEffect, useRef, useState } from "react";
import { FILE_EDITOR_SAVE_EVENT } from "@/shared/shortcuts";
import { loadNewSessionPage } from "../domains/conversation/components/loadNewSessionPage";
import { useAppInit } from "../domains/conversation/hooks/useAppInit";
import { useSessionManager } from "../domains/conversation/hooks/useSessionManager";
import { useNotificationInit } from "../domains/message/hooks/useNotificationInit";
import { useProjectActions } from "../domains/project/hooks/useProjects";
import { useRevealOpenedLocation } from "../domains/project/hooks/useRevealOpenedLocation";
import {
	decodeRouteValue,
	rememberSpaceLocation,
	useSpaceNavigation,
} from "../domains/project/hooks/useSpaceNavigation";
import { newSessionTarget } from "../shared/app-shell/new-session-route";
import { playNotificationSound } from "../shared/audio/notification-sound-player";
import { useAttentionSessionsSync } from "../shared/hooks/useAttentionSessionsSync";
import { useModelCatalogSync } from "../shared/hooks/useModelCatalogSync";
import { useNarrowScreen } from "../shared/hooks/useNarrowScreen";
import { usePendingInteractionsSync } from "../shared/hooks/usePendingInteractionsSync";
import { useRunningSessionsSync } from "../shared/hooks/useRunningSessionsSync";
import { useSessionArchivesSync } from "../shared/hooks/useSessionArchivesSync";
import { useSessionPinsSync } from "../shared/hooks/useSessionPinsSync";
import { useGlobalShortcuts } from "../shared/hooks/useShortcuts";
import { useSwarmWorkingSync } from "../shared/hooks/useSwarmWorkingSync";
import { useUpdaterInit } from "../shared/hooks/useUpdaterInit";
import { i18n } from "../shared/i18n";
import { toggleFarsightCapsuleVisibility } from "../shared/lib/farsight-capsule-shortcut";
import {
	activeSessionAtom,
	appshotAttachmentAtom,
	automationSessionLinksAtom,
	commandMenuOpenAtom,
	defaultConversationCwdAtom,
	fileEditorHasUnsavedChangesAtom,
	focusInputRequestAtom,
	groupMcpTasksBySession,
	lastActiveSessionAtom,
	mcpTasksBySessionAtom,
	pendingMcpElicitationsAtom,
	pendingPlanReviewsAtom,
	pendingQuestionsAtom,
	pendingSessionCreationAtom,
	pendingSessionOpenAtom,
	projectsAtom,
	sandboxPermissionDrawersAtom,
	sidebarCollapsedAtom,
	sidebarWidthAtom,
} from "../shared/store/atoms";
import { recordRecentSessionVisitAtom } from "../shared/store/recent-sessions-atoms";
import { startSpaceStoreSync } from "../shared/store/space-store-sync";
import { revealNewSessionTab, revealSessionTab } from "../shared/store/standalone-activity-atoms";
import { showToast } from "../shared/store/toast-atoms";
import { shouldShowChatRoutePending } from "./chat-route-pending";
import { syncPendingInteractions } from "./pending-interaction-sync";
import { formatSandboxGrantPrompt } from "./sandbox-grant-prompt";
import { syncSandboxPermissionDrawers } from "./sandbox-permission-drawers";
import type { RootLayoutModel } from "./types";

type SessionRestoreState = "pending" | "restoring" | "complete";

export function useRootLayoutModel(): RootLayoutModel {
	const { openProject, ensureLocalSession } = useProjectActions();
	const projects = useAtomValue(projectsAtom);
	const navigate = useNavigate();
	const setSandboxPermissionDrawers = useSetAtom(sandboxPermissionDrawersAtom);
	const setCommandMenuOpen = useSetAtom(commandMenuOpenAtom);
	const recordRecentSessionVisit = useSetAtom(recordRecentSessionVisitAtom);
	const stepWorkspace = useSetAtom(stepWorkspaceAtom);
	const switchSpace = useSpaceNavigation();
	const defaultConversationCwd = useAtomValue(defaultConversationCwdAtom);
	const activeSession = useAtomValue(activeSessionAtom);
	const pendingSessionCreation = useAtomValue(pendingSessionCreationAtom);
	const pendingSessionOpen = useAtomValue(pendingSessionOpenAtom);
	const setActiveSession = useSetAtom(activeSessionAtom);
	const [lastActiveSession, setLastActiveSession] = useAtom(lastActiveSessionAtom);
	const matchesForGuard = useMatches();
	const currentPath = matchesForGuard[matchesForGuard.length - 1]?.pathname ?? "/";
	// 项目页的目录在路由参数里，新会话页的在 search 里（`/new-session/$cwd` 会重定向过去）。
	const routeMatch = matchesForGuard[matchesForGuard.length - 1];
	const routeTarget = { ...routeMatch?.search, ...routeMatch?.params } as { cwd?: string };
	const routeCwd = routeTarget.cwd ? decodeRouteValue(routeTarget.cwd) : "";
	const activeSessionForLocation = activeSession;

	// 记住每个工作空间最后停在哪儿（会话 / 项目 / 团队会话），切回去时才有的可恢复。
	useEffect(() => {
		if (!defaultConversationCwd) return;
		const store = getDefaultStore();
		if (currentPath === "/" && activeSessionForLocation?.sessionPath && activeSessionForLocation.cwd) {
			rememberSpaceLocation(store, {
				kind: "conversation",
				path: activeSessionForLocation.sessionPath,
				cwd: activeSessionForLocation.cwd,
			});
			return;
		}
		// 团队会话路由：/agent-teams/$teamId/sessions/$sessionId。团队会话不写
		// activeSession，只能从路由里拿 teamId + sessionId；归属按 sessionId 存进
		// conversations 表（与 assignWorkspace 的 teamSession 同键），无 projectCwd。
		if (currentPath.startsWith("/agent-teams/")) {
			const rest = currentPath.slice("/agent-teams/".length);
			const sessionsIdx = rest.indexOf("/sessions/");
			if (sessionsIdx >= 0) {
				const teamId = decodeRouteValue(rest.slice(0, sessionsIdx));
				const sessionId = decodeRouteValue(rest.slice(sessionsIdx + "/sessions/".length));
				if (teamId && sessionId) {
					rememberSpaceLocation(store, { kind: "team", teamId, sessionId });
				}
			}
			return;
		}
		if (currentPath.startsWith("/project/")) {
			rememberSpaceLocation(store, { kind: "project", cwd: decodeRouteValue(currentPath.slice(9)) });
		}
	}, [currentPath, defaultConversationCwd, activeSessionForLocation]);

	// 工作空间的事实源在主进程的 ~/.astravia
	useEffect(
		() =>
			startSpaceStoreSync(
				getDefaultStore(),
				{
					sync: (request) => window.astravia.project.syncSpaces(request),
					save: (data) => window.astravia.project.saveSpaces(data),
					onChanged: (handler) => window.astravia.project.onSpacesChanged(handler),
				},
				{ onError: (error) => console.warn("[RootLayout] sync workspace store failed", error) },
			),
		[],
	);
	const [sidebarCollapsed, setSidebarCollapsed] = useAtom(sidebarCollapsedAtom);
	// 左栏占位宽度与侧边栏面板读同一个 atom（拖拽改宽时逐帧同步），见 SidebarDock。
	const sidebarWidth = useAtomValue(sidebarWidthAtom);
	const hasUnsavedFileChanges = useAtomValue(fileEditorHasUnsavedChangesAtom);
	const [sessionRestoreState, setSessionRestoreState] = useState<SessionRestoreState>("pending");
	useRevealOpenedLocation({ currentPath, routeCwd, restoring: sessionRestoreState === "restoring" });
	const sessionRestoreAttemptedRef = useRef(false);
	const toggleSidebar = useCallback(() => {
		setSidebarCollapsed((v) => !v);
	}, [setSidebarCollapsed]);

	// 响应式侧边栏：窄屏时不挤压布局，改为悬浮浮层（hover 唤出，移出即隐藏）。
	const narrow = useNarrowScreen();
	const [overlayOpen, setOverlayOpen] = useState(false);
	const overlayCloseTimerRef = useRef<number | null>(null);
	const cancelOverlayClose = useCallback(() => {
		if (overlayCloseTimerRef.current != null) {
			window.clearTimeout(overlayCloseTimerRef.current);
			overlayCloseTimerRef.current = null;
		}
	}, []);
	const openOverlay = useCallback(() => {
		cancelOverlayClose();
		setOverlayOpen(true);
	}, [cancelOverlayClose]);
	const closeOverlay = useCallback(() => {
		cancelOverlayClose();
		setOverlayOpen(false);
	}, [cancelOverlayClose]);
	// 触发按钮 → 浮层之间留出短暂宽限，避免指针经过间隙时闪烁。
	const scheduleOverlayClose = useCallback(() => {
		cancelOverlayClose();
		overlayCloseTimerRef.current = window.setTimeout(() => setOverlayOpen(false), 120);
	}, [cancelOverlayClose]);
	// 退出窄屏时复位浮层状态。
	useEffect(() => {
		if (!narrow) {
			cancelOverlayClose();
			setOverlayOpen(false);
		}
	}, [narrow, cancelOverlayClose]);

	// 云会话生命周期已上移到 App 根部的 <CloudAuthBoot />（lite 构建不挂载）
	useAppInit();
	useNotificationInit();
	useUpdaterInit();
	// 模型目录保鲜：focus / 切回可见时按 TTL 重拉，服务端增删模型无需重启应用。
	useModelCatalogSync();
	// 全局 running-sessions 订阅必须挂在始终挂载的 App 上：它是 streaming 状态真值
	// 来源之一，挂在会被卸载的 Sidebar 上会在卸载期间丢 RUNNING_CHANGED 事件。
	useRunningSessionsSync();
	// 蜂后可以空闲但工蜂仍在干活；列表运行标记与空闲回收都依赖这份独立的集合。
	useSwarmWorkingSync();
	// 「需要回来看」的会话集合同样在主进程（与 Dock 角标同一份），必须常驻订阅。
	useAttentionSessionsSync();
	// 「进行中」里的等待态：提问 / 计划复核 / 授权询问都算，同样必须常驻订阅。
	usePendingInteractionsSync();
	// 会话置顶与归档以主进程为准（手机也会同步），同理挂在根部。
	useSessionPinsSync();
	useSessionArchivesSync();
	// 队列的出队/续发已收归主进程 kernel：followUp 在 turn 自然停止点
	// 接力消费，renderer 不再需要全局出队调度器。
	// 会话打开/发送的唯一挂载点。ChatPage 与新会话页走模块级 ref，避免再挂一份。
	const { openSession, sendMessage } = useSessionManager();
	// 侧栏 / 项目列表 / 命令面板打开已有会话时，先让目标会话回到「会话」标签；
	// 已打开的面板标签与独立模式布局保持不变。
	const onOpenSession = useCallback(
		(...args: Parameters<typeof openSession>) => {
			const [, sessionPath] = args;
			if (sessionPath) revealSessionTab(sessionPath);
			return openSession(...args);
		},
		[openSession],
	);

	useEffect(() => {
		if (!hasUnsavedFileChanges) return;
		const preventClose = (event: BeforeUnloadEvent) => {
			event.preventDefault();
			event.returnValue = "";
		};
		window.addEventListener("beforeunload", preventClose);
		return () => window.removeEventListener("beforeunload", preventClose);
	}, [hasUnsavedFileChanges]);

	// 没有待恢复会话时提前加载 NewSession 路由代码；侧栏项目/会话列表可继续独立加载。
	// 页面本身仍等路由守卫确认后再挂载，避免其初始化 effect 清除待恢复记录。
	useEffect(() => {
		if (currentPath !== "/" || activeSession || pendingSessionCreation || pendingSessionOpen || lastActiveSession)
			return;
		void loadNewSessionPage().catch((error: unknown) => {
			console.warn("[RootLayout] preload new session page failed", error);
		});
	}, [currentPath, activeSession, pendingSessionCreation, pendingSessionOpen, lastActiveSession]);

	// 刷新根路由时先用持久化的 cwd + sessionPath 重建 runtime session。
	// 持久化定位信息已足够恢复，无需等待默认 cwd 或侧栏历史列表完成加载。
	// runtimeId 不能跨 renderer 生命周期复用，必须重新走 openSession/session.create。
	useEffect(() => {
		if (currentPath !== "/" || sessionRestoreAttemptedRef.current) {
			return;
		}
		sessionRestoreAttemptedRef.current = true;
		if (activeSession || pendingSessionCreation || pendingSessionOpen || !lastActiveSession) {
			setSessionRestoreState("complete");
			return;
		}
		setSessionRestoreState("restoring");
		void openSession(lastActiveSession.cwd, lastActiveSession.sessionPath, undefined, { quietMissingSession: true })
			.catch((error: unknown) => {
				console.warn("[RootLayout] restore active session failed", error);
				setActiveSession(null);
				setLastActiveSession(null);
			})
			.finally(() => setSessionRestoreState("complete"));
	}, [
		currentPath,
		activeSession,
		pendingSessionCreation,
		pendingSessionOpen,
		lastActiveSession,
		openSession,
		setActiveSession,
		setLastActiveSession,
	]);

	// 路由守卫：仅在确认没有可恢复会话后，才跳到默认「对话」项目的 NewSession 页。
	useEffect(() => {
		if (
			currentPath !== "/" ||
			activeSession ||
			pendingSessionCreation ||
			pendingSessionOpen ||
			!defaultConversationCwd ||
			sessionRestoreState !== "complete"
		) {
			return;
		}
		void navigate(newSessionTarget(defaultConversationCwd));
	}, [
		currentPath,
		activeSession,
		pendingSessionCreation,
		pendingSessionOpen,
		defaultConversationCwd,
		sessionRestoreState,
		navigate,
	]);

	// 上报「聊天页当前所在 session」给主进程：仅在聊天路由 "/" 且有 activeSession
	// 时报其 sessionPath，否则 null。主进程据此 + 窗口聚焦态做系统通知抑制判定。
	// 同一时机记一次「最近打开」：命令面板据此把打开过的会话排在前面。
	useEffect(() => {
		const sessionPath = currentPath === "/" ? activeSession?.sessionPath || null : null;
		void window.astravia.notification.setForegroundSession(sessionPath);
		if (sessionPath) recordRecentSessionVisit(sessionPath);
	}, [currentPath, activeSession, recordRecentSessionVisit]);

	// 点击系统通知 → 主进程已前台化窗口，这里把对应 session 打开并路由到聊天页。
	useEffect(() => {
		return window.astravia.notification.onNavigate((payload) => {
			if (payload.type === "agent-turn-complete" || payload.type === "agent-question-pending") {
				revealSessionTab(payload.sessionPath);
				void openSession(payload.cwd, payload.sessionPath);
				return;
			}
			if (payload.type === "remote-settings") {
				void navigate({ to: "/settings/$tab", params: { tab: "remote" } });
			}
		});
	}, [openSession, navigate]);

	useEffect(
		() =>
			window.astravia.notification.onSound(({ soundId, volume }) => {
				void playNotificationSound(soundId, volume);
			}),
		[],
	);

	// 快捷面板回车 → 主进程已据 postSendBehavior 处理窗口聚焦，这里在默认「对话」目录下
	// 新建会话并直接发送 prompt（复用通知路由同款 openSession + sendMessage）。
	useEffect(() => {
		return window.astravia.quickPanel.onRunPrompt(({ text }) => {
			const cwd = defaultConversationCwd;
			if (!cwd || !text.trim()) return;
			void (async () => {
				try {
					await openSession(cwd);
					await sendMessage(text);
				} catch (error) {
					console.warn("[RootLayout] quick panel run prompt failed", error);
				}
			})();
		});
	}, [openSession, sendMessage, defaultConversationCwd]);

	useEffect(() => {
		const store = getDefaultStore();
		const unsubCaptured = window.astravia.appshot.onCaptured((payload) => {
			store.set(appshotAttachmentAtom, {
				id: payload.id,
				appName: payload.appName,
				windowTitle: payload.windowTitle,
				documentPath: payload.documentPath,
				imagePath: payload.imagePath,
				iconPath: payload.iconPath,
				textPath: payload.textPath,
				capturedAt: payload.capturedAt,
			});
			if (currentPath !== "/" && !currentPath.startsWith("/new-session") && defaultConversationCwd) {
				void navigate(newSessionTarget(defaultConversationCwd));
			}
			store.set(focusInputRequestAtom, (previous) => previous + 1);
		});
		const unsubCaptureError = window.astravia.appshot.onCaptureError((payload) => {
			const message =
				payload.reason === "self-capture"
					? i18n.t("chat:appshot.errorSelfCapture")
					: payload.reason === "no-permission"
						? i18n.t("chat:appshot.errorNoPermission")
						: i18n.t("chat:appshot.errorHelperFailed");
			showToast({ variant: "warning", message });
		});
		return () => {
			unsubCaptured();
			unsubCaptureError();
		};
	}, [currentPath, defaultConversationCwd, navigate]);

	// 主进程持有「等待用户处理」的真相源；三类请求共用同一套订阅 + 快照收敛。
	const setPendingQuestions = useSetAtom(pendingQuestionsAtom);
	useEffect(
		() =>
			syncPendingInteractions<DesktopUserQuestionRequest>(
				{
					onRequest: (handler) => window.astravia.session.onQuestionRequest(handler),
					onResolved: (handler) => window.astravia.session.onQuestionResolved(handler),
					listPending: () => window.astravia.session.listPendingQuestions(),
				},
				setPendingQuestions,
				(error) => console.warn("[RootLayout] sync pending questions failed", error),
			),
		[setPendingQuestions],
	);

	const setPendingMcpElicitations = useSetAtom(pendingMcpElicitationsAtom);
	useEffect(
		() =>
			syncPendingInteractions<DesktopMcpElicitationRequest>(
				{
					onRequest: (handler) => window.astravia.session.onMcpElicitationRequest(handler),
					onResolved: (handler) => window.astravia.session.onMcpElicitationResolved(handler),
					listPending: () => window.astravia.session.listPendingMcpElicitations(),
				},
				setPendingMcpElicitations,
				(error) => console.warn("[RootLayout] sync pending MCP elicitations failed", error),
			),
		[setPendingMcpElicitations],
	);

	const setPendingPlanReviews = useSetAtom(pendingPlanReviewsAtom);
	useEffect(
		() =>
			syncPendingInteractions<CodingAgentPlanReviewRequest>(
				{
					onRequest: (handler) => window.astravia.session.onPlanReviewRequest(handler),
					onResolved: (handler) => window.astravia.session.onPlanReviewResolved(handler),
					listPending: () => window.astravia.session.listPendingPlanReviews(),
				},
				setPendingPlanReviews,
				(error) => console.warn("[RootLayout] sync pending plan reviews failed", error),
			),
		[setPendingPlanReviews],
	);

	const setMcpTasks = useSetAtom(mcpTasksBySessionAtom);
	useEffect(() => {
		let active = true;
		let latest: readonly DesktopMcpTask[] | undefined;
		const apply = (tasks: readonly DesktopMcpTask[]): void => {
			latest = tasks;
			setMcpTasks(groupMcpTasksBySession(tasks));
		};
		const unsubscribe = window.astravia.session.onMcpTasksChanged((event: DesktopMcpTasksChangedEvent) => {
			if (active) apply(event.tasks);
		});
		void window.astravia.session
			.listMcpTasks()
			.then((snapshot) => {
				if (active && latest === undefined) apply(snapshot);
			})
			.catch((error: unknown) => console.warn("[RootLayout] sync MCP tasks failed", error));
		return () => {
			active = false;
			unsubscribe();
		};
	}, [setMcpTasks]);

	useEffect(
		() =>
			syncSandboxPermissionDrawers({
				source: {
					onRequest: (handler) => window.astravia.session.onSandboxGrantRequest(handler),
					onResolved: (handler) => window.astravia.session.onSandboxGrantResolved(handler),
					listPending: () => window.astravia.session.listPendingSandboxGrants(),
				},
				formatPrompt: (request) => formatSandboxGrantPrompt(request, i18n.getFixedT(null, "chat")),
				respond: (requestId, decision) => void window.astravia.session.respondToSandboxGrant(requestId, decision),
				apply: setSandboxPermissionDrawers,
				onError: (error) => console.warn("[RootLayout] sync sandbox grants failed", error),
			}),
		[setSandboxPermissionDrawers],
	);

	// 调度任务（自动化）"立即执行"时，session 在 main 进程已经建好，但 JSONL
	// 要等 assistant 首个回复才落盘。这里订阅 task.started，乐观地把 session
	// 插入 sidebar，避免必须等 agent 跑完才出现的延迟。
	const setAutomationSessionLinks = useSetAtom(automationSessionLinksAtom);
	useEffect(() => {
		// 会话与自动化的归属由主进程按执行记录与任务配置算出；任务或记录变化后整体重拉，
		// 保证会话组、换绑后的旧会话、被删除的会话都与主进程一致。
		const refreshLinks = (): void => {
			void window.astravia.scheduler.getSessionLinks().then((links) => {
				setAutomationSessionLinks(new Map(links.map((link) => [link.sessionPath, link])));
			});
		};
		refreshLinks();
		return window.astravia.scheduler.onTaskEvent((event) => {
			if (event.type !== "task.started") {
				refreshLinks();
				return;
			}
			if (!event.sessionPath || !event.listCwd) return;
			setAutomationSessionLinks((prev) => {
				const next = new Map(prev);
				next.set(event.sessionPath, {
					sessionPath: event.sessionPath,
					taskId: event.taskId,
					taskName: event.taskName,
					mode: event.mode,
				});
				return next;
			});
			ensureLocalSession(event.listCwd, {
				id: event.sessionId,
				path: event.sessionPath,
				cwd: event.listCwd,
				name: event.sessionName,
				firstMessage: event.firstMessage,
				modifiedAt: Date.now(),
			});
		});
	}, [ensureLocalSession, setAutomationSessionLinks]);

	// ─── Global keyboard shortcuts ───
	const projectsRef = useRef(projects);
	projectsRef.current = projects;

	const defaultCwdRef = useRef(defaultConversationCwd);
	defaultCwdRef.current = defaultConversationCwd;

	useGlobalShortcuts(
		useCallback(
			(actionId: string) => {
				switch (actionId) {
					case "new-session": {
						// 默认走「对话」项目的 NewSession 页面；若主进程尚未返回 cwd，退回第一个项目。
						const target = defaultCwdRef.current || projectsRef.current[0]?.cwd;
						if (target) {
							revealNewSessionTab(target);
							void navigate(newSessionTarget(target));
						}
						break;
					}
					case "open-project": {
						void openProject();
						break;
					}
					case "switch-space-1":
					case "switch-space-2":
					case "switch-space-3":
					case "switch-space-4":
					case "switch-space-5":
					case "switch-space-6":
					case "switch-space-7":
					case "switch-space-8":
					case "switch-space-9": {
						// Ctrl/Cmd+1..9 直达第 N 个工作空间（主空间是 1）；与点格子走同一条导航路径。
						const index = Number(actionId.slice("switch-space-".length)) - 1;
						const state = getDefaultStore().get(spacesAtom);
						const target = [MAIN_SPACE, ...state.spaces.map((space) => space.id)][index];
						if (target) void switchSpace(target);
						break;
					}
					case "workspace-next":
					case "workspace-prev": {
						// 分组切换只改侧栏视图，不动导航与当前会话。
						stepWorkspace(actionId === "workspace-next" ? 1 : -1);
						break;
					}
					case "open-settings": {
						void navigate({ to: "/settings/$tab", params: { tab: "account" } });
						break;
					}
					case "open-command-menu": {
						// 面板内自己绑了一条 mod+k 关闭；能走到这里说明面板是关着的。
						setCommandMenuOpen(true);
						break;
					}
					case "toggle-farsight-capsule": {
						toggleFarsightCapsuleVisibility();
						break;
					}
					case "save-file": {
						window.dispatchEvent(new Event(FILE_EDITOR_SAVE_EVENT));
						break;
					}
					case "zoom-in":
					case "zoom-out":
					case "zoom-reset": {
						// 非 mac 平台没有菜单栏，缩放只能由快捷键发起；级别由主进程算并写回 webContents。
						const direction = actionId === "zoom-in" ? "in" : actionId === "zoom-out" ? "out" : "reset";
						void window.astravia.window.zoom(direction);
						break;
					}
				}
			},
			[openProject, navigate, setCommandMenuOpen, stepWorkspace, switchSpace],
		),
	);
	return {
		actions: {
			closeOverlay,
			openOverlay,
			scheduleOverlayClose,
			toggleSidebar,
		},
		narrow,
		onOpenSession,
		overlayOpen,
		routePending: shouldShowChatRoutePending({
			hasActiveSession: Boolean(activeSession),
			hasDefaultConversation: Boolean(defaultConversationCwd),
			hasPendingSessionCreation: Boolean(pendingSessionCreation),
			hasPendingSessionOpen: Boolean(pendingSessionOpen),
			isChatRoute: currentPath === "/",
			sessionRestoreComplete: sessionRestoreState === "complete",
		}),
		sidebarCollapsed,
		sidebarWidth,
	};
}
