import type { AgentTeamDocument, SendTeamMessageInput, TeamDefinition } from "@astravia/agent-team";
import type { PromptAttachmentRef, SessionExecutionMode } from "@astravia/runtime-core";
import { useAgentAvatarResolver } from "@shared/agent-teams/agent-avatar";
import { useLocalizedAgentTeamDocument } from "@shared/agent-teams/agent-team-localization";
import { agentDisplayName } from "@shared/agent-teams/agent-team-presentation";
import {
	deriveAttachments,
	type InputSegment,
	parseInputSegments,
	pathTokenText,
	projectMemberMentionsToTrimmedText,
	segmentsToText,
	serializeInputSegments,
	toTokenPath,
} from "@shared/lib/input-tokens";
import { persistBase64Images } from "@shared/lib/persist-input-images";
import { prepareLocalAttachments } from "@shared/lib/remote-attachments";
import { pathBasename } from "@shared/lib/utils";
import {
	clearCurrentSessionInputDraft,
	inputValueAtom,
	reasoningByModelAtom,
	selectedModelAtom,
} from "@shared/store/atoms";
import { useAtomValue, useStore } from "jotai";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { stageTeamSessionHandoff } from "../../connectors/team/team-session-handoff";
import {
	resolveTeamMembers,
	type TeamAttachmentViewModel,
	type TeamChatActions,
	type TeamChatViewModel,
} from "../../connectors/team/teamChatModel";
import type { ProjectSelection } from "./project-selector/project-selection";
import { type NewSessionTargetKey, parseTeamTargetKey, teamTargetKey } from "./target";
import {
	rebaseTeamDraftMemberMentions,
	rebaseTeamDraftMentionRecord,
	type TeamDraftMemberMentions,
} from "./team-draft-member-mentions";

interface NewSessionTeamDraftResult {
	readonly model: TeamChatViewModel | null;
	readonly actions: TeamChatActions | null;
	readonly loading: boolean;
	readonly error: string | null;
	readonly send: () => Promise<void>;
}

interface NewSessionTeamDraftOptions {
	readonly targetKey: NewSessionTargetKey | null;
	readonly projectSelection: ProjectSelection;
	readonly prepareCwd: () => Promise<string | null>;
	readonly onSent: (sessionId: string) => void;
}

function toAttachment(path: string, kind: TeamAttachmentViewModel["kind"]): TeamAttachmentViewModel {
	return { path, name: pathBasename(path), kind };
}

export function useNewSessionTeamDraft({
	targetKey,
	projectSelection,
	prepareCwd,
	onSent,
}: NewSessionTeamDraftOptions): NewSessionTeamDraftResult {
	const { t } = useTranslation(["agent-teams", "chat"]);
	const resolveAvatar = useAgentAvatarResolver();
	const selectedModel = useAtomValue(selectedModelAtom);
	const reasoningByModel = useAtomValue(reasoningByModelAtom);
	const store = useStore();
	const teamId = parseTeamTargetKey(targetKey);
	const selectedProjectCwd = projectSelection?.kind === "project" ? projectSelection.cwd : null;
	const [loadedDocument, setDocument] = useState<AgentTeamDocument>();
	const document = useLocalizedAgentTeamDocument(loadedDocument);
	const memberMentionsByTeamRef = useRef<Readonly<Record<string, TeamDraftMemberMentions>>>({});
	const [, refreshMemberMentions] = useReducer((revision: number) => revision + 1, 0);
	const [executionMode, setExecutionMode] = useState<SessionExecutionMode>("full-access");
	const [modelSelection, setModelSelection] = useState<{
		readonly modelKey: string | null;
		readonly reasoning?: string;
	}>();
	const modelKey = modelSelection ? modelSelection.modelKey : selectedModel;
	const reasoning = modelSelection
		? modelSelection.reasoning
		: selectedModel
			? reasoningByModel[selectedModel]
			: undefined;

	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const sendingRef = useRef(false);
	const loadRef = useRef<Promise<AgentTeamDocument> | null>(null);
	const subscribeToDraft = useCallback(
		(onStoreChange: () => void) => (teamId ? store.sub(inputValueAtom, onStoreChange) : () => undefined),
		[store, teamId],
	);
	const readDraft = useCallback(() => store.get(inputValueAtom), [store]);
	const draft = useSyncExternalStore(subscribeToDraft, readDraft, readDraft);
	const team = useMemo<TeamDefinition | undefined>(
		() => (teamId ? document?.teams.find((candidate) => candidate.id === teamId) : undefined),
		[document, teamId],
	);
	const memberMentionRecord = teamId ? memberMentionsByTeamRef.current[teamId] : undefined;
	const memberMentions = useMemo(
		() =>
			memberMentionRecord
				? rebaseTeamDraftMemberMentions(memberMentionRecord.sourceText, draft, memberMentionRecord.mentions)
				: [],
		[draft, memberMentionRecord],
	);
	const selectedMemberIds = useMemo(
		() => [...new Set(memberMentions.map((mention) => mention.participantId))],
		[memberMentions],
	);
	const attachments = useMemo(
		() =>
			deriveAttachments(parseInputSegments(draft).segments).map((attachment) =>
				toAttachment(attachment.path, attachment.kind === "image" ? "image" : "file"),
			),
		[draft],
	);

	useEffect(() => {
		let previousText = store.get(inputValueAtom);
		return store.sub(inputValueAtom, () => {
			const nextText = store.get(inputValueAtom);
			if (nextText === previousText) return;
			previousText = nextText;
			memberMentionsByTeamRef.current = Object.fromEntries(
				Object.entries(memberMentionsByTeamRef.current).map(([id, record]) => [
					id,
					rebaseTeamDraftMentionRecord(record, nextText),
				]),
			);
		});
	}, [store]);

	const updateDraft = useCallback(
		(update: string | ((current: string) => string)) => {
			if (!teamId) return;
			const previous = store.get(inputValueAtom);
			const next = typeof update === "function" ? update(previous) : update;
			store.set(inputValueAtom, next);
		},
		[store, teamId],
	);
	const loadCatalog = useCallback((): Promise<AgentTeamDocument> => {
		if (document) return Promise.resolve(document);
		if (loadRef.current) return loadRef.current;
		setLoading(true);
		setError(null);
		const request = window.astravia.agentTeams
			.list()
			.then((next) => {
				setDocument(next);
				return next;
			})
			.catch((cause: unknown) => {
				setError(cause instanceof Error ? cause.message : String(cause));
				throw cause;
			})
			.finally(() => {
				loadRef.current = null;
				setLoading(false);
			});
		loadRef.current = request;
		return request;
	}, [document]);

	useEffect(() => {
		if (!teamId) {
			setError(null);
			return;
		}
		if (document) {
			setError(team ? null : t("chat:newSession.agentSelector.invalid"));
			return;
		}
		void loadCatalog().catch(() => undefined);
	}, [document, loadCatalog, t, team, teamId]);

	const members = useMemo(
		() =>
			resolveTeamMembers(
				document,
				team,
				selectedMemberIds,
				{},
				(profileId, fallback) => {
					const profile = document?.agents.find((candidate) => candidate.id === profileId);
					return profile ? agentDisplayName(profile, t) : fallback;
				},
				new Set(),
				[],
				resolveAvatar,
			),
		[document, resolveAvatar, selectedMemberIds, t, team],
	);
	const setDraftAndAttachments = useCallback(
		(next: string, segments?: readonly InputSegment[]) => {
			if (!teamId) return;
			const previousRecord = memberMentionsByTeamRef.current[teamId] ?? { sourceText: draft, mentions: [] };
			const serialized = segments ? serializeInputSegments(segments) : null;
			const nextRecord: TeamDraftMemberMentions =
				serialized?.text === next
					? { sourceText: next, mentions: serialized.memberMentions }
					: rebaseTeamDraftMentionRecord(previousRecord, next);
			memberMentionsByTeamRef.current = {
				...memberMentionsByTeamRef.current,
				[teamId]: nextRecord,
			};
			store.set(inputValueAtom, next);
			refreshMemberMentions();
		},
		[draft, store, teamId],
	);
	const addAttachments = useCallback(
		(additions: readonly TeamAttachmentViewModel[]) => {
			const seen = new Set(attachments.map((attachment) => toTokenPath(attachment.path)));
			const fresh: TeamAttachmentViewModel[] = [];
			for (const attachment of additions) {
				const path = toTokenPath(attachment.path);
				if (seen.has(path)) continue;
				seen.add(path);
				fresh.push(attachment);
			}
			if (fresh.length === 0) return;
			updateDraft((current) =>
				[current.trimEnd(), ...fresh.map((attachment) => pathTokenText(attachment.path))].filter(Boolean).join(" "),
			);
		},
		[attachments, updateDraft],
	);
	const removeAttachment = useCallback(
		(path: string) => {
			updateDraft((current) =>
				segmentsToText(
					parseInputSegments(current).segments.filter(
						(segment) => !((segment.kind === "file" || segment.kind === "image") && segment.path === path),
					),
				),
			);
		},
		[updateDraft],
	);

	const send = useCallback(async () => {
		if (!teamId || sendingRef.current || (!draft.trim() && attachments.length === 0)) return;
		const sendStartedAt = Date.now();
		sendingRef.current = true;
		setError(null);
		const requestId = crypto.randomUUID();
		const sentDraft = draft;
		const text = sentDraft.trim();
		const sentMemberMentions = projectMemberMentionsToTrimmedText(sentDraft, text, memberMentions);
		const input: SendTeamMessageInput = {
			requestId,
			text,
			memberMentions: sentMemberMentions,
			targetMemberIds: [...new Set(sentMemberMentions.map((mention) => mention.participantId))],
			...(attachments.length > 0
				? {
						attachments: attachments.map(
							(attachment): PromptAttachmentRef => ({ kind: attachment.kind, path: attachment.path }),
						),
					}
				: {}),
			...(modelKey ? { modelKey } : {}),
			...(reasoning ? { reasoning } : {}),
		};
		try {
			const projectCwd = projectSelection ? await prepareCwd() : undefined;
			if (projectSelection && !projectCwd) return;
			// Reserve the route identity locally. The destination page owns durable
			// creation and starts it only after the Team shell has painted.
			const sessionId = crypto.randomUUID();
			stageTeamSessionHandoff({
				sessionId,
				...(document ? { document } : {}),
				requestId,
				text: input.text,
				memberMentions: sentMemberMentions,
				attachments: input.attachments ?? [],
				timestamp: Date.now(),
				...(input.modelKey ? { modelKey: input.modelKey } : {}),
				...(input.reasoning ? { reasoning: input.reasoning } : {}),
				executionMode,
				...(projectCwd ? { workspace: { kind: "project", path: projectCwd } as const } : {}),
			});
			console.info("[agent-team] new-session handoff staged", {
				teamSessionId: sessionId,
				requestId,
				preNavigationMs: Date.now() - sendStartedAt,
			});
			// Project preparation may take long enough for the user to continue
			// typing. Clear only the exact snapshot that was handed off.
			if (store.get(inputValueAtom) === sentDraft) {
				memberMentionsByTeamRef.current = {};
				clearCurrentSessionInputDraft();
				refreshMemberMentions();
			}
			onSent(sessionId);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			sendingRef.current = false;
		}
	}, [
		attachments,
		document,
		draft,
		executionMode,
		modelKey,
		onSent,
		prepareCwd,
		projectSelection,
		reasoning,
		memberMentions,
		store,
		teamId,
	]);

	const actions = useMemo<TeamChatActions | null>(() => {
		if (!teamId) return null;
		return {
			setDraft: setDraftAndAttachments,
			selectFiles: async () =>
				addAttachments(
					await prepareLocalAttachments(
						(await window.astravia.dialog.selectFiles()).map((path) => toAttachment(path, "file")),
						{ cwd: selectedProjectCwd, sessionId: null },
					),
				),
			selectImages: async () =>
				addAttachments(
					(await persistBase64Images(await window.astravia.dialog.selectImages(), null, "image-dialog")).map(
						(path) => toAttachment(path, "image"),
					),
				),
			removeAttachment,
			addAttachments,
			send,
			abort: async () => undefined,
			createSession: async () => undefined,
			openSession: async () => undefined,
			selectModel: async (next, defaultReasoning) => {
				setModelSelection({ modelKey: next, reasoning: reasoningByModel[next] ?? defaultReasoning });
			},
			selectReasoning: async (next) => {
				setModelSelection({ modelKey, reasoning: next });
			},
			setExecutionMode: async (next: SessionExecutionMode) => {
				setExecutionMode(next);
			},
			// 新会话页还没有历史可编辑/删除/分叉，也还没有排队中的发送。
			beginEdit: () => undefined,
			cancelEdit: () => undefined,
			deleteTeamMessage: async () => undefined,
			forkTeamMessage: async () => undefined,
			sendQueuedNow: async () => undefined,
			recallQueuedSend: () => undefined,
			removeQueuedSend: () => undefined,
		};
	}, [
		addAttachments,
		modelKey,
		reasoningByModel,
		removeAttachment,
		selectedProjectCwd,
		send,
		setDraftAndAttachments,
		teamId,
	]);

	const model = useMemo<TeamChatViewModel | null>(() => {
		if (!teamId) return null;
		return {
			teamId,
			feedKey: `new:${teamTargetKey(teamId)}`,
			title: team?.name ?? t("agent-teams:teams.title"),
			// `pending` is an internal handoff guard only. It must not turn the
			// pre-session editor into a streaming/disabled input state.
			status: loading ? "loading" : error ? "error" : "ready",
			draft,
			draftMemberMentions: memberMentions,
			history: [],
			attachments,
			members,
			...(team?.leaderMemberId ? { leaderMemberId: team.leaderMemberId } : {}),
			feedItems: [],
			error: error ?? undefined,
			// Sending a snapshot must not freeze the composer. A later edit belongs to
			// the next turn and cannot mutate the already captured request payload.
			editorEnabled: true,
			canSend: Boolean(draft.trim() || attachments.length),
			workspace: null,
			projectCwd: selectedProjectCwd,
			// 会话尚未创建，工作空间由新会话页的活动面板适配器负责；场景与 Team Runtime 一致。
			pluginScenario: "project",
			activeSessionId: null,
			executionMode,
			contextUsage: null,
			sessions: [],
			sessionActionsDisabled: true,
			modelKey,
			reasoning,
			labels: {
				leaderRoute: t("agent-teams:chat.leaderRoute"),
				memberRoleFallback: t("agent-teams:chat.member"),
				placeholder: t("agent-teams:chat.placeholder"),
				attachFile: t("agent-teams:chat.attachFile"),
				attachImage: t("agent-teams:chat.attachImage"),
			},
		};
	}, [
		attachments,
		draft,
		error,
		executionMode,
		loading,
		memberMentions,
		members,
		modelKey,
		reasoning,
		selectedProjectCwd,
		t,
		team,
		teamId,
	]);

	return { model, actions, loading, error, send };
}
