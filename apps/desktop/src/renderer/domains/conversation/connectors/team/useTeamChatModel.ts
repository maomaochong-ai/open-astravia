import type { AgentTeamDocument, TeamSessionListItem } from "@astravia/agent-team";
import type { PromptAttachmentRef, SessionExecutionMode } from "@astravia/runtime-core";
import type { ConversationScenario } from "@astravia-org/plugin-sdk";
import type {
	DesktopTeamSessionSnapshot,
	DesktopTeamSessionStreamEvent,
} from "@preload/api-types/team-conversation-display";
import { useAgentAvatarResolver } from "@shared/agent-teams/agent-avatar";
import { useLocalizedAgentTeamDocument } from "@shared/agent-teams/agent-team-localization";
import { agentDisplayName, teamDisplayName } from "@shared/agent-teams/agent-team-presentation";
import { notifyTeamSessionsChanged } from "@shared/agent-teams/team-session-events";
import { abortConversationAgentMessage } from "@shared/conversation";
import { waitForCommittedPaint } from "@shared/lib/committed-paint";
import {
	deriveAttachments,
	type InputSegment,
	parseInputSegments,
	pathTokenText,
	projectMemberMentionsToTrimmedText,
	type SerializedMemberMention,
	segmentsToText,
	serializeInputSegments,
} from "@shared/lib/input-tokens";
import { persistBase64Images } from "@shared/lib/persist-input-images";
import { prepareLocalAttachments } from "@shared/lib/remote-attachments";
import { pathBasename } from "@shared/lib/utils";
import {
	type ChatConversationItem,
	openSessionFnRef,
	reasoningByModelAtom,
	selectedModelAtom,
	type TeamPendingEdit,
	teamCommandStateAtom,
	teamPendingEditAtom,
} from "@shared/store/atoms";
import { createActivityWorkspace } from "@shared/workspace/activity-workspace";
import { assignWorkspaceAtom, PRIMARY_WORKSPACE_ID, workspaceStateAtom } from "@shared/workspace/workspace-atoms";
import { useAtomValue, useSetAtom } from "jotai";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useTranslation } from "react-i18next";
import { resolveSessionContextComposition } from "../../services/context-composition-cache";
import { rewindForMessageEdit } from "../../services/message-edit";
import {
	createReservedTeamChatSession,
	createTeamChatSession,
	loadTeamChatBootstrap,
	loadTeamChatSession,
	mergeTeamChatBootstrapSessions,
	type TeamChatBootstrap,
	withTeamChatSnapshot,
} from "./team-chat-session-service";
import {
	readTeamAttachments,
	readTeamDrafts,
	readTeamHistory,
	readTeamMemberMentions,
	writeTeamAttachments,
	writeTeamDrafts,
	writeTeamHistory,
	writeTeamMemberMentions,
} from "./team-input-workset";
import { enqueueTeamOutbox, removeTeamOutboxEntry, shouldQueueTeamSend } from "./team-send-queue";
import {
	claimTeamSessionHandoff,
	clearTeamSessionHandoff,
	peekTeamSessionHandoff,
	releaseTeamSessionHandoff,
	type TeamSessionHandoff,
	type TeamSessionSendHandoff,
} from "./team-session-handoff";
import {
	adoptTeamSessionSnapshot,
	placeTeamErrorInTimeline,
	projectTeamConversationTimeline,
	reduceTeamStreamState,
	resolveTeamMembers,
	type TeamAttachmentViewModel,
	type TeamChatActions,
	type TeamChatStatus,
	type TeamChatViewModel,
	type TeamDisplayError,
	type TeamOutboxSend,
	type TeamPendingRequest,
	type TeamStreamState,
	updateScopedTeamDraft,
} from "./teamChatModel";

export function useTeamChatModel(
	teamId: string,
	preferredSessionId?: string,
	memberViewId?: string,
	createNewSession = false,
	/** token 增量推给 React 的最小间隔；0 表示每次都立即发布（测试与极低延迟场景）。 */
	streamFlushMs: number = TEAM_STREAM_FLUSH_MS,
): {
	readonly model: TeamChatViewModel;
	readonly actions: TeamChatActions;
} {
	const { t } = useTranslation(["agent-teams", "chat"]);
	const resolveAvatar = useAgentAvatarResolver();
	const selectedModel = useAtomValue(selectedModelAtom);
	const reasoningByModel = useAtomValue(reasoningByModelAtom);
	const [document, setDocument] = useState<AgentTeamDocument>();
	const [storedSnapshot, setSnapshot] = useState<DesktopTeamSessionSnapshot>();
	const [sessions, setSessions] = useState<readonly TeamSessionListItem[]>([]);
	// Route params change before the loading effect clears the previous snapshot.
	// Never expose a session from the previous route to send or the current view.
	const snapshot =
		storedSnapshot?.session.teamId === teamId &&
		(!preferredSessionId || storedSnapshot.session.id === preferredSessionId)
			? storedSnapshot
			: undefined;
	const session = snapshot?.session;
	const effectiveModelKey = session?.modelSettings?.modelKey ?? selectedModel;
	const effectiveReasoning =
		session?.modelSettings?.reasoning ?? (effectiveModelKey ? reasoningByModel[effectiveModelKey] : undefined);

	const [draftsByTeam, setDraftsByTeamState] = useState<Readonly<Record<string, string>>>(readTeamDrafts);
	const setDraftsByTeam = useCallback(
		(update: (current: Readonly<Record<string, string>>) => Readonly<Record<string, string>>) => {
			setDraftsByTeamState((current) => writeTeamDrafts(update(current)));
		},
		[],
	);
	const [historyByTeam, setHistoryByTeamState] =
		useState<Readonly<Record<string, readonly string[]>>>(readTeamHistory);
	const setHistoryByTeam = useCallback(
		(
			update: (current: Readonly<Record<string, readonly string[]>>) => Readonly<Record<string, readonly string[]>>,
		) => {
			setHistoryByTeamState((current) => writeTeamHistory(update(current)));
		},
		[],
	);
	const [attachmentsByTeam, setAttachmentsByTeamState] =
		useState<Readonly<Record<string, readonly TeamAttachmentViewModel[]>>>(readTeamAttachments);
	const setAttachmentsByTeam = useCallback(
		(
			update: (
				current: Readonly<Record<string, readonly TeamAttachmentViewModel[]>>,
			) => Readonly<Record<string, readonly TeamAttachmentViewModel[]>>,
		) => {
			setAttachmentsByTeamState((current) => writeTeamAttachments(update(current)));
		},
		[],
	);
	const [selectedMemberIds, setSelectedMemberIds] = useState<readonly string[]>([]);
	const [memberMentionsByTeam, setMemberMentionsByTeamState] =
		useState<Readonly<Record<string, readonly SerializedMemberMention[]>>>(readTeamMemberMentions);
	const setMemberMentionsByTeam = useCallback(
		(
			update: (
				current: Readonly<Record<string, readonly SerializedMemberMention[]>>,
			) => Readonly<Record<string, readonly SerializedMemberMention[]>>,
		) => {
			setMemberMentionsByTeamState((current) => writeTeamMemberMentions(update(current)));
		},
		[],
	);
	const [failedMemberIds, setFailedMemberIds] = useState<ReadonlySet<string>>(() => new Set());
	const [pending, setPending] = useState<TeamPendingRequest>();
	const [modelRequestedIds, setModelRequestedIds] = useState<ReadonlySet<string>>(() => new Set());
	const [streams, setStreams] = useState<TeamStreamState>({});
	const [status, setStatus] = useState<TeamChatStatus>("loading");
	const [, startTeamTransition] = useTransition();
	const [error, setError] = useState<TeamDisplayError>();
	const [contextUsages, setContextUsages] = useState<
		Readonly<Record<string, NonNullable<TeamChatViewModel["contextUsage"]>>>
	>({});
	const [compactingByRuntime, setCompactingByRuntime] = useState<Readonly<Record<string, boolean>>>({});
	const sessionRef = useRef(session);
	sessionRef.current = session;
	const snapshotRef = useRef(snapshot);
	snapshotRef.current = snapshot;
	const loadedSessionRef = useRef<{ readonly teamId: string; readonly sessionId: string } | undefined>(undefined);
	// 当前这份团队文档与会话列表已经在本页了。同团队换会话时把它们交给
	// loadTeamChatSession，免得每次点侧栏都重新拉整份团队文档与 ownership catalog。
	const teamBootstrapRef = useRef<TeamChatBootstrap | undefined>(undefined);
	useEffect(() => {
		teamBootstrapRef.current =
			document && sessions.length > 0 && loadedSessionRef.current?.teamId === teamId
				? { document, sessions }
				: undefined;
	}, [document, sessions, teamId]);
	const sessionCreationRef = useRef<Promise<Awaited<ReturnType<typeof createTeamChatSession>>> | undefined>(undefined);
	const cancelledRequests = useRef(new Set<string>());
	// A steer request is allowed while another request is still settling. Keep
	// every request identity so an earlier completion cannot clear the newer
	// request's pending state or flip the composer back to ready prematurely.
	const inFlightRequestIds = useRef(new Set<string>());
	const pendingRef = useRef<TeamPendingRequest | undefined>(undefined);
	// 团队自己的发送队列：与普通会话一致，忙碌时的消息进这里，等空闲了按序发出。
	// 不存在团队会话文档里（普通会话的 kernel 队列同样只活在内存里）。
	const [outbox, setOutbox] = useState<readonly TeamOutboxSend[]>([]);
	const outboxRef = useRef<readonly TeamOutboxSend[]>([]);
	outboxRef.current = outbox;
	const streamsRef = useRef<TeamStreamState>({});
	pendingRef.current = pending;
	const setTeamPendingEdit = useSetAtom(teamPendingEditAtom);
	const setTeamCommandState = useSetAtom(teamCommandStateAtom);
	const teamPendingEditRef = useRef<TeamPendingEdit | null>(null);
	const abortRef = useRef<() => Promise<void>>(async () => undefined);
	const [pendingEdit, setPendingEditState] = useState<TeamPendingEdit | null>(null);
	const applyPendingEdit = useCallback(
		(next: TeamPendingEdit | null) => {
			teamPendingEditRef.current = next;
			setPendingEditState(next);
			setTeamPendingEdit((current) => (current === next ? current : next));
		},
		[setTeamPendingEdit],
	);
	const routeHandoff = preferredSessionId ? peekTeamSessionHandoff(preferredSessionId) : undefined;
	// 发往会话创建的是原始文档；本地化后的只用于渲染。
	const handoffDocument = routeHandoff?.document ?? document;
	const displayDocument = useLocalizedAgentTeamDocument(handoffDocument);
	const draftScope = session?.id ?? preferredSessionId ?? teamId;
	const draft = draftsByTeam[draftScope] ?? "";
	const draftRef = useRef(draft);
	draftRef.current = draft;
	const history = historyByTeam[draftScope] ?? [];
	const attachments = attachmentsByTeam[draftScope] ?? [];
	const memberMentions = memberMentionsByTeam[draftScope] ?? [];
	const updateDraft = useCallback(
		(update: string | ((current: string) => string)) => {
			setDraftsByTeam((current) => updateScopedTeamDraft(current, draftScope, update));
		},
		[draftScope, setDraftsByTeam],
	);
	const updateAttachments = useCallback(
		(update: (current: readonly TeamAttachmentViewModel[]) => readonly TeamAttachmentViewModel[]) => {
			setAttachmentsByTeam((current) => ({
				...current,
				[draftScope]: update(current[draftScope] ?? []),
			}));
		},
		[draftScope, setAttachmentsByTeam],
	);
	const setDraft = useCallback(
		(next: string, segments?: readonly InputSegment[]) => {
			draftRef.current = next;
			updateDraft(next);
			const activeSegments = segments ?? parseInputSegments(next).segments;
			const serialized = segments
				? serializeInputSegments(segments)
				: { text: next, memberMentions: [], tokens: [] };
			setMemberMentionsByTeam((current) => ({ ...current, [draftScope]: serialized.memberMentions }));
			const nextMemberIds = [...new Set(serialized.memberMentions.map((mention) => mention.participantId))];
			setSelectedMemberIds((current) => (sameStrings(current, nextMemberIds) ? current : nextMemberIds));
			const derived = deriveAttachments(activeSegments).map((attachment) => ({
				path: attachment.path,
				name: pathBasename(attachment.path),
				kind: attachment.kind === "image" ? ("image" as const) : ("file" as const),
			}));
			updateAttachments(() => derived);
		},
		[draftScope, updateAttachments, updateDraft, setMemberMentionsByTeam],
	);

	/** 历史被改写后从主进程重拉一份快照：团队时间线只认快照里的协调会话。 */
	const reloadSnapshot = useCallback(async () => {
		const current = sessionRef.current;
		if (!current) return;
		const next = await window.astravia.agentTeams.getSession(current.id);
		snapshotRef.current = next;
		setSnapshot(next);
		setSessions((sessions) => withTeamChatSnapshot(sessions, next));
	}, []);
	const beginEdit = useCallback(
		(input: {
			readonly entryId: string;
			readonly mode: "replace" | "branch";
			readonly text: string;
			readonly attachments: readonly { readonly kind: "file" | "directory" | "image"; readonly path: string }[];
		}) => {
			const current = sessionRef.current;
			if (!current) return;
			// 与普通会话一致：点编辑只把内容装回输入框，历史改写留到发送时。
			applyPendingEdit({ sessionId: current.id, entryId: input.entryId, mode: input.mode });
			setDraft(input.text);
			updateAttachments(() =>
				input.attachments.map((attachment) => ({
					path: attachment.path,
					name: pathBasename(attachment.path),
					kind: attachment.kind === "image" ? ("image" as const) : ("file" as const),
				})),
			);
		},
		[applyPendingEdit, setDraft, updateAttachments],
	);
	const cancelEdit = useCallback(() => applyPendingEdit(null), [applyPendingEdit]);
	const deleteMessage = useCallback(
		async (entryId: string) => {
			const current = sessionRef.current;
			const runtimeSessionId = current?.coordinationRuntime?.sessionId;
			if (!current || !runtimeSessionId) return;
			try {
				if (pendingRef.current || inFlightRequestIds.current.size > 0) await abortRef.current();
				await window.astravia.session.deleteMessage(runtimeSessionId, entryId);
				if (teamPendingEditRef.current?.entryId === entryId) applyPendingEdit(null);
				await reloadSnapshot();
			} catch (cause) {
				setError({ message: errorMessage(cause) });
			}
		},
		[applyPendingEdit, reloadSnapshot],
	);
	const forkAtMessage = useCallback(async (entryId: string) => {
		const current = sessionRef.current;
		const runtimeSessionId = current?.coordinationRuntime?.sessionId;
		if (!current || !runtimeSessionId) return;
		try {
			if (pendingRef.current || inFlightRequestIds.current.size > 0) await abortRef.current();
			const { path } = await window.astravia.session.forkSession(runtimeSessionId, entryId);
			await openSessionFnRef.current?.(current.cwd, path);
		} catch (cause) {
			setError({ message: errorMessage(cause) });
		}
	}, []);

	const team = useMemo(
		() => displayDocument?.teams.find((candidate) => candidate.id === teamId),
		[displayDocument, teamId],
	);
	const applyLoadedSession = useCallback(
		(loaded: Awaited<ReturnType<typeof loadTeamChatSession>>) => {
			loadedSessionRef.current = { teamId, sessionId: loaded.snapshot.session.id };
			if (loaded.document) setDocument(loaded.document);
			snapshotRef.current = loaded.snapshot;
			setSnapshot(loaded.snapshot);
			setContextUsages(readSnapshotContextUsages(loaded.snapshot));
			setSessions(loaded.sessions);
			setStatus(snapshotHasRunningWork(loaded.snapshot) ? "streaming" : "ready");
		},
		[teamId],
	);
	const applyBootstrap = useCallback(
		(bootstrap: Awaited<ReturnType<typeof loadTeamChatBootstrap>>) => {
			startTeamTransition(() => {
				setDocument(bootstrap.document);
				const current = snapshotRef.current;
				const fromSnapshot =
					current?.session.teamId === teamId
						? withTeamChatSnapshot(bootstrap.sessions, current)
						: bootstrap.sessions;
				const activeSessionId =
					loadedSessionRef.current?.teamId === teamId ? loadedSessionRef.current.sessionId : undefined;
				setSessions((existing) => mergeTeamChatBootstrapSessions(fromSnapshot, existing, activeSessionId));
			});
		},
		[teamId],
	);

	useEffect(() => {
		let cancelled = false;
		const loaded = loadedSessionRef.current;
		const handoff = preferredSessionId ? peekTeamSessionHandoff(preferredSessionId) : undefined;
		if (
			!handoff &&
			!createNewSession &&
			loaded?.teamId === teamId &&
			(!preferredSessionId || loaded.sessionId === preferredSessionId)
		)
			return;
		setStatus("loading");
		setError(undefined);
		setSnapshot(undefined);
		streamsRef.current = {};
		setStreams({});
		// StrictMode replays setup after the handoff send has acquired this state.
		// Keep that request alive until send settles; clearing it here makes the
		// feed empty when session creation releases the first-paint handoff.
		if (!handoff) {
			inFlightRequestIds.current.clear();
			pendingRef.current = undefined;
			setPending(undefined);
		}
		setSelectedMemberIds([]);
		setFailedMemberIds(new Set());
		setContextUsages({});
		setCompactingByRuntime({});
		void (async () => {
			try {
				if (createNewSession) {
					await waitForCommittedPaint();
					if (cancelled) return;
					const creation = createTeamChatSession(teamId);
					sessionCreationRef.current = creation;
					try {
						void loadTeamChatBootstrap(teamId)
							.then((bootstrap) => {
								if (cancelled) return;
								applyBootstrap(bootstrap);
							})
							.catch((cause: unknown) => {
								console.warn("[agent-team] deferred Team bootstrap failed", {
									teamId,
									error: errorMessage(cause),
								});
							});
						const created = await creation;
						if (cancelled) return;
						applyLoadedSession(created);
						notifyTeamSessionsChanged(teamId);
					} finally {
						if (sessionCreationRef.current === creation) sessionCreationRef.current = undefined;
					}
					return;
				}
				if (handoff) {
					if (handoff.document) setDocument(handoff.document);
					setSessions([]);
					setStatus("sending");
					await waitForCommittedPaint();
					if (cancelled) return;
					console.info("[agent-team] new-session bootstrap started", {
						teamSessionId: handoff.sessionId,
						requestId: handoff.requestId,
						fromNewSessionElapsedMs: Date.now() - handoff.timestamp,
					});
					void loadTeamChatBootstrap(teamId)
						.then((bootstrap) => {
							if (cancelled) return;
							console.info("[agent-team] new-session bootstrap completed", {
								teamSessionId: handoff.sessionId,
								requestId: handoff.requestId,
								fromNewSessionElapsedMs: Date.now() - handoff.timestamp,
							});
							applyBootstrap(bootstrap);
						})
						.catch((cause: unknown) => {
							if (!cancelled) setError({ message: errorMessage(cause) });
						});
					return;
				}
				const opened = await loadTeamChatSession(teamId, preferredSessionId, teamBootstrapRef.current);
				if (cancelled) return;
				applyLoadedSession(opened);
			} catch (cause) {
				if (cancelled) return;
				setError({ message: errorMessage(cause) });
				setStatus("error");
			}
		})();
		return () => {
			cancelled = true;
			sessionCreationRef.current = undefined;
		};
	}, [teamId, preferredSessionId, createNewSession, applyBootstrap, applyLoadedSession]);

	const openSession = useCallback(
		async (sessionId: string) => {
			if (sessionId === session?.id || pendingRef.current) return;
			setStatus("loading");
			setError(undefined);
			try {
				applyLoadedSession(await loadTeamChatSession(teamId, sessionId, teamBootstrapRef.current));
			} catch (cause) {
				setError({ message: errorMessage(cause) });
				setStatus("error");
			}
		},
		[applyLoadedSession, session?.id, teamId],
	);
	const desktopWorkspace = useAtomValue(workspaceStateAtom);
	const assignWorkspace = useSetAtom(assignWorkspaceAtom);
	const placeInCurrentWorkspace = useCallback(
		(sessionId: string) => {
			if (desktopWorkspace.activeId === PRIMARY_WORKSPACE_ID) return;
			assignWorkspace({ items: [{ id: sessionId, kind: "teamSession" as const }] });
		},
		[assignWorkspace, desktopWorkspace.activeId],
	);

	const createSession = useCallback(async () => {
		if (pendingRef.current || sessionCreationRef.current) return undefined;
		setStatus("loading");
		setError(undefined);
		const creation = createTeamChatSession(teamId, document, sessions);
		sessionCreationRef.current = creation;
		try {
			const loaded = await creation;
			applyLoadedSession(loaded);
			// 新建的团队会话记进当前分组：否则在分组里开完立刻从列表消失。
			placeInCurrentWorkspace(loaded.snapshot.session.id);
			notifyTeamSessionsChanged(teamId);
			return loaded.snapshot.session.id;
		} catch (cause) {
			setError({ message: errorMessage(cause) });
			setStatus("error");
			return undefined;
		} finally {
			if (sessionCreationRef.current === creation) sessionCreationRef.current = undefined;
		}
	}, [applyLoadedSession, document, placeInCurrentWorkspace, sessions, teamId]);
	const updateModelSettings = useCallback(
		async (modelKey: string, reasoning?: string) => {
			if (!session) return;
			setError(undefined);
			try {
				const next = await window.astravia.agentTeams.updateModelSettings(session.id, {
					modelKey,
					...(reasoning ? { reasoning } : {}),
				});
				// 流事件的陈旧判定读 ref；换了模型必须在下一帧之前就写进去，
				// 否则在途事件会拿旧快照比一遍，把刚换的模型判定成「更新」并覆盖掉。
				snapshotRef.current = next;
				setSnapshot(next);
			} catch (cause) {
				setError({ message: errorMessage(cause) });
				throw cause;
			}
		},
		[session],
	);
	const selectModel = useCallback(
		(modelKey: string, defaultReasoning?: string) =>
			updateModelSettings(modelKey, reasoningByModel[modelKey] ?? defaultReasoning),
		[reasoningByModel, updateModelSettings],
	);
	const selectReasoning = useCallback(
		(reasoning: string) =>
			effectiveModelKey ? updateModelSettings(effectiveModelKey, reasoning) : Promise.resolve(),
		[effectiveModelKey, updateModelSettings],
	);
	useEffect(() => {
		if (!session || session.modelSettings || !selectedModel) return;
		void updateModelSettings(selectedModel, reasoningByModel[selectedModel]).catch(() => undefined);
	}, [reasoningByModel, selectedModel, session, updateModelSettings]);

	useEffect(() => {
		if (!session?.id) return;
		let mounted = true;
		let unsubscribe: (() => void) | undefined;
		// Token 增量立刻写进 ref，但每秒最多推给 React 十次（与单专家会话一致）：第一个增量
		// 立即发布（lastStreamsFlushAt 初值为 -Infinity，wait 必 <= 0），让回复不延迟出现；
		// 其余事件（回合状态、工具结果）一律立刻发布。
		let streamsFlushTimer: number | undefined;
		let lastStreamsFlushAt = Number.NEGATIVE_INFINITY;
		const flushStreams = (): void => {
			if (streamsFlushTimer !== undefined) {
				window.clearTimeout(streamsFlushTimer);
				streamsFlushTimer = undefined;
			}
			lastStreamsFlushAt = performance.now();
			setStreams(streamsRef.current);
		};
		const throttleStreamsFlush = (): void => {
			if (streamsFlushTimer !== undefined) return;
			const wait = lastStreamsFlushAt + streamFlushMs - performance.now();
			if (wait <= 0) flushStreams();
			else streamsFlushTimer = window.setTimeout(flushStreams, wait);
		};
		const subscription = window.astravia.agentTeams.subscribe(session.id, (event) => {
			const eventSessionId =
				event.type === "session-snapshot" || event.type === "session-updated"
					? event.teamSessionId
					: event.conversationId;
			if (!mounted || eventSessionId !== session.id) return;
			if (event.type === "desktop.team-model-request-started") {
				console.info("[agent-team] model request event received", {
					teamSessionId: session.id,
					requestId: event.requestId,
					eventDeliveryMs: Date.now() - event.timestamp,
				});
				setModelRequestedIds((current) =>
					current.has(event.requestId) ? current : new Set([...current, event.requestId]),
				);
			}
			// session-updated 用快照的 messages 把已落盘的 turn 从流里裁掉。这个裁剪
			// 必须和快照的采纳同进同退：快照因版本过旧被拒时若照裁不误，这条回复就从
			// 流和快照两边同时消失（页面重进才恢复）。
			// 只拦裁剪。session-snapshot 是用 activeMessageEvents 重建在跑的回合——
			// 那是流式首帧，跳过它会让正在进行的回合直到下一个事件才显形。
			let staleUpdatePrune = false;
			if (event.type === "session-snapshot" || event.type === "session-updated") {
				const current = snapshotRef.current;
				const adopted = adoptTeamSessionSnapshot(current, event.snapshot);
				staleUpdatePrune = !adopted && event.type === "session-updated";
				setContextUsages((cur) => ({ ...cur, ...readSnapshotContextUsages(event.snapshot) }));
				if (adopted) {
					const titleChanged = adopted.session.title !== current?.session.title;
					snapshotRef.current = adopted;
					setSnapshot(adopted);
					if (titleChanged) {
						setSessions((current) => withTeamChatSnapshot(current, adopted));
						notifyTeamSessionsChanged(teamId);
					}
				}
			}
			if (event.type === "desktop.team-context-usage") {
				const currentSession = sessionRef.current;
				if (!currentSession) return;
				setContextUsages((current) => ({
					...current,
					[event.runtimeSessionId]: resolveTeamContextUsage(
						currentSession,
						event.runtimeSessionId,
						event.contextUsage,
					),
				}));
				if (event.isCompacting !== undefined) {
					setCompactingByRuntime((current) => ({
						...current,
						[event.runtimeSessionId]: event.isCompacting ?? false,
					}));
				}
			}
			if (event.type === "conversation.agent-message-event") {
				setFailedMemberIds((current) => {
					if (!current.has(event.author.id)) return current;
					const next = new Set(current);
					next.delete(event.author.id);
					return next;
				});
			} else if (event.type === "conversation.agent-message-discard" && event.reason === "failed") {
				setFailedMemberIds((current) => {
					if (current.has(event.author.id)) return current;
					return new Set([...current, event.author.id]);
				});
			}
			const nextStreams = staleUpdatePrune ? streamsRef.current : reduceTeamStreamState(streamsRef.current, event);
			streamsRef.current = nextStreams;
			if (isTeamStreamDelta(event)) throttleStreamsFlush();
			else flushStreams();
			const hasRunningTurn = Object.values(nextStreams).some((turn) => turn.message.phase === "streaming");
			if (
				event.type === "conversation.agent-message-event" ||
				event.type === "desktop.team-tool-execution" ||
				event.type === "conversation.tool-execution" ||
				hasRunningTurn ||
				snapshotHasRunningWork(snapshotRef.current)
			) {
				setStatus("streaming");
			} else if (event.type === "session-snapshot" || event.type === "session-updated") {
				setStatus(pendingRef.current ? "sending" : "ready");
			} else if (event.type === "conversation.agent-message-discard") {
				if (event.reason === "failed") {
					setError({ message: event.error ?? t("chat.failed"), turnId: event.turnId, authorId: event.author.id });
					setStatus("error");
				} else if (event.reason === "aborted") {
					setStatus("ready");
				} else if (!Object.values(nextStreams).some((turn) => turn.message.phase === "streaming")) {
					setStatus("ready");
				}
			}
		});
		void subscription
			.then((cancel) => {
				if (mounted) unsubscribe = cancel;
				else cancel();
			})
			.catch((cause: unknown) => {
				if (!mounted) return;
				setError({ message: errorMessage(cause) });
				setStatus("error");
			});
		return () => {
			mounted = false;
			if (streamsFlushTimer !== undefined) window.clearTimeout(streamsFlushTimer);
			unsubscribe?.();
		};
	}, [session?.id, t, teamId, streamFlushMs]);
	const setExecutionMode = useCallback(
		async (mode: SessionExecutionMode) => {
			if (!session) return;
			try {
				const next = await window.astravia.agentTeams.setExecutionMode(session.id, mode);
				setSnapshot(next);
			} catch (cause) {
				setError({ message: errorMessage(cause) });
				throw cause;
			}
		},
		[session],
	);
	const memberRuntimeIds = useMemo(
		() =>
			session
				? Object.fromEntries(
						Object.entries(session.memberRuntime).map(([memberId, runtime]) => [memberId, runtime.sessionId]),
					)
				: {},
		[session],
	);
	const activeContextRuntimeId = useMemo(() => {
		const selected = selectedMemberIds[0];
		return memberRuntimeIds[selected] ?? memberRuntimeIds[session?.leaderMemberId ?? ""];
	}, [memberRuntimeIds, selectedMemberIds, session?.leaderMemberId]);
	const contextUsage = useMemo(() => {
		const leaderRuntimeId = memberRuntimeIds[session?.leaderMemberId ?? ""];
		const candidates = [activeContextRuntimeId, leaderRuntimeId, ...Object.values(memberRuntimeIds)].filter(
			(runtimeId, index, all): runtimeId is string => Boolean(runtimeId) && all.indexOf(runtimeId) === index,
		);
		for (const runtimeId of candidates) {
			const usage = contextUsages[runtimeId];
			if (usage) return usage;
		}
		return null;
	}, [activeContextRuntimeId, contextUsages, memberRuntimeIds, session?.leaderMemberId]);
	const isCompacting = useMemo(() => {
		if (activeContextRuntimeId && compactingByRuntime[activeContextRuntimeId] !== undefined) {
			return compactingByRuntime[activeContextRuntimeId] === true;
		}
		const leaderRuntimeId = memberRuntimeIds[session?.leaderMemberId ?? ""];
		return leaderRuntimeId ? compactingByRuntime[leaderRuntimeId] === true : false;
	}, [activeContextRuntimeId, compactingByRuntime, memberRuntimeIds, session?.leaderMemberId]);

	// 性能：`streams` 每个 token 增量都会换新对象。直接把它放进 members 的依赖会让
	// 成员胶囊条与输入框（它们读 members）在每次流式刷新时重建——团队会话里这能达到
	// 每秒十次。真正影响成员展示的只有「谁正在工作」这个集合，所以把依赖收敛成它的
	// 稳定签名，流式正文变化不再冒泡到成员列表。
	const workingAuthorsKey = useMemo(() => {
		const authors = new Set<string>();
		for (const turn of Object.values(streams)) {
			if (turn.message.phase === "streaming") authors.add(turn.message.authorId);
		}
		return [...authors].sort().join("\u0000");
	}, [streams]);
	const durableWorkingKey = (snapshot?.display?.workingMemberIds ?? []).join("\u0000");
	// biome-ignore lint/correctness/useExhaustiveDependencies: streams 只通过 workingAuthorsKey 参与，避免每个 token 重建成员
	const members = useMemo(
		() =>
			resolveTeamMembers(
				displayDocument,
				team,
				selectedMemberIds,
				// 只把仍在 streaming 的行交给解析器，其余信息由签名已经覆盖。
				Object.fromEntries(Object.entries(streams).filter(([, turn]) => turn.message.phase === "streaming")),
				(profileId, fallbackHandle) => {
					const profile = displayDocument?.agents.find((candidate) => candidate.id === profileId);
					return profile ? agentDisplayName(profile, t) : fallbackHandle;
				},
				failedMemberIds,
				durableWorkingKey ? durableWorkingKey.split("\u0000") : [],
				resolveAvatar,
			),
		[
			displayDocument,
			failedMemberIds,
			resolveAvatar,
			selectedMemberIds,
			durableWorkingKey,
			workingAuthorsKey,
			t,
			team,
		],
	);
	const stagedPending = useMemo(
		() => (routeHandoff ? pendingRequestFromHandoff(routeHandoff, team?.leaderMemberId ?? "leader") : undefined),
		[routeHandoff, team?.leaderMemberId],
	);
	const visiblePending = pending ?? stagedPending;
	const pendingHasVisibleStream = visiblePending
		? Object.values(streams).some(
				(turn) => turn.message.turnId === visiblePending.requestId && turn.message.phase === "streaming",
			)
		: false;
	const pendingLabel =
		visiblePending && !pendingHasVisibleStream
			? t(modelRequestedIds.has(visiblePending.requestId) ? "chat.waitingModel" : "chat.teamLoading")
			: undefined;
	// 上一次的投影结果：行内容未变时沿用旧对象，成员回复时只重绘真正变了的那几行。
	const previousFeedRef = useRef<readonly ChatConversationItem[]>([]);
	const feedItems = useMemo(() => {
		const items = placeTeamErrorInTimeline(
			projectTeamConversationTimeline({
				snapshot,
				pending: visiblePending,
				streams,
				members,
				labels: {
					delegation: (from, to) => t("chat.delegation", { from, to }),
					unknownMember: t("chat.member"),
				},
				memberId: memberViewId,
				previousTimeline: previousFeedRef.current,
			}),
			error,
			session?.leaderMemberId ?? team?.leaderMemberId ?? "leader",
		);
		previousFeedRef.current = items;
		return items;
	}, [
		error,
		memberViewId,
		members,
		session?.leaderMemberId,
		snapshot,
		streams,
		t,
		team?.leaderMemberId,
		visiblePending,
	]);

	const addAttachments = useCallback(
		(additions: readonly TeamAttachmentViewModel[]) => {
			const existingPaths = new Set(deriveAttachments(parseInputSegments(draft).segments).map((item) => item.path));
			const newTokens = additions
				.filter((attachment) => !existingPaths.has(attachment.path))
				.map((attachment) => pathTokenText(attachment.path));
			updateAttachments((current) => mergeAttachments(current, additions));
			if (newTokens.length > 0)
				updateDraft((current) => [current.trimEnd(), ...newTokens].filter(Boolean).join(" "));
		},
		[draft, updateAttachments, updateDraft],
	);
	const selectFiles = useCallback(async () => {
		if (!session && !createNewSession && !preferredSessionId) return;
		const paths = await window.astravia.dialog.selectFiles(session?.cwd || undefined);
		addAttachments(
			await prepareLocalAttachments(paths.map(toFileAttachment), { cwd: session?.cwd, sessionId: session?.id }),
		);
	}, [addAttachments, createNewSession, preferredSessionId, session]);
	const selectImages = useCallback(async () => {
		if (!session && !createNewSession && !preferredSessionId) return;
		const selected = await window.astravia.dialog.selectImages();
		const paths = await persistBase64Images(selected, session?.id ?? null, "image-dialog");
		addAttachments(paths.map(toImageAttachment));
	}, [addAttachments, createNewSession, preferredSessionId, session]);
	const removeAttachment = useCallback(
		(path: string) => {
			updateAttachments((current) => current.filter((attachment) => attachment.path !== path));
			updateDraft((current) =>
				segmentsToText(
					parseInputSegments(current).segments.filter(
						(segment) => !((segment.kind === "file" || segment.kind === "image") && segment.path === path),
					),
				),
			);
		},
		[updateAttachments, updateDraft],
	);

	const send = useCallback(
		async (
			handoffOrBehavior?: TeamSessionSendHandoff | "steer" | "followUp",
			explicitBehavior?: "steer" | "followUp",
			/** 排队出队时传入的那一条：与 handoff 同形，但不再是「新会话交接」。 */
			override?: TeamOutboxSend,
		) => {
			const handoff = typeof handoffOrBehavior === "string" ? undefined : handoffOrBehavior;
			const streamingBehavior = typeof handoffOrBehavior === "string" ? handoffOrBehavior : explicitBehavior;
			const activeHandoff =
				handoff ?? (!session && preferredSessionId ? claimTeamSessionHandoff(preferredSessionId) : undefined);
			const draftText = (override?.text ?? activeHandoff?.text ?? draft).trim();
			// 出队的那一条带自己的附件：只看得见当前草稿的附件数，会把「只有图片的排队消息」
			// 当成空输入丢掉。
			const availableAttachmentCount = override
				? override.promptAttachments.length
				: (activeHandoff?.attachments.length ?? attachments.length);
			const attempt = {
				teamId,
				teamSessionId: session?.id,
				draftLength: draftText.length,
				attachmentCount: availableAttachmentCount,
				pendingRequestId: pendingRef.current?.requestId,
			};
			console.info("[agent-team] send attempted", attempt);
			// 上一轮还没时也要能发出去，并且和普通会话一样**先进队列**：以前这里直接调
			// IPC 以 followUp 发出，看起来就是「没排队、直接发出去」，抽屉里也永远空。
			const shouldQueue =
				!override &&
				shouldQueueTeamSend({
					status,
					hasInFlightSend: inFlightRequestIds.current.size > 0,
					...(streamingBehavior ? { behavior: streamingBehavior } : {}),
					hasSession: Boolean(session || createNewSession || preferredSessionId),
				});
			if ((!session && !createNewSession && !activeHandoff) || (!draftText && availableAttachmentCount === 0)) {
				console.info("[agent-team] send ignored", {
					...attempt,
					reason: !session && !createNewSession && !activeHandoff ? "session-unavailable" : "empty-input",
				});
				return;
			}
			const text = draftText;
			const requestId = override?.requestId ?? activeHandoff?.requestId ?? crypto.randomUUID();
			const sentAttachments = override
				? override.attachments
				: activeHandoff
					? activeHandoff.attachments.map((attachment) => ({
							path: attachment.path,
							name: pathBasename(attachment.path),
							kind: attachment.kind === "image" ? ("image" as const) : ("file" as const),
						}))
					: attachments;
			const sentMemberMentions = override
				? override.memberMentions
				: projectMemberMentionsToTrimmedText(
						activeHandoff?.text ?? draft,
						text,
						activeHandoff?.memberMentions ?? memberMentions,
					);
			const targetMemberIds = [...new Set(sentMemberMentions.map((mention) => mention.participantId))];
			const promptAttachments = override
				? override.promptAttachments
				: (activeHandoff?.attachments ?? attachments.map(toPromptAttachment));
			const requestModelKey = override?.modelKey ?? activeHandoff?.modelKey ?? effectiveModelKey;
			const requestReasoning = override?.reasoning ?? activeHandoff?.reasoning ?? effectiveReasoning;
			const nextPending = {
				requestId,
				text,
				displayText: draftText,
				attachments: promptAttachments,
				targetMemberIds,
				memberMentions: sentMemberMentions,
				leaderMemberId: session?.leaderMemberId ?? team?.leaderMemberId ?? "leader",
				timestamp: activeHandoff?.timestamp ?? Date.now(),
			};
			if (shouldQueue) {
				// 与普通会话同一个语义：忙碌时这条消息进队列（抽屉里看得到、可立即发送、可
				// 撤回到输入框），而不是开一轮新的团队请求。
				setOutbox((current) =>
					enqueueTeamOutbox(current, {
						requestId,
						scope: draftScope,
						text,
						displayText: draftText,
						attachments: sentAttachments,
						promptAttachments,
						memberMentions: sentMemberMentions,
						targetMemberIds,
						...(requestModelKey ? { modelKey: requestModelKey } : {}),
						...(requestReasoning ? { reasoning: requestReasoning } : {}),
					}),
				);
				updateDraft("");
				draftRef.current = "";
				setMemberMentionsByTeam((current) => ({ ...current, [draftScope]: [] }));
				updateAttachments(() => []);
				return;
			}
			pendingRef.current = nextPending;
			inFlightRequestIds.current.add(requestId);
			setModelRequestedIds((current) => {
				if (!current.has(requestId)) return current;
				const next = new Set(current);
				next.delete(requestId);
				return next;
			});
			setPending(nextPending);
			setStatus("sending");
			setError(undefined);
			setFailedMemberIds(new Set());
			// A stopped turn may have only a pre-tool record in public history. Its
			// tool end is display-only stream evidence, so keep that terminal overlay
			// across the next send; otherwise the historical block falls back to the
			// persisted toolUse record and falsely appears to be running again.
			const activeStreams = Object.fromEntries(
				Object.entries(streamsRef.current).filter(
					([, turn]) =>
						turn.message.phase === "streaming" ||
						turn.message.blocks.some((block) => block.type === "tool_call" && block.status !== "pending"),
				),
			);
			streamsRef.current = activeStreams;
			setStreams(activeStreams);
			updateDraft("");
			draftRef.current = "";
			setMemberMentionsByTeam((current) => ({ ...current, [draftScope]: [] }));
			setSelectedMemberIds([]);
			updateAttachments(() => []);
			const startedAt = Date.now();
			console.info("[agent-team] send flow started", {
				teamId,
				teamSessionId: session?.id,
				requestId,
				targetMemberCount: targetMemberIds.length,
				attachmentCount: promptAttachments.length,
				modelKey: requestModelKey,
				reasoning: requestReasoning,
				...(activeHandoff ? { fromNewSessionElapsedMs: startedAt - activeHandoff.timestamp } : {}),
			});
			let activeSessionId = session?.id;
			try {
				if (activeHandoff) await waitForCommittedPaint();
				let loaded = session
					? undefined
					: activeHandoff
						? await createReservedTeamChatSession({
								teamId,
								sessionId: activeHandoff.sessionId,
								executionMode: activeHandoff.executionMode,
								document: handoffDocument,
								...(activeHandoff.workspace ? { workspace: activeHandoff.workspace } : {}),
							})
						: await (() => {
								const existing = sessionCreationRef.current;
								if (existing) return existing;
								const creation = createTeamChatSession(teamId, document, sessions);
								sessionCreationRef.current = creation;
								void creation.then(
									() => {
										if (sessionCreationRef.current === creation) sessionCreationRef.current = undefined;
									},
									() => {
										if (sessionCreationRef.current === creation) sessionCreationRef.current = undefined;
									},
								);
								return creation;
							})();
				// 新会话页的模型选择只随 handoff 传过来，不写全局偏好。必须在快照提交前把它
				// 落进会话：否则“未配置会话取全局默认”的兜底会写入可能已失效的全局模型，而
				// 委派任务不带 modelKey、只认 session.modelSettings。
				if (activeHandoff?.modelKey && loaded && !loaded.snapshot.session.modelSettings) {
					const snapshot = await window.astravia.agentTeams.updateModelSettings(loaded.snapshot.session.id, {
						modelKey: activeHandoff.modelKey,
						...(activeHandoff.reasoning ? { reasoning: activeHandoff.reasoning } : {}),
					});
					loaded = { ...loaded, snapshot };
				}
				const readySession = session ?? loaded?.snapshot.session;
				if (!readySession) throw new Error("Team session is still preparing");
				if (activeHandoff) {
					console.info("[agent-team] new-session record ready", {
						teamSessionId: readySession.id,
						requestId,
						fromNewSessionElapsedMs: Date.now() - activeHandoff.timestamp,
					});
				}
				activeSessionId = readySession.id;
				if (!override && draftScope !== readySession.id) {
					// 新会话创建前草稿作用域是 preferredSessionId/teamId：创建完成后把排队的消息
					// 迁到真实会话 id，否则它们会留在旧作用域里永远轮不到发送。
					setOutbox((current) =>
						current.map((entry) => (entry.scope === draftScope ? { ...entry, scope: readySession.id } : entry)),
					);
				}
				if (activeHandoff && loaded) {
					loadedSessionRef.current = { teamId, sessionId: readySession.id };
					if (loaded.document) setDocument(loaded.document);
					setSnapshot(loaded.snapshot);
					setContextUsages(readSnapshotContextUsages(loaded.snapshot));
					setSessions(loaded.sessions);
					notifyTeamSessionsChanged(teamId);
					await waitForCommittedPaint();
					clearTeamSessionHandoff(activeHandoff.sessionId);
				}
				if (cancelledRequests.current.delete(requestId)) {
					setStatus("ready");
					return;
				}
				// 编辑重发：先把协调会话回退到被编辑那条之前，再把新文本发出去。
				// 与普通会话同一时机（发送时而非点编辑时），取消编辑不会动历史。
				const edit = teamPendingEditRef.current;
				const coordinationRuntimeId = readySession.coordinationRuntime?.sessionId;
				if (edit && edit.sessionId === readySession.id && coordinationRuntimeId) {
					try {
						await rewindForMessageEdit(window.astravia.session, coordinationRuntimeId, edit);
						applyPendingEdit(null);
						await reloadSnapshot();
					} catch (cause) {
						setError({ message: errorMessage(cause), turnId: requestId });
						throw cause;
					}
				}
				console.info("[agent-team] send-message IPC started", {
					teamSessionId: readySession.id,
					requestId,
					fromNewSessionElapsedMs: activeHandoff ? Date.now() - activeHandoff.timestamp : undefined,
				});
				const next = await window.astravia.agentTeams.sendMessage(readySession.id, {
					requestId,
					text,
					memberMentions: sentMemberMentions,
					targetMemberIds,
					...(promptAttachments.length ? { attachments: promptAttachments } : {}),
					...(requestModelKey ? { modelKey: requestModelKey } : {}),
					...(requestReasoning ? { reasoning: requestReasoning } : {}),
					...(streamingBehavior ? { streamingBehavior } : {}),
				});
				// 发送返回的快照也可能带着旧会话文档（发送期间用户换过模型）：只采纳它更新的部分。
				setSnapshot((current) => adoptTeamSessionSnapshot(current, next) ?? current);
				setSessions((current) => withTeamChatSnapshot(current, next));
				setContextUsages((current) => ({ ...current, ...readSnapshotContextUsages(next) }));
				setError(undefined);
				if (inFlightRequestIds.current.size <= 1) setStatus("ready");
				notifyTeamSessionsChanged(teamId);
				console.info("[agent-team] send-message IPC completed", {
					teamId,
					teamSessionId: readySession.id,
					requestId,
					elapsedMs: Date.now() - startedAt,
				});
				if (text) {
					setHistoryByTeam((current) => {
						const previous = current[draftScope] ?? [];
						return {
							...current,
							[draftScope]: [...previous.filter((item) => item !== text), text].slice(-50),
						};
					});
				}
			} catch (cause) {
				if (activeHandoff && !activeSessionId) releaseTeamSessionHandoff(activeHandoff.sessionId);
				console.error("[agent-team] send-message IPC failed", {
					teamId,
					teamSessionId: activeSessionId,
					requestId,
					elapsedMs: Date.now() - startedAt,
					error: cause instanceof Error ? cause.message : String(cause),
				});
				if (cancelledRequests.current.delete(requestId)) {
					if (inFlightRequestIds.current.size <= 1) setStatus("ready");
				} else {
					setError((current) =>
						current?.turnId === requestId
							? current
							: {
									message: errorMessage(cause),
									turnId: requestId,
									authorId: session?.leaderMemberId ?? team?.leaderMemberId,
								},
					);
					if (inFlightRequestIds.current.size <= 1) setStatus("error");
				}
				const restoreSubmittedDraft = draftRef.current.length === 0;
				updateDraft((current) => current || draftText);
				if (restoreSubmittedDraft) {
					draftRef.current = draftText;
					setMemberMentionsByTeam((current) => ({ ...current, [draftScope]: sentMemberMentions }));
					setSelectedMemberIds([...new Set(sentMemberMentions.map((mention) => mention.participantId))]);
				}
				updateAttachments((current) => mergeAttachments(current, sentAttachments));
			} finally {
				inFlightRequestIds.current.delete(requestId);
				if (pendingRef.current?.requestId === requestId) pendingRef.current = undefined;
				setPending((current) => (current?.requestId === requestId ? undefined : current));
				setModelRequestedIds((current) => {
					if (!current.has(requestId)) return current;
					const next = new Set(current);
					next.delete(requestId);
					return next;
				});
				if (inFlightRequestIds.current.size > 0) setStatus("sending");
			}
		},
		[
			attachments,
			draft,
			teamId,
			memberMentions,
			session,
			team,
			draftScope,
			updateAttachments,
			updateDraft,
			effectiveModelKey,
			effectiveReasoning,
			createNewSession,
			document,
			handoffDocument,
			preferredSessionId,
			sessions,
			setHistoryByTeam,
			setMemberMentionsByTeam,
			applyPendingEdit,
			reloadSnapshot,
			status,
		],
	);

	useEffect(() => {
		if (createNewSession || !preferredSessionId) return;
		const handoff = claimTeamSessionHandoff(preferredSessionId);
		if (!handoff) return;
		void send(handoff);
	}, [createNewSession, preferredSessionId, send]);

	// 空闲下来就把当前会话的队首发出去：与普通会话的队列一样，按到达顺序、一次一条。
	// 队列按会话作用域隔离，切到别的会话时不会把上一个会话的待发消息发进新会话。
	useEffect(() => {
		const head = outbox.find((entry) => entry.scope === draftScope);
		if (!head) return;
		// 切回某个会话时快照还没加载完，直接发会被 send 当成「会话不可用」丢掉队首。
		if (!session || session.id !== head.scope) return;
		if (
			shouldQueueTeamSend({
				status,
				hasInFlightSend: inFlightRequestIds.current.size > 0,
				hasSession: Boolean(session || createNewSession || preferredSessionId),
			})
		)
			return;
		setOutbox((current) => removeTeamOutboxEntry(current, head.requestId));
		void send(undefined, undefined, head);
	}, [createNewSession, draftScope, outbox, preferredSessionId, send, session, status]);

	const sendQueuedNow = useCallback(
		async (requestId: string) => {
			const entry = outboxRef.current.find((item) => item.requestId === requestId && item.scope === draftScope);
			if (!entry) return;
			setOutbox((current) => removeTeamOutboxEntry(current, requestId));
			await send(undefined, undefined, entry);
		},
		[draftScope, send],
	);

	const recallQueuedSend = useCallback(
		(requestId: string): TeamOutboxSend | undefined => {
			const entry = outboxRef.current.find((item) => item.requestId === requestId && item.scope === draftScope);
			if (!entry) return undefined;
			setOutbox((current) => removeTeamOutboxEntry(current, requestId));
			return entry;
		},
		[draftScope],
	);

	const removeQueuedSend = useCallback((requestId: string) => {
		setOutbox((current) => removeTeamOutboxEntry(current, requestId));
	}, []);

	// 终止是最高优先级动作：
	// 返回，成员任务仍在跑），都必须发出终止并立刻解锁输入。本地状态不等流事件回灌。
	const abort = useCallback(async () => {
		const request = pendingRef.current;
		const target = sessionRef.current;
		for (const requestId of inFlightRequestIds.current) cancelledRequests.current.add(requestId);
		if (request && inFlightRequestIds.current.size === 0) cancelledRequests.current.add(request.requestId);
		setStatus("cancelling");
		inFlightRequestIds.current.clear();
		pendingRef.current = undefined;
		setPending(undefined);
		const abortedStreams = Object.fromEntries(
			Object.entries(streamsRef.current).map(([messageId, turn]) =>
				turn.message.phase === "streaming"
					? [messageId, { ...turn, message: abortConversationAgentMessage(turn.message, Date.now()) }]
					: [messageId, turn],
			),
		);
		streamsRef.current = abortedStreams;
		setStreams(abortedStreams);
		setStatus("ready");
		if (!target) return;
		try {
			await window.astravia.agentTeams.abort(target.id);
		} catch (cause) {
			if (request) cancelledRequests.current.delete(request.requestId);
			setError({ message: errorMessage(cause) });
			setStatus("error");
		}
	}, []);
	abortRef.current = abort;

	// 行内动作按钮读这个 atom：它跟着流式状态变化，而消息行本身按 item 身份 memo。
	useEffect(() => {
		setTeamCommandState({
			sessionId: session?.id ?? null,
			isStreaming: status === "sending" || status === "streaming" || status === "cancelling",
			// 成员视图只是隐藏输入框；团队消息的编辑/删除/分叉仍作用在协调会话上。
			editorEnabled: Boolean(session || createNewSession || preferredSessionId),
		});
	}, [createNewSession, preferredSessionId, session, setTeamCommandState, status]);
	// 换会话/换成员视图时待编辑状态属于上一条时间线，不能带过去。
	const shownSessionId = session?.id ?? null;
	// biome-ignore lint/correctness/useExhaustiveDependencies: memberViewId 属于同一条时间线的身份，变化时同样要清掉待编辑
	useEffect(() => {
		applyPendingEdit(null);
	}, [applyPendingEdit, shownSessionId, memberViewId]);

	const labels = useMemo(
		() => ({
			leaderRoute: t("chat.leaderRoute"),
			memberRoleFallback: t("chat.member"),
			placeholder: t("chat.placeholder"),
			attachFile: t("chat.attachFile"),
			attachImage: t("chat.attachImage"),
		}),
		[t],
	);
	// 活动面板按会话本身取数：看团队全景时聚合协调与全部成员 Runtime，进入某个成员
	// 视图时收窄到该成员，避免 Todo / 后台任务把别人的执行状态算进来。
	const activityRuntimeIds = useMemo(() => {
		if (!session) return [];
		if (memberViewId) {
			const runtimeId = memberRuntimeIds[memberViewId];
			return runtimeId ? [runtimeId] : [];
		}
		const coordination = session.coordinationRuntime?.sessionId;
		return [
			...(coordination ? [coordination] : []),
			...Object.values(session.memberRuntime).map((runtime) => runtime.sessionId),
		];
	}, [session, memberViewId, memberRuntimeIds]);
	// 与 Runtime 对齐，而不是按工作空间派生：Team 的协调与成员 Runtime 都由
	// resolveDesktopSessionConfig 以 kind "other" 建会话，场景恒为 "project"。UI 若按
	// 自有工作空间标成 "conversation"，scope_use:["project"] 的插件就会出现「工具在
	// Team 里可用、页签却永不上栏」的错位（scope_use 是 fail-closed 的）。
	const pluginScenario: ConversationScenario = "project";
	const feedKey = `${session?.id ?? preferredSessionId ?? teamId}:${memberViewId ?? "team"}`;
	const workspace = useMemo(
		() =>
			createActivityWorkspace(
				session?.workspaceId ?? `agent-team:${teamId}`,
				session?.cwd ?? null,
				activityRuntimeIds,
			),
		[activityRuntimeIds, session?.cwd, session?.workspaceId, teamId],
	);
	const runtimeSessionIds = useMemo(() => Object.values(memberRuntimeIds), [memberRuntimeIds]);
	const sessionOptions = useMemo(
		() =>
			sessions.map((item, index) => ({
				id: item.id,
				label: item.title || t("chat.sessionLabel", { index: sessions.length - index }),
			})),
		[sessions, t],
	);
	const scopedOutbox = useMemo(() => outbox.filter((entry) => entry.scope === draftScope), [draftScope, outbox]);

	const model = useMemo<TeamChatViewModel>(
		() => ({
			teamId,
			feedKey,
			title: team ? teamDisplayName(team, t) : t("teams.title"),
			status: routeHandoff && !session ? "sending" : status,
			draft,
			draftMemberMentions: memberMentions,
			history,
			attachments,
			members,
			...(session?.leaderMemberId ? { leaderMemberId: session.leaderMemberId } : {}),
			feedItems,
			...(pendingLabel ? { pendingLabel } : {}),
			editorEnabled: Boolean(session || createNewSession || preferredSessionId) && !memberViewId,
			canSend: Boolean(
				(session || createNewSession || preferredSessionId) &&
					!memberViewId &&
					(draft.trim() || attachments.length > 0) &&
					!visiblePending,
			),
			workspace,
			projectCwd: session?.cwd ?? null,
			pluginScenario,
			activeSessionId: session?.id ?? (routeHandoff || pending ? (preferredSessionId ?? null) : null),
			runtimeSessionIds,
			memberRuntimeIds,
			...(memberViewId ? { memberViewId } : {}),
			executionMode:
				session?.executionMode ?? routeHandoff?.executionMode ?? snapshot?.display?.executionMode ?? "full-access",
			contextUsage,
			contextUsagesByRuntime: contextUsages,
			compactingByRuntime,
			isCompacting,
			modelKey: effectiveModelKey,
			...(effectiveReasoning ? { reasoning: effectiveReasoning } : {}),
			sessions: sessionOptions,
			sessionActionsDisabled: status === "loading" || Boolean(visiblePending),
			...(pendingEdit && pendingEdit.sessionId === session?.id
				? { pendingEdit: { entryId: pendingEdit.entryId, mode: pendingEdit.mode } }
				: {}),
			...(session?.coordinationRuntime?.sessionId
				? { coordinationRuntimeId: session.coordinationRuntime.sessionId }
				: {}),
			...(session?.coordinationRuntime?.sessionPath
				? { coordinationSessionPath: session.coordinationRuntime.sessionPath }
				: {}),
			...(scopedOutbox.length > 0 ? { queuedSends: scopedOutbox } : {}),
			labels,
		}),
		[
			teamId,
			feedKey,
			team,
			t,
			status,
			draft,
			memberMentions,
			history,
			attachments,
			members,
			feedItems,
			pendingLabel,
			session,
			pending,
			preferredSessionId,
			routeHandoff,
			sessionOptions,
			effectiveModelKey,
			effectiveReasoning,
			labels,
			contextUsage,
			contextUsages,
			compactingByRuntime,
			isCompacting,
			memberRuntimeIds,
			memberViewId,
			createNewSession,
			snapshot?.display?.executionMode,
			visiblePending,
			scopedOutbox,
			runtimeSessionIds,
			workspace,
			pendingEdit,
		],
	);
	const actions = useMemo<TeamChatActions>(
		() => ({
			setDraft,
			selectFiles,
			selectImages,
			removeAttachment,
			addAttachments,
			send,
			abort,
			createSession,
			openSession,
			selectModel,
			selectReasoning,
			setExecutionMode,
			beginEdit,
			cancelEdit,
			deleteTeamMessage: deleteMessage,
			forkTeamMessage: forkAtMessage,
			sendQueuedNow,
			recallQueuedSend,
			removeQueuedSend,
		}),
		[
			setDraft,
			selectFiles,
			selectImages,
			removeAttachment,
			addAttachments,
			send,
			sendQueuedNow,
			recallQueuedSend,
			removeQueuedSend,
			abort,
			createSession,
			openSession,
			selectModel,
			selectReasoning,
			setExecutionMode,
			beginEdit,
			cancelEdit,
			deleteMessage,
			forkAtMessage,
		],
	);

	return { model, actions };
}

function mergeAttachments(
	current: readonly TeamAttachmentViewModel[],
	additions: readonly TeamAttachmentViewModel[],
): readonly TeamAttachmentViewModel[] {
	const byPath = new Map(current.map((attachment) => [attachment.path, attachment]));
	for (const attachment of additions) byPath.set(attachment.path, attachment);
	return [...byPath.values()];
}

function sameStrings(left: readonly string[], right: readonly string[]): boolean {
	return left === right || (left.length === right.length && left.every((value, index) => value === right[index]));
}

function toFileAttachment(path: string): TeamAttachmentViewModel {
	return { path, name: pathBasename(path), kind: "file" };
}

function toImageAttachment(path: string): TeamAttachmentViewModel {
	return { path, name: pathBasename(path), kind: "image" };
}

function toPromptAttachment(attachment: TeamAttachmentViewModel): PromptAttachmentRef {
	return { kind: attachment.kind, path: attachment.path };
}

function pendingRequestFromHandoff(handoff: TeamSessionHandoff, leaderMemberId: string): TeamPendingRequest {
	return {
		requestId: handoff.requestId,
		text: handoff.text,
		displayText: handoff.text,
		attachments: handoff.attachments,
		targetMemberIds: [...new Set(handoff.memberMentions.map((mention) => mention.participantId))],
		memberMentions: handoff.memberMentions,
		leaderMemberId,
		timestamp: handoff.timestamp,
	};
}

function errorMessage(cause: unknown): string {
	return cause instanceof Error ? cause.message : String(cause);
}

function snapshotHasRunningWork(snapshot: DesktopTeamSessionSnapshot | undefined): boolean {
	return (snapshot?.display?.workingMemberIds?.length ?? 0) > 0;
}

function readSnapshotContextUsages(
	snapshot: DesktopTeamSessionSnapshot,
): Readonly<Record<string, NonNullable<TeamChatViewModel["contextUsage"]>>> {
	const display = snapshot.display;
	const usages = display?.contextUsages ?? (display?.contextUsage ? [display.contextUsage] : []);
	return Object.fromEntries(
		usages.flatMap((usage) => {
			if (!usage.runtimeSessionId) return [];
			return [
				[usage.runtimeSessionId, resolveTeamContextUsage(snapshot.session, usage.runtimeSessionId, usage)],
			] as const;
		}),
	);
}

function resolveTeamContextUsage(
	session: DesktopTeamSessionSnapshot["session"],
	runtimeSessionId: string,
	usage: NonNullable<TeamChatViewModel["contextUsage"]>,
): NonNullable<TeamChatViewModel["contextUsage"]> {
	const runtime = Object.values(session.memberRuntime).find((candidate) => candidate.sessionId === runtimeSessionId);
	const composition = runtime
		? resolveSessionContextComposition(runtime.sessionPath, usage.composition)
		: usage.composition;
	return composition && !usage.composition ? { ...usage, composition } : usage;
}

const TEAM_STREAM_FLUSH_MS = 100;

/** 只有 token 增量需要节流；回合状态、工具结果这类事件必须立刻可见。 */
function isTeamStreamDelta(event: DesktopTeamSessionStreamEvent): boolean {
	return (
		event.type === "conversation.agent-message-event" &&
		(event.event.type === "text_delta" ||
			event.event.type === "thinking_delta" ||
			event.event.type === "toolcall_delta")
	);
}
