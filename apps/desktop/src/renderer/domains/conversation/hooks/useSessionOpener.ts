import type { ConversationScenario } from "@astravia-org/plugin-sdk";
import { useProjectActions } from "@domains/project/hooks/useProjects";
import { applyActiveTagFilterToNewConversation } from "@domains/project/services/new-conversation-tagging";
import type { DesktopSessionAttachmentSnapshot } from "@preload/api";
import { newSessionTarget } from "@shared/app-shell/new-session-route";
import { i18n } from "@shared/i18n";
import { waitForCommittedPaint } from "@shared/lib/committed-paint";
import { perfSendMark } from "@shared/lib/perf-send";
import {
	perfSessionSwitchBegin,
	perfSessionSwitchComplete,
	perfSessionSwitchMark,
} from "@shared/lib/perf-session-switch";
import {
	type ActiveSession,
	activeSessionAtom,
	activeSessionStreamingAtom,
	activeToolNamesAtom,
	adoptExistingSessionInputDraft,
	batchProjectsAtom,
	type ChatConversationItem,
	chatMessagesAtom,
	claimExistingSessionInputDraft,
	claimNewSessionInputDraft,
	conversationBucketCwd,
	conversationFeedAtom,
	currentScenarioAtom,
	defaultConversationCwdAtom,
	inlineFilePreviewAtom,
	isCompactingAtom,
	lastActiveSessionAtom,
	newSessionInputDraftKey,
	type OpenSessionOptions,
	type Project,
	pendingMessageEditAtom,
	pendingSessionCreationAtom,
	pendingSessionOpenAtom,
	projectsAtom,
	rememberWorktreeSessionProject,
	retryProgressAtom,
	type SessionExecutionMode,
	selectedModelAtom,
	sessionsMapAtom,
} from "@shared/store/atoms";
import { setQueueForSessionAtom, setQueuePausedAtom } from "@shared/store/message-queue-atoms";
import { forgetRemovedSessionReferences } from "@shared/store/session-reference-cleanup";
import { dismissToast, showToast } from "@shared/store/toast-atoms";
import { useNavigate } from "@tanstack/react-router";
import { getDefaultStore, useAtomValue, useSetAtom } from "jotai";
import { type MutableRefObject, startTransition, useCallback, useRef } from "react";
import type { HistoryCursor } from "@/shared/history-delta";
import { HISTORY_PAGE_SIZE, historyCursorOf } from "@/shared/history-delta";
import { sandboxUnavailableOf } from "@/shared/sandbox-unavailable";
import { removedWorktreeOf } from "@/shared/worktrees-ipc";
import { removedWorktreeSessionAtom } from "../components/RemovedWorktreeSessionStage";
import { sandboxUnavailableSessionAtom } from "../components/SandboxUnavailableStage";
import {
	bumpOpenSessionToken,
	currentUnsubscribe,
	fullHistoryToChat,
	fullHistoryToChatAsync,
	getOpenSessionToken,
	setChatStreamOwner,
	setCurrentUnsubscribe,
	turnStatsCache,
} from "../services/chat-service";
import { resolveSessionContextComposition } from "../services/context-composition-cache";
import {
	bindConversationFeed,
	dispatchConversationFeed,
	nextConversationHistoryRevision,
	resetConversationFeed,
} from "../services/conversation-feed-store";
import { handOverNewSessionLayout } from "../services/new-session-layout";
import { resetHistoryPager, startHistoryPager } from "../services/session-history-pager";
import { applySessionHydrationStateAtom } from "../services/session-hydration-state";
import { presentSessionPreview } from "../services/session-preview-presenter";
import {
	forgetPreviewMapping,
	rememberPreviewMapping,
	takeReusablePreviewMapping,
} from "../services/session-preview-reuse";
import { reclaimableSupersededSessionPath } from "../services/superseded-session-reclaim";
import { isMissingSessionError, isNoAvailableModelError, sessionOpenFailureToast } from "./session-open-failure";
import { persistSelectedModel } from "./useModelSelectorModel";
import { useSessionEventController } from "./useSessionEventController";

/** 远程 SSH 会话初始化超过该时长后展示非阻塞连接提示，避免用户误以为界面卡死。 */
const REMOTE_SESSION_LOADING_NOTICE_DELAY_MS = 1_500;

export interface SessionOpenerController {
	openSession: (
		cwd: string,
		sessionPath?: string,
		executionMode?: SessionExecutionMode,
		options?: OpenSessionOptions,
	) => Promise<void>;
	openSessionRef: MutableRefObject<SessionOpenerController["openSession"] | undefined>;
	bumpSuggestionToken: (runtimeId: string) => void;
}

function getProjects(): Project[] {
	return getDefaultStore().get(projectsAtom);
}

const HISTORY_BACKFILL_IDLE_TIMEOUT_MS = 1_500;

function scheduleHistoryBackfill(task: () => void): void {
	if (typeof window.requestIdleCallback === "function") {
		window.requestIdleCallback(task, { timeout: HISTORY_BACKFILL_IDLE_TIMEOUT_MS });
		return;
	}
	window.setTimeout(task, 0);
}

/**
 * 会话建不起来，是因为远程项目指向的主机已不在列表里吗。
 *
 * 只能认报错文案：IPC 只把异常的 message 带到渲染进程，SshTransportError 的类型信息在
 * 半路就丢了。文案出自 ssh-transport 的 `SshConnectionManager.connection`。
 */
export function isUnknownSshHostError(message: string): boolean {
	return message.includes("Unknown SSH host:");
}

function sameActiveSession(left: ActiveSession | null, right: ActiveSession): boolean {
	return (
		left !== null &&
		left.cwd === right.cwd &&
		left.sessionPath === right.sessionPath &&
		left.runtimeId === right.runtimeId &&
		left.parentSessionPath === right.parentSessionPath &&
		left.parentEntryId === right.parentEntryId &&
		left.agentProfileId === right.agentProfileId
	);
}

export function useSessionOpener(): SessionOpenerController {
	const setActiveSession = useSetAtom(activeSessionAtom);
	const setPendingSessionCreation = useSetAtom(pendingSessionCreationAtom);
	const setPendingSessionOpen = useSetAtom(pendingSessionOpenAtom);
	const setActiveSessionStreaming = useSetAtom(activeSessionStreamingAtom);
	const navigate = useNavigate();
	const setLastActiveSession = useSetAtom(lastActiveSessionAtom);
	const selectedModel = useAtomValue(selectedModelAtom);
	const selectedModelRef = useRef(selectedModel);
	selectedModelRef.current = selectedModel;
	const setActiveToolNames = useSetAtom(activeToolNamesAtom);
	const setCurrentScenario = useSetAtom(currentScenarioAtom);
	const applySessionHydrationState = useSetAtom(applySessionHydrationStateAtom);
	const setIsCompacting = useSetAtom(isCompactingAtom);
	const setRetryProgress = useSetAtom(retryProgressAtom);
	const setInlineFilePreview = useSetAtom(inlineFilePreviewAtom);
	// 用于判断当前 session 是否归属一个 paused 的 batch-task 子任务。命中时
	// sendMessage 改走 batchTasks.resumeTaskWithText 入队首恢复运行，而不是
	// 直接 session.prompt 立即 streaming（与并发上限共生）。
	const batchProjects = useAtomValue(batchProjectsAtom);
	const batchProjectsRef = useRef(batchProjects);
	batchProjectsRef.current = batchProjects;
	const { loadSessions, ensureLocalSession } = useProjectActions();
	// 「对话」session 运行 cwd 是项目根下的 per-session 子目录，但其 jsonl 与
	// 侧边栏 sessionsMap bucket 都挂在项目根 cwd 上。重命名/刷新必须落到「根」bucket，
	// 否则侧边栏与顶部标题读不到更新。用此 ref 把子目录 cwd 归一回项目根。
	const defaultConversationCwd = useAtomValue(defaultConversationCwdAtom);
	const defaultConversationCwdRef = useRef(defaultConversationCwd);
	defaultConversationCwdRef.current = defaultConversationCwd;
	const activeSessionRef = useRef<{ cwd: string; sessionPath: string; runtimeId: string } | null>(null);
	const {
		bumpSuggestionToken,
		createSessionEventHandler,
		resetEventBuffers,
		holdFeedWrites,
		releaseFeedWrites,
		seedHistoryCursor,
	} = useSessionEventController({ activeSessionRef });
	const openSessionRef = useRef<
		| ((
				cwd: string,
				sessionPath?: string,
				executionMode?: SessionExecutionMode,
				options?: OpenSessionOptions,
		  ) => Promise<void>)
		| undefined
	>(undefined);

	const openSession = useCallback(
		async (cwd: string, sessionPath?: string, executionMode?: SessionExecutionMode, options?: OpenSessionOptions) => {
			const isExistingSessionOpen = sessionPath !== undefined;
			const interactionId =
				options?.interactionId ??
				(isExistingSessionOpen ? perfSessionSwitchBegin("existing-session-open") : undefined);
			const markSessionSwitch = (label: string): void => {
				if (isExistingSessionOpen) perfSessionSwitchMark(label, interactionId);
			};
			perfSendMark("open-session-enter", interactionId);
			markSessionSwitch("open-session-enter");
			// 取自己的调用令牌；每个异步边界都执行 newest-wins 校验。
			// subscribe() 若已完成还会立即释放旧操作刚建好的 IPC 订阅，避免泄漏。
			const myOpenToken = bumpOpenSessionToken();
			forgetPreviewMapping();
			const commitActiveSession = (session: ActiveSession): void => {
				if (!sameActiveSession(activeSessionRef.current, session)) setActiveSession(session);
				activeSessionRef.current = session;
			};
			// 消息流所有权即刻释放：下面的 navigate / session.create 都是 await，
			// 期间上一个会话仍在流式输出，而视图（乐观用户气泡 + 路由）已经切到新会话。
			// 不在这里断开归属，旧会话的 tool.phase / delta 会写进新会话的消息流。
			setChatStreamOwner(null);
			const shouldNavigate = options?.navigate !== false;
			const navigateBeforeCreate =
				sessionPath === undefined && shouldNavigate && options?.navigateBeforeCreate === true;
			const stageExistingSessionOpen = isExistingSessionOpen && shouldNavigate;
			const clearOwnPendingTransition = (): void => {
				if (navigateBeforeCreate) {
					setPendingSessionCreation((current) => (current?.interactionId === interactionId ? null : current));
				}
				if (stageExistingSessionOpen) {
					setPendingSessionOpen((current) => (current?.interactionId === interactionId ? null : current));
				}
			};
			const finishCancelledOpen = (): void => {
				clearOwnPendingTransition();
				if (isExistingSessionOpen) perfSessionSwitchComplete("cancelled", interactionId);
			};
			const failSessionHydration = (stage: "path" | "history" | "state" | "subscribe", error: unknown): void => {
				if (myOpenToken !== getOpenSessionToken()) {
					finishCancelledOpen();
					return;
				}
				console.error("[useSessionOpener] session hydration failed", { interactionId, stage, error });
				clearOwnPendingTransition();
				const message = error instanceof Error ? error.message : String(error);
				dispatchConversationFeed({ type: "error.appended", message, timestamp: Date.now() });
				setActiveSession(null);
				activeSessionRef.current = null;
				setChatStreamOwner(null);
				if (isExistingSessionOpen) perfSessionSwitchComplete("failed", interactionId);
			};
			// 新操作接管过渡态：先清掉任何残留的 pending（被取代的操作可能因 token
			// 失效而没机会清自己的 interactionId），再设置本次的。否则旧 pending 泄漏会
			// 让 routePending 在 activeSession 已重置后仍误判，显示骨架屏且输入栏消失。
			setPendingSessionCreation(null);
			setPendingSessionOpen(null);
			if (navigateBeforeCreate) {
				setPendingSessionCreation({
					cwd,
					interactionId: interactionId ?? "",
					...(options?.newSessionDraftKey ? { newSessionDraftKey: options.newSessionDraftKey } : {}),
				});
			} else if (stageExistingSessionOpen) {
				setPendingSessionOpen({ cwd, sessionPath, interactionId: interactionId ?? "" });
				// Draft ownership follows the user's click immediately. Runtime readiness
				// must not be required for typing, attachments or sending to target state.
				adoptExistingSessionInputDraft(sessionPath);
			}
			if (navigateBeforeCreate) {
				perfSendMark("session-route-start", interactionId);
				await navigate({ to: "/" });
				perfSendMark("session-route-ready", interactionId);
				if (myOpenToken !== getOpenSessionToken()) {
					finishCancelledOpen();
					return;
				}
			} else if (stageExistingSessionOpen) {
				// Existing-session restoration must not await a route commit before the old
				// message tree is cleared. Keeping navigation, pending state and teardown in
				// one event batch avoids an expensive intermediate render of the old history.
				void navigate({ to: "/" });
				markSessionSwitch("navigation-dispatched");
			}
			// 切换 session 前清掉内嵌文件预览（指向旧 cwd 的某个具体文件），但
			// **保留**活动面板的展开状态：用户在上一个 session 打开过 ActivityPanel
			// 后，切到新 session 仍维持打开，避免每次切换都要重新点开。
			// ActivityPanel 内部以 cwd 为 key remount，新 session 的数据会重拉。
			setInlineFilePreview(null);
			// Teardown previous session
			currentUnsubscribe?.();
			setCurrentUnsubscribe(null);
			// Cancel any in-flight flush timer and drop pending deltas — otherwise the
			// prior session's accumulated delta text gets flushed into the new session's atom.
			resetEventBuffers();
			// 切会话时清掉本地 streaming 信号；若新会话仍在跑，下面 state.isStreaming
			// 分支 + runningSessionPathsAtom 派生兜底会把 TypingIndicator 重新拉回来。
			setActiveSessionStreaming(false);
			setIsCompacting(false);
			setRetryProgress(null);
			// Clear messages immediately so the user sees the switch take effect
			// instead of staring at the old session while history loads. Sends the
			// previous Runtime has not confirmed come back when it is shown again.
			if (!options?.preserveMessagesBeforeCreate) resetConversationFeed();
			getDefaultStore().set(pendingMessageEditAtom, null);
			// 上一个会话的分页窗口随切换/重置一起失效：它的在飞页回包不能写进新会话。
			resetHistoryPager();
			// 切会话先把激活工具集置未知（null）→ badge 回退显示，等 getState 回填真实集合。
			setActiveToolNames(null);
			// 场景同样置未知（null）→ 插件插槽 fail-closed 暂不显示，等 getState 回填后按场景显隐。
			setCurrentScenario(null);
			if (stageExistingSessionOpen) {
				setActiveSession(null);
				activeSessionRef.current = null;
			}
			markSessionSwitch("renderer-reset-complete");
			if (navigateBeforeCreate) {
				const paintBarrierResult = await waitForCommittedPaint();
				perfSendMark("session-route-painted", interactionId);
				markSessionSwitch(paintBarrierResult === "painted" ? "pending-ui-painted" : "pending-ui-paint-timeout");
				if (myOpenToken !== getOpenSessionToken()) {
					finishCancelledOpen();
					return;
				}
			} else if (stageExistingSessionOpen) {
				// Atom updates are committed synchronously; the async IPC below yields the
				// Renderer event loop so the browser can paint without delaying Runtime
				// restoration. A hard rAF/timer barrier can be throttled for occluded windows.
				markSessionSwitch("pending-ui-scheduled");
			}

			// Existing-session history is a presentation concern and does not depend on
			// acquiring the interactive Runtime handle. Read the file through the existing
			// lock-free viewer path so the first meaningful content can render before Runtime
			// capabilities, state and the live subscription begin restoring.
			// Runtime hydration below remains canonical and will reconcile streaming drafts.
			// The whole history is presented at once: the virtualized list sizes and places
			// rows from the items it starts with, and history inserted above shown rows later
			// cannot be placed without visible corrections while scrolling up.
			let previewPresentation: Promise<void> | undefined;
			// 只有完整历史的预览已经提交到 feed 之后，游标才能授权 attach 省略整份历史：
			// 截断的尾部片段先出首屏时，游标若提前就绪，attach 会被告知「历史未变」，
			// 渲染端却只有尾部片段，最终整段早期历史被当成已显示而永远缺失。
			let previewHistoryCursor: HistoryCursor | null = null;
			let previewCommittedItems: ChatConversationItem[] | null = null;
			// 大文件只提交尾部片段：完整历史改由 attach 延迟回传并由空闲任务取齐，避免打开当天
			// 同步克隆数十 MB 历史阻塞发送气泡上屏。
			let previewDeferredFull = false;
			let resolvePreviewFirstScreen: (() => void) | undefined;
			const previewFirstScreen = new Promise<void>((resolve) => {
				resolvePreviewFirstScreen = resolve;
			});
			if (stageExistingSessionOpen) {
				markSessionSwitch("session-preview-history-start");
				/*
				 * 首屏分两步出内容：
				 * 1. 先只要文件尾部的片段（几百条）——4.7 MB 会话实测 11 ms，而读全量要 1140 ms；
				 * 2. 再把完整历史换上（同一次打开里继续往下走）。
				 *
				 * 这与既有约束不冲突：那条约束禁止的是「在已显示的行上方再插历史」，
				 * 而这里是把整个列表替换成同一份历史的超集，行的 id 都来自 entryId，
				 * 所以在底部对齐的滚动位置上不会错位。
				 */
				const tailRevision = nextConversationHistoryRevision();
				const fullRevision = nextConversationHistoryRevision();
				previewPresentation = presentSessionPreview({
					isCurrent: () => myOpenToken === getOpenSessionToken(),
					skipTruncatedFullRead: true,
					readTail: () => window.astravia.session.openViewerTail(sessionPath),
					readFull: () => window.astravia.session.openViewer(sessionPath),
					onTail: async (history) => {
						previewDeferredFull = true;
						markSessionSwitch("session-preview-tail-loaded");
						dispatchConversationFeed({
							type: "history.loaded",
							items: fullHistoryToChat(history),
							revision: tailRevision,
						});
						markSessionSwitch("session-preview-tail-committed");
						// 只记录「片段是否真的画出来了」，**不在这里等**：这个屏障在窗口被遮挡
						// 或 rAF 被节流时会等到 10 秒超时，而完整历史是并发读取的，
						// 在这里 await 会把它的提交一起拖后（实测量到过 delta≈10s 的超时路径）。
						void waitForCommittedPaint().then((result) => {
							if (myOpenToken === getOpenSessionToken()) {
								markSessionSwitch(`session-preview-tail-${result}`);
							}
						});
					},
					onFull: async (history) => {
						markSessionSwitch("session-preview-history-loaded");
						const items = await fullHistoryToChatAsync(history);
						if (myOpenToken !== getOpenSessionToken()) return;
						if (sessionPath) rememberPreviewMapping(sessionPath, history, items);
						dispatchConversationFeed({
							type: "history.loaded",
							items,
							revision: fullRevision,
						});
						// 与完整历史同一次提交一起生效：此后 attach 才能用游标跳过重复回传。
						previewCommittedItems = items;
						previewHistoryCursor = historyCursorOf(history);
						markSessionSwitch("session-preview-history-committed");
						const paintBarrierResult = await waitForCommittedPaint();
						if (myOpenToken === getOpenSessionToken()) {
							markSessionSwitch(
								paintBarrierResult === "painted"
									? "session-preview-history-painted"
									: paintBarrierResult === "skipped-hidden"
										? "session-preview-history-paint-skipped-hidden"
										: "session-preview-history-paint-timeout",
							);
						}
					},
					onFirstScreen: () => resolvePreviewFirstScreen?.(),
				}).catch((error: unknown) => {
					// 预览是尽力而为：失败时不阻塞打开，下面的 Runtime 水合会给出真正的错误与内容。
					// 但不能静默吞掉：一旦两段式失效，切换会回退到完整创建路径（实测 1s → 8s），
					// 没有错误文本就只能猜。
					console.warn("[session-preview] preview failed", error);
					markSessionSwitch("session-preview-history-failed");
				});
			}
			if (previewPresentation) {
				// 只等首屏片段提交，完整历史的读取与映射继续在后台收尾；会话恢复不再被它拖住。
				await previewFirstScreen;
				if (myOpenToken !== getOpenSessionToken()) {
					finishCancelledOpen();
					return;
				}
			}

			const isBatchSession =
				sessionPath !== undefined &&
				batchProjectsRef.current.some((project) => project.tasks.some((task) => task.sessionPath === sessionPath));
			const isBatchProject = batchProjectsRef.current.some((project) => project.id === cwd);
			const projectType = getProjects().find((project) => project.cwd === cwd)?.type;
			const sessionKind = isBatchSession || isBatchProject || projectType === "batch" ? "other" : "conversation";
			// 对话场景显式下发（不依赖 sessionKind，避免改 kind 牵动 ASTRAVIA_CLI/子目录等行为）：
			// - 批量 → "batch"（与 batch-task-executor 一致，重开不退化成 project，输入栏 badge 不复活）。
			// - 默认「对话」项目（cwd 归一到 defaultConversationCwd）→ "conversation"。
			// - 其余交互式项目 → "project"。此前普通项目被 sessionKind="conversation" 误标成
			//   "conversation"，导致 scope_use:["project"] 的工具/插件插槽永不命中。
			const defaultCwd = defaultConversationCwdRef.current;
			const isDefaultConversation = !!defaultCwd && conversationBucketCwd(cwd, defaultCwd) === defaultCwd;
			const scenario: ConversationScenario =
				isBatchSession || isBatchProject || projectType === "batch"
					? "batch"
					: isDefaultConversation
						? "conversation"
						: "project";
			let resolvedWorktreePath = options?.worktreePath;
			if (!resolvedWorktreePath && options?.prepareWorktree) {
				const updatePendingStatus = (statusLabel: string | null): void => {
					if (myOpenToken !== getOpenSessionToken()) return;
					setPendingSessionCreation((current) =>
						current?.interactionId === (interactionId ?? "")
							? {
									cwd: current.cwd,
									interactionId: current.interactionId,
									...(current.newSessionDraftKey ? { newSessionDraftKey: current.newSessionDraftKey } : {}),
									...(statusLabel ? { statusLabel } : {}),
								}
							: current,
					);
				};
				let prepared: string | null | undefined;
				try {
					prepared = await options.prepareWorktree(updatePendingStatus);
				} catch (error) {
					console.error("[useSessionOpener] prepareWorktree failed:", error);
					prepared = null;
				}
				if (myOpenToken !== getOpenSessionToken()) {
					finishCancelledOpen();
					return;
				}
				if (prepared === null) {
					clearOwnPendingTransition();
					try {
						options?.onCreateError?.(new Error("Worktree preparation cancelled"));
					} catch (restoreError) {
						console.error("[useSessionOpener] staged input restore failed:", restoreError);
					}
					if (navigateBeforeCreate) {
						void navigate(newSessionTarget(cwd));
					}
					return;
				}
				resolvedWorktreePath = prepared;
				updatePendingStatus(null);
			}
			let createResult: Awaited<ReturnType<typeof window.astravia.session.create>>;
			let remoteLoadingToastId: string | null = null;
			const remoteLoadingTimer = cwd.startsWith("ssh://")
				? setTimeout(() => {
						if (myOpenToken !== getOpenSessionToken()) return;
						remoteLoadingToastId = showToast({
							variant: "info",
							message: i18n.t("chat:session.connectingRemote"),
							durationMs: 0,
						});
					}, REMOTE_SESSION_LOADING_NOTICE_DELAY_MS)
				: undefined;
			try {
				perfSendMark("session-create-start", interactionId);
				markSessionSwitch("session-create-start");
				createResult = await window.astravia.session.create(
					{
						cwd,
						sessionPath,
						executionMode,
						scenario,
						...(options?.agentProfileId ? { agentProfileId: options.agentProfileId } : {}),
						...(options?.withoutSwarm ? { withoutSwarm: true } : {}),
						...(resolvedWorktreePath ? { worktreePath: resolvedWorktreePath } : {}),
					},
					sessionKind,
					interactionId ? { interactionId } : undefined,
				);
				perfSendMark("session-create-end", interactionId);
				markSessionSwitch("session-create-end");
			} catch (error) {
				perfSendMark("session-create-failed", interactionId);
				markSessionSwitch("session-create-failed");
				const message = error instanceof Error ? error.message : String(error);
				console.error("[useSessionOpener] session.create failed:", error);
				if (myOpenToken !== getOpenSessionToken()) {
					finishCancelledOpen();
					return;
				}
				const diagnostics = isNoAvailableModelError(message)
					? await window.astravia?.models?.getDiagnostics?.().catch(() => null)
					: null;
				if (myOpenToken !== getOpenSessionToken()) {
					finishCancelledOpen();
					return;
				}
				if (isExistingSessionOpen) perfSessionSwitchComplete("failed", interactionId);
				const missingSession = isMissingSessionError(message);
				const silentMissing = missingSession && options?.quietMissingSession === true;
				// 会话文件已被删除或不再归本 Runtime 管理：清掉指向它的持久化位置，下次不再拿旧路径恢复。
				if (missingSession && sessionPath) {
					forgetRemovedSessionReferences(getDefaultStore(), [sessionPath]);
				}
				if (!silentMissing) {
					dispatchConversationFeed({ type: "error.appended", message, timestamp: Date.now() });
				}
				setActiveSession(null);
				activeSessionRef.current = null;
				setChatStreamOwner(null);
				const removedWorktree = removedWorktreeOf(message);
				const sandboxUnavailable = sandboxUnavailableOf(message);
				clearOwnPendingTransition();
				const notifyOpenFailure = (): void => {
					// 沙盒起不来要由用户选下一步，一闪而过的提示条不够。
					if (sandboxUnavailable) {
						getDefaultStore().set(sandboxUnavailableSessionAtom, {
							...sandboxUnavailable,
							cwd,
							...(sessionPath ? { sessionPath } : {}),
						});
						return;
					}
					showToast(
						sessionOpenFailureToast({
							message,
							diagnostics,
							t: (key, params) => i18n.t(key, params),
							openModelSettings: () =>
								void navigate({ to: "/settings/$tab", params: { tab: "models" }, search: {} }),
						}),
					);
				};
				if (navigateBeforeCreate) {
					notifyOpenFailure();
					try {
						options?.onCreateError?.(error);
					} catch (restoreError) {
						console.error("[useSessionOpener] staged input restore failed:", restoreError);
					}
					void navigate(newSessionTarget(cwd));
				} else if (shouldNavigate) {
					// 主机已不在列表里的远程项目，退回欢迎页等于把人扔在一个看不出原因的地方；
					// 带回这个项目的新会话页，那里会换成「重新绑定主机」的卡片。
					if (isUnknownSshHostError(message)) {
						void navigate({ to: "/new-session", search: { cwd: encodeURIComponent(cwd) } });
					} else if (removedWorktree && sessionPath) {
						const projectCwd = conversationBucketCwd(cwd, defaultConversationCwdRef.current);
						void navigate({ to: "/new-session/$cwd", params: { cwd: encodeURIComponent(projectCwd) } }).finally(
							() =>
								getDefaultStore().set(removedWorktreeSessionAtom, {
									sessionPath,
									worktreeCwd: removedWorktree,
									projectCwd,
								}),
						);
					} else {
						// 会话流里那条错误会随退回欢迎页清掉，只留它用户会以为「点了没反应」。
						if (!silentMissing) notifyOpenFailure();
						void navigate({ to: "/" });
					}
				}
				return;
			} finally {
				if (remoteLoadingTimer !== undefined) clearTimeout(remoteLoadingTimer);
				if (remoteLoadingToastId) {
					dismissToast(remoteLoadingToastId);
					remoteLoadingToastId = null;
				}
			}
			const { sessionId } = createResult;
			if (myOpenToken !== getOpenSessionToken()) {
				markSessionSwitch("session-create-superseded");
				// 只有本次 open 亲手新建的空壳能回收；已有会话的 create 只是取回 Runtime
				// 句柄，返回的路径就是用户真正的对话文件，删它会连带删掉整个会话。
				const orphanPath = reclaimableSupersededSessionPath({
					isExistingSessionOpen,
					sessionPath: createResult.sessionPath,
				});
				if (orphanPath) {
					void window.astravia.session.delete(orphanPath).catch((error: unknown) => {
						console.warn("[useSessionOpener] delete superseded empty session failed", error);
					});
				}
				finishCancelledOpen();
				return;
			}
			if (myOpenToken !== getOpenSessionToken()) {
				markSessionSwitch("session-create-superseded");
				finishCancelledOpen();
				return;
			}
			// The feed now belongs to this Runtime: its events and history apply, any other
			// Runtime's are ignored, and sends it had not confirmed when left reappear.
			bindConversationFeed(sessionId);
			const canonicalSessionPath = createResult.sessionPath || sessionPath || "";
			// 「对话」项目下 main 会把 cwd 改写成 per-session 子目录，
			// 这里以 main 返回的 effective cwd 为准，保证 FilesPanel/调试 cwd 都指向子目录。
			const effectiveCwd = createResult.cwd ?? cwd;
			if (resolvedWorktreePath) rememberWorktreeSessionProject(effectiveCwd, cwd);
			// 布局先转过去再露出会话标识，页面不会先闪一下默认布局。
			const newSessionDraftKey = isExistingSessionOpen ? undefined : options?.newSessionDraftKey;
			if (newSessionDraftKey && canonicalSessionPath) {
				handOverNewSessionLayout(newSessionDraftKey, { path: canonicalSessionPath, cwd: effectiveCwd });
			}

			// 拿到 sessionId 就立即写 activeSession；默认再 navigate 到 ChatView。
			// main 返回 Runtime 实际持有的 canonical sessionPath；历史会话导入时它不同于
			// 用户选择的 Legacy 源路径，必须立即采用，避免切回后再次触发迁移。
			// 这样 Welcome → Chat 的转场就不会被 getFullHistory / getState / getSessionPath
			// 的串行 IPC 拖住，体感保持瞬时。
			// navigate:false：设置页 AI 协助等场景只后台建会话，留在当前路由，由侧栏高亮 + 飞球引导。
			const earlySessionInfo = {
				cwd: effectiveCwd,
				sessionPath: canonicalSessionPath,
				runtimeId: sessionId,
				...(createResult.agentProfileId ? { agentProfileId: createResult.agentProfileId } : {}),
			};
			// 新会话在 create 返回后立即结束「正在创建会话」过渡态：会话已落库，
			// 后续 attach / getState 属于 runtime 就绪，用户已能看到 ChatView。
			// 已有会话仍保留 pendingSessionOpen 直到历史预览提交，避免空白闪烁。
			if (navigateBeforeCreate) clearOwnPendingTransition();
			// Existing-session UI already follows pendingSessionOpen and the history read from its file.
			// Keep Runtime identity out of presentation state until getState can commit the
			// complete session snapshot once. New sessions still need the early identity to
			// enter ChatView and dispatch their first prompt immediately.
			if (!isExistingSessionOpen) commitActiveSession(earlySessionInfo);
			setChatStreamOwner(sessionId);
			markSessionSwitch(isExistingSessionOpen ? "runtime-handle-ready" : "active-session-set");
			if (shouldNavigate && !navigateBeforeCreate && !stageExistingSessionOpen) {
				void navigate({ to: "/" });
				markSessionSwitch("navigation-dispatched");
			}
			let resolvedSessionPath: string;
			try {
				resolvedSessionPath =
					canonicalSessionPath || (await window.astravia.session.getSessionPath(sessionId)) || sessionPath || "";
			} catch (error) {
				failSessionHydration("path", error);
				return;
			}
			if (myOpenToken !== getOpenSessionToken()) {
				finishCancelledOpen();
				return;
			}
			// 标签只落在「对话」项目的会话上（右键菜单也只对这一档开放打标）。
			// 不 await：标注是旁路的用户资产写入，失败不该拖慢或中断会话打开。
			if (!isExistingSessionOpen && isDefaultConversation) {
				void applyActiveTagFilterToNewConversation(resolvedSessionPath).catch((error) => {
					console.error("[useSessionOpener] inherit tag filter failed:", error);
				});
			}
			const cachedKey = resolvedSessionPath;
			if (!canonicalSessionPath && newSessionDraftKey && cachedKey) {
				handOverNewSessionLayout(newSessionDraftKey, { path: cachedKey, cwd: effectiveCwd });
			}
			let subscribed = false;
			// History and the running Turn's replay arrive as one snapshot. The
			// Turn is rebuilt from its events alone, so the snapshot has no gap or overlap.
			const applyAttachSnapshot = (snapshot: DesktopSessionAttachmentSnapshot): void => {
				const revision = nextConversationHistoryRevision();
				const attach = async (): Promise<void> => {
					const store = getDefaultStore();
					const shown = store.get(conversationFeedAtom).items;
					let items: ReturnType<typeof fullHistoryToChat> | typeof shown;
					let historyCursor: HistoryCursor | null = null;
					let deferredPaged = false;
					if (snapshot.historyDeferred && !snapshot.runningTurnId) {
						// 超大旧会话只取最新一页作为规范首屏，更早历史由用户滚到顶部时按页加载。
						// 不能在这里一次把所有页拉完：那等于把整份历史重新装进渲染堆，长会话照样崩。
						try {
							const page = await window.astravia.session.getHistoryPage(sessionId, { limit: HISTORY_PAGE_SIZE });
							if (myOpenToken !== getOpenSessionToken()) {
								releaseFeedWrites(sessionId);
								return;
							}
							const pageItems = fullHistoryToChat(page.items, page.turnSegments);
							// 用规范尾页替换预览占位：预览来自文件尾部片段，可能截在半个回合从
							// 而带着不完整的回复 id；本地未确认发送由 feed.attached 保留。
							startTransition(() => {
								dispatchConversationFeed(
									{
										type: "feed.attached",
										runtimeId: sessionId,
										items: pageItems,
										revision,
									},
									store,
								);
							});
							startHistoryPager(sessionId, page);
							seedHistoryCursor(sessionId, page.cursor);
							markSessionSwitch("session-history-paged");
							releaseFeedWrites(sessionId);
							deferredPaged = true;
						} catch (error) {
							console.warn("[useSessionOpener] first history page failed; falling back to full history", error);
						}
						if (deferredPaged) return;
					}
					if (snapshot.historyDeferred) {
						// 运行中的旧会话需要 attach 快照语义；首屏分页失败也退回一次性拉取。
						const history = await window.astravia.session.getFullHistory(sessionId);
						if (myOpenToken !== getOpenSessionToken()) {
							releaseFeedWrites(sessionId);
							return;
						}
						historyCursor = historyCursorOf(history);
						items = await fullHistoryToChatAsync(history);
					} else if (snapshot.historyUnchanged && previewHistoryCursor && previewCommittedItems) {
						// 主进程确认历史与预览游标一致：整份历史没有再过一次 IPC，直接沿用已提交的完整预览。
						// 不能用当前 feed：它可能混有本地乐观消息，或在完整预览提交前只有尾部片段。
						items = previewCommittedItems;
						historyCursor = previewHistoryCursor;
					} else if (snapshot.historyUnchanged) {
						// 防御：游标未与已提交的完整预览配套时，绝不把当前画面当完整历史，重新取规范历史。
						const history = await window.astravia.session.getFullHistory(sessionId);
						if (myOpenToken !== getOpenSessionToken()) {
							releaseFeedWrites(sessionId);
							return;
						}
						items = await fullHistoryToChatAsync(history);
						historyCursor = historyCursorOf(history);
					} else {
						const history = snapshot.history ?? [];
						historyCursor = historyCursorOf(history);
						// 预览已把同一份完整历史映射过时（会话文件没变），直接复用它，
						// 不再在渲染主线程上把上万条记录映射第二遍。
						const reusable =
							!snapshot.runningTurnId && sessionPath
								? takeReusablePreviewMapping(sessionPath, history)
								: undefined;
						// 没有可复用的预览映射时分片映射，避免上万条记录把渲染主线程按住。
						items = reusable ?? (await fullHistoryToChatAsync(history));
					}
					if (myOpenToken !== getOpenSessionToken()) {
						releaseFeedWrites(sessionId);
						return;
					}
					// 让本轮结束后的历史同步直接走增量，而不是再整份重传一次。
					if (historyCursor) seedHistoryCursor(sessionId, historyCursor);
					markSessionSwitch("session-history-mapped");
					startTransition(() => {
						dispatchConversationFeed(
							{
								type: "feed.attached",
								runtimeId: sessionId,
								items,
								revision,
								...(snapshot.runningTurnId ? { runningTurnId: snapshot.runningTurnId } : {}),
							},
							store,
						);
					});
					// The feed keeps its items when the canonical history equals the preview.
					markSessionSwitch(
						store.get(conversationFeedAtom).items === shown
							? "session-history-commit-skipped-equivalent"
							: "session-history-committed",
					);
					releaseFeedWrites(sessionId);
				};
				const runAttach = (): void => {
					void attach()
						.catch((error: unknown) => {
							console.error("[useSessionOpener] apply attach snapshot failed", error);
						})
						.finally(() => releaseFeedWrites(sessionId));
				};
				// A new session has nothing to map, and a running Turn streams onto this
				// snapshot, so neither waits.
				if (sessionPath === undefined) {
					runAttach();
					return;
				}
				if (snapshot.runningTurnId) {
					// 已有会话的完整历史映射是异步的；重放的事件必须等快照落地后再放行，
					// 否则先到的实时回合会被随后的 feed.attached 当成未落盘内容清掉。
					holdFeedWrites(sessionId);
					runAttach();
					return;
				}
				// An idle session's file history already owns the first screen; mapping the
				// whole history waits for idle time and any events queue behind it in order.
				holdFeedWrites(sessionId);
				perfSendMark("session-history-loaded", interactionId);
				markSessionSwitch("session-history-loaded");
				scheduleHistoryBackfill(() => {
					if (myOpenToken !== getOpenSessionToken()) {
						releaseFeedWrites(sessionId);
						return;
					}
					runAttach();
				});
			};
			const subscribeForPrompt = async (): Promise<boolean> => {
				perfSendMark("session-subscribe-start", interactionId);
				markSessionSwitch("session-subscribe-start");
				let unsubscribeFn: () => void;
				try {
					unsubscribeFn = await window.astravia.session.attach(
						sessionId,
						{
							onSnapshot: applyAttachSnapshot,
							onEvent: createSessionEventHandler(sessionId),
						},
						isExistingSessionOpen ? previewHistoryCursor : null,
						previewDeferredFull ? { deferHistory: true } : undefined,
					);
				} catch (error) {
					failSessionHydration("subscribe", error);
					return false;
				}
				perfSendMark("session-subscribe-end", interactionId);
				markSessionSwitch("session-subscribe-end");

				// 校验令牌：如果 await 期间用户已经切换到下一个 session，本次的
				// subscribe 已经成了孤儿，必须立即释放，不能覆盖后来者的订阅。
				if (myOpenToken !== getOpenSessionToken()) {
					unsubscribeFn();
					finishCancelledOpen();
					return false;
				}
				setCurrentUnsubscribe(unsubscribeFn);
				subscribed = true;
				perfSendMark("open-session-ready", interactionId);
				if (cachedKey) setLastActiveSession({ cwd, sessionPath: cachedKey });
				// 只派发首条 Prompt，绝不等它跑完：session.prompt 的 IPC 要到整轮 turn
				// 结束（或用户暂停）才 resolve。一旦 await，下面的 getState 回填
				// （scenario / activeToolNames / 上下文用量 / 工作模式）和本次过渡的收尾
				// 都会被推迟到本轮流式输出之后——期间 scenario 停在 null，插件页签与输入
				// 栏动作会整体消失，pending 过渡还会挡住本轮内的后续发送。
				try {
					const promptReady = options?.onPromptReady?.(sessionId);
					if (promptReady instanceof Promise) {
						void promptReady.catch((error: unknown) => {
							console.error("[useSessionOpener] prompt-ready callback failed", error);
						});
					}
				} catch (error) {
					console.error("[useSessionOpener] prompt-ready callback failed", error);
				} finally {
					if (navigateBeforeCreate) clearOwnPendingTransition();
				}
				return true;
			};

			// 新会话没有历史需要回放。草稿迁移后先建立事件订阅并立刻派发首条 Prompt；
			// getState、上下文恢复和侧边栏对账都不再位于首条发送的关键路径。
			if (sessionPath === undefined) {
				claimNewSessionInputDraft(cachedKey, newSessionInputDraftKey(cwd));
				if (!(await subscribeForPrompt())) return;
			}

			// Start canonical history and Runtime state together, but only state belongs to
			// readiness. Full-history mapping and presentation are deferred until after the
			// session is interactive; the history read from its file already owns the first screen.
			perfSendMark("session-state-load-start", interactionId);
			markSessionSwitch("session-hydration-start");
			const statePromise = window.astravia.session.getState(sessionId);
			let state: Awaited<typeof statePromise>;
			try {
				state = await statePromise;
			} catch (error) {
				failSessionHydration("state", error);
				return;
			}
			if (myOpenToken !== getOpenSessionToken()) {
				finishCancelledOpen();
				return;
			}

			perfSendMark("session-state-loaded", interactionId);
			markSessionSwitch("session-state-loaded");
			const contextComposition = resolveSessionContextComposition(resolvedSessionPath, state.contextComposition);
			// Fork lineage from session header (parentSession / parentEntryId).
			const parentSessionPath = state.parentSessionPath;
			const parentEntryId = state.parentEntryId;

			// 打开「已有」会话（sessionPath 有值）：真相源为后端会话 settings，把后端模型 pull
			// 到前端镜像，避免用全局 atom 的旧值 push 覆盖本会话（会污染其它会话已选的模型）。
			// 「新建」会话（sessionPath 为 undefined，如欢迎页/快捷面板）：后端刚建出的会话用的是
			// 默认模型，而前端 selectedModel 才是用户刚在欢迎页选好的真相源。此时若 pull 回填会把
			// 用户的选择覆盖成默认模型（显示与本轮实际发送的模型不一致），所以反过来把前端选择
			// push 到后端会话 settings，两端保持一致。
			const backendModelKey = state.model ? `${state.model.provider}/${state.model.id}` : null;
			const recentModelKey =
				sessionPath === undefined ? (selectedModelRef.current ?? backendModelKey) : backendModelKey;
			if (recentModelKey) persistSelectedModel(recentModelKey);
			if (sessionPath === undefined) {
				const desired = selectedModelRef.current;
				if (desired && desired !== backendModelKey && desired !== options?.initialGoalModelKey) {
					void window.astravia.session.updateSettings(sessionId, { modelKey: desired });
				}
			}

			applySessionHydrationState({
				activeToolNames: state.activeToolNames,
				contextUsage: {
					percent: state.contextPercent,
					contextTokens: state.contextTokens ?? null,
					contextWindow: state.contextWindow,
					...(contextComposition ? { composition: contextComposition } : {}),
				},
				executionMode: state.executionMode,
				lastTurnUsage: turnStatsCache.get(cachedKey) ?? null,
				modelSupportsImages: state.model?.input?.includes("image") ?? false,
				scenario: state.scenario,
				...(sessionPath !== undefined && backendModelKey ? { selectedModel: backendModelKey } : {}),
			});

			// The running Turn's messages come from the attach replay; only the busy state is set here.
			if (state.isStreaming) setActiveSessionStreaming(true);

			// 现有会话到这里才一次性发布完整 Runtime identity；新会话若血缘等字段
			// 未变化则复用早期 identity，不制造第二次全局订阅更新。
			{
				const sessionInfo: ActiveSession = {
					cwd: effectiveCwd,
					sessionPath: cachedKey,
					runtimeId: sessionId,
					parentSessionPath,
					parentEntryId,
					...(createResult.agentProfileId ? { agentProfileId: createResult.agentProfileId } : {}),
				};
				commitActiveSession(sessionInfo);
			}

			// 输入草稿按 sessionPath 隔离：打开已有会话装入该会话草稿；
			// 新建会话保留工作集（随即 sendMessage），只把归属从 new:cwd 迁到真实 path。
			if (sessionPath !== undefined) {
				claimExistingSessionInputDraft(cachedKey, sessionPath);
			}

			// 已有会话必须先完成历史/流式草稿恢复，再接入实时事件；新会话已在上方订阅。
			if (!subscribed && !(await subscribeForPrompt())) return;
			markSessionSwitch("session-hydration-committed");
			if (stageExistingSessionOpen) clearOwnPendingTransition();
			if (isExistingSessionOpen) perfSessionSwitchComplete("completed", interactionId);

			// kernel 队列镜像初始化：整体替换、不做消费差分——后台期间被
			// 消费的条目由历史重放呈现，这里只要拿到当前真实队列与 paused 状态。
			void window.astravia.session
				.getQueueState(sessionId)
				.then((state) => {
					if (activeSessionRef.current?.runtimeId !== sessionId) return;
					const queueStore = getDefaultStore();
					queueStore.set(setQueueForSessionAtom, {
						runtimeId: sessionId,
						items: state.entries.map((entry) => ({
							id: entry.id,
							displayText: entry.displayText,
							behavior: entry.behavior,
							kind: entry.kind ?? "message",
							...(entry.messageId ? { messageId: entry.messageId } : {}),
						})),
					});
					queueStore.set(setQueuePausedAtom, { runtimeId: sessionId, paused: state.paused });
				})
				.catch((err) => {
					console.warn("[useSessionManager] getQueueState failed", err);
				});

			// 侧边栏 sessionsMap 挂在「对话」项目根；运行 cwd 可能是 UUID 子目录。
			// 必须归一到 bucket 再 list，否则 fork/打开已有会话后侧栏不出现该条。这里不再
			// 阻塞 openSession：新会话的首条 prompt 只依赖上面的订阅与运行时状态，侧边栏
			// 对账可以在发送之后异步完成。
			const bucketCwd = conversationBucketCwd(effectiveCwd, defaultConversationCwdRef.current);
			// 点的是侧栏里已经在列的会话：这一行就是这份列表渲染出来的，再 list 一趟只会
			// 让主进程重扫一遍会话目录，并让整张侧栏重建行对象。标题与 modifiedAt 的变化由
			// onSessionsChanged 推送，不依赖这次点击。
			const alreadyListed =
				cachedKey !== undefined &&
				(getDefaultStore().get(sessionsMapAtom).get(bucketCwd) ?? []).some((item) => item.path === cachedKey);
			if (!alreadyListed) {
				void loadSessions(bucketCwd)
					.then(() => {
						// 乐观兜底：fork 刚写出的文件若 list 未收录，再插入一次（已有则不动，避免改 modifiedAt 排序）。
						if (!cachedKey) return;
						const listed = getDefaultStore().get(sessionsMapAtom).get(bucketCwd) ?? [];
						if (listed.some((s) => s.path === cachedKey)) return;
						const firstUser = getDefaultStore()
							.get(chatMessagesAtom)
							.find((message) => message.kind === "user");
						const firstMessage =
							(firstUser?.text ?? "").trim().slice(0, 80) || i18n.t("chat:session.emptyMessageLabel");
						ensureLocalSession(bucketCwd, {
							id: sessionId,
							path: cachedKey,
							cwd: effectiveCwd,
							firstMessage,
							modifiedAt: Date.now(),
							parentSessionPath,
							parentEntryId,
						});
					})
					.catch((err) => {
						console.warn("[useSessionManager] background session list refresh failed", err);
					});
			}
		},
		[
			setActiveSession,
			setPendingSessionCreation,
			setPendingSessionOpen,
			setActiveSessionStreaming,
			setIsCompacting,
			setRetryProgress,
			navigate,
			loadSessions,
			ensureLocalSession,
			setLastActiveSession,
			setActiveToolNames,
			setCurrentScenario,
			applySessionHydrationState,
			createSessionEventHandler,
			setInlineFilePreview,
			resetEventBuffers,
			holdFeedWrites,
			releaseFeedWrites,
			seedHistoryCursor,
		],
	);

	openSessionRef.current = openSession;

	return { openSession, openSessionRef, bumpSuggestionToken };
}
