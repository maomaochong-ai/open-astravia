import type { AgentTeamDocument, TeamDefinition } from "@astravia/agent-team";
import type { HistoryEntry, PromptAttachmentRef, SessionExecutionMode } from "@astravia/runtime-core";
import type { ConversationScenario } from "@astravia-org/plugin-sdk";
import type {
	DesktopTeamSessionSnapshot,
	DesktopTeamSessionStreamEvent,
} from "@preload/api-types/team-conversation-display";
import { agentAvatarUrl } from "@shared/agent-teams/agent-avatar";
import type {
	ConversationAgentMessageViewModel,
	ConversationMessageEventState,
	ConversationParticipantViewModel,
} from "@shared/conversation";
import {
	abortConversationAgentMessage,
	reduceConversationMessageEvent,
	settlePendingToolCalls,
} from "@shared/conversation";
import type { InputSegment } from "@shared/lib/input-tokens";
import type { ChatConversationItem, ChatToolCallPresentationViewModel, ContextUsageData } from "@shared/store/atoms";
import type { ActivityWorkspace } from "@shared/workspace/activity-workspace";
import { fullHistoryToChat } from "../../services/chat-service";
import { classifyChatError } from "../../services/classifyChatError";
import {
	projectConversationAgentMessage,
	reduceConversationToolExecutionEvent,
} from "../../services/conversation-projection";

export type TeamChatStatus = "loading" | "ready" | "sending" | "streaming" | "cancelling" | "error";

export interface TeamChatLabels {
	readonly leaderRoute: string;
	/** Display labels for the role badge rendered below each member avatar. */
	readonly memberRoleFallback: string;
	readonly placeholder: string;
	readonly attachFile: string;
	readonly attachImage: string;
}

/** 团队发送队列里的一条：与 handoff 同形，但不再是「新会话交接」。 */
export interface TeamOutboxSend {
	readonly requestId: string;
	/** 入队时的会话/草稿作用域：切换会话后这条仍留在原会话队列里，不会被发进当前会话。 */
	readonly scope: string;
	readonly text: string;
	readonly displayText: string;
	readonly attachments: readonly TeamAttachmentViewModel[];
	readonly promptAttachments: readonly PromptAttachmentRef[];
	readonly memberMentions: readonly {
		readonly participantId: string;
		readonly handle: string;
		readonly start: number;
		readonly end: number;
	}[];
	readonly targetMemberIds: readonly string[];
	readonly modelKey?: string;
	readonly reasoning?: string;
}

export interface TeamChatViewModel {
	readonly teamId: string;
	readonly feedKey: string;
	readonly title: string;
	readonly status: TeamChatStatus;
	readonly draft: string;
	readonly draftMemberMentions?: readonly {
		readonly participantId: string;
		readonly handle: string;
		readonly start: number;
		readonly end: number;
	}[];
	readonly history: readonly string[];
	readonly attachments: readonly TeamAttachmentViewModel[];
	readonly members: readonly TeamMemberViewModel[];
	readonly leaderMemberId?: string;
	readonly feedItems: readonly ChatConversationItem[];
	readonly pendingLabel?: string;
	readonly editorEnabled: boolean;
	readonly canSend: boolean;
	readonly workspace: ActivityWorkspace | null;
	/**
	 * 团队所在项目的 cwd，远程项目是 `ssh://` URI；还没选项目时为 null。
	 * 附加本机文件时据此决定要不要先复制进会话缓存。
	 */
	readonly projectCwd: string | null;
	/**
	 * Conversation scenario the activity panel plugin tabs are filtered by. Team sessions never
	 * touch the global scenario atom, so the scenario travels with the view model.
	 */
	readonly pluginScenario: ConversationScenario;
	readonly activeSessionId: string | null;
	readonly runtimeSessionIds?: readonly string[];
	readonly memberRuntimeIds?: Readonly<Record<string, string>>;
	readonly memberViewId?: string;
	readonly executionMode?: SessionExecutionMode;
	readonly contextUsage?: ContextUsageData | null;
	readonly contextUsagesByRuntime?: Readonly<Record<string, ContextUsageData>>;
	readonly compactingByRuntime?: Readonly<Record<string, boolean>>;
	readonly isCompacting?: boolean;
	readonly sessions: readonly { readonly id: string; readonly label: string }[];
	readonly sessionActionsDisabled: boolean;
	readonly modelKey: string | null;
	readonly reasoning?: string;
	/** 正在输入框里编辑的用户消息；发送时改写历史。 */
	readonly pendingEdit?: { readonly entryId: string; readonly mode: "replace" | "branch" };
	/** 协调 Runtime：团队输入队列、用户消息编辑与批注都作用在它身上。 */
	readonly coordinationRuntimeId?: string;
	/** 协调会话的文件路径；批注按它归属。 */
	readonly coordinationSessionPath?: string;
	/** 排队中的发送（与普通会话同款抽屉）。 */
	readonly queuedSends?: readonly TeamOutboxSend[];
	readonly labels: TeamChatLabels;
}

/** Input-area slice kept independent from the high-frequency Team feed. */
export type TeamComposerViewModel = Pick<
	TeamChatViewModel,
	| "teamId"
	| "activeSessionId"
	| "attachments"
	| "canSend"
	| "compactingByRuntime"
	| "contextUsage"
	| "contextUsagesByRuntime"
	| "draft"
	| "draftMemberMentions"
	| "editorEnabled"
	| "executionMode"
	| "history"
	| "isCompacting"
	| "labels"
	| "leaderMemberId"
	| "memberRuntimeIds"
	| "projectCwd"
	| "members"
	| "modelKey"
	| "pendingEdit"
	| "coordinationRuntimeId"
	| "coordinationSessionPath"
	| "queuedSends"
	| "reasoning"
	| "runtimeSessionIds"
	| "status"
	| "workspace"
>;

export interface TeamChatActions {
	readonly setDraft: (draft: string, segments?: readonly InputSegment[]) => void;
	/** 忙碌时入队、空闲时直发；队列条目的立即发送与撤回见下。 */
	readonly sendQueuedNow: (requestId: string) => Promise<void>;
	readonly recallQueuedSend: (requestId: string) => TeamOutboxSend | undefined;
	/** 把一条排队消息直接丢弃，不回填到输入框。 */
	readonly removeQueuedSend: (requestId: string) => void;
	readonly selectFiles: () => Promise<void>;
	readonly selectImages: () => Promise<void>;
	readonly removeAttachment: (path: string) => void;
	readonly addAttachments: (attachments: readonly TeamAttachmentViewModel[]) => void;
	readonly send: (streamingBehavior?: "steer" | "followUp") => Promise<void>;
	readonly abort: () => Promise<void>;
	readonly createSession: () => Promise<string | undefined>;
	readonly openSession: (sessionId: string) => Promise<void>;
	readonly selectModel: (modelKey: string, defaultReasoning?: string) => Promise<void>;
	readonly selectReasoning: (reasoning: string) => Promise<void>;
	readonly setExecutionMode?: (mode: SessionExecutionMode) => Promise<void>;
	/** 把一条用户消息装回输入框，发送时按 mode 改写协调会话历史。 */
	readonly beginEdit: (input: {
		readonly entryId: string;
		readonly mode: "replace" | "branch";
		readonly text: string;
		readonly attachments: readonly { readonly kind: "file" | "directory" | "image"; readonly path: string }[];
	}) => void;
	readonly cancelEdit: () => void;
	readonly deleteTeamMessage: (entryId: string) => Promise<void>;
	readonly forkTeamMessage: (entryId: string) => Promise<void>;
}

export function isTeamChatStreaming(model: Pick<TeamChatViewModel, "feedItems" | "memberViewId" | "status">): boolean {
	return model.memberViewId
		? model.feedItems.some((item) => item.kind === "agent" && item.phase === "streaming")
		: model.status === "sending" || model.status === "streaming" || model.status === "cancelling";
}

export interface TeamAttachmentViewModel {
	readonly path: string;
	readonly name: string;
	readonly kind: "file" | "image";
}

export function updateScopedTeamDraft(
	drafts: Readonly<Record<string, string>>,
	teamId: string,
	update: string | ((current: string) => string),
): Readonly<Record<string, string>> {
	const previous = drafts[teamId] ?? "";
	const next = typeof update === "function" ? update(previous) : update;
	return next === previous ? drafts : { ...drafts, [teamId]: next };
}

export interface TeamMemberViewModel extends ConversationParticipantViewModel {
	readonly id: string;
	readonly kind: "agent";
	readonly name: string;
	readonly handle: string;
	readonly avatar?: string;
	readonly blueprintId: string;
	readonly selected: boolean;
	readonly status: "idle" | "working" | "error";
}

export interface TeamPendingRequest {
	readonly requestId: string;
	readonly text: string;
	readonly displayText?: string;
	readonly attachments?: readonly PromptAttachmentRef[];
	readonly targetMemberIds?: readonly string[];
	readonly memberMentions?: readonly {
		readonly participantId: string;
		readonly handle: string;
		readonly start: number;
		readonly end: number;
	}[];
	readonly leaderMemberId?: string;
	readonly timestamp?: number;
}

export interface TeamDisplayError {
	readonly message: string;
	readonly turnId?: string;
	readonly authorId?: string;
}

export type TeamStreamState = Readonly<Record<string, ConversationMessageEventState>>;

export interface TeamTimelineEventViewModel {
	readonly kind: "delegation";
	readonly requestId: string;
	readonly label: string;
	readonly timestamp: number;
}

type TeamMemberSummaryState = "pending" | "streaming" | "completed" | "failed" | "waiting" | "cancelled";

interface TeamMemberReplySummaryInput {
	readonly member: TeamMemberViewModel;
	readonly requestId: string;
	readonly timestamp: number;
	readonly activityState?: TeamMemberSummaryState;
	readonly message?: ConversationAgentMessageViewModel;
}

export interface TeamTimelineLabels {
	readonly delegation: (from: string, to: string) => string;
	readonly unknownMember: string;
}

const SUMMARY_TEXT_MAX_CHARACTERS = 72;

function compactTeamActivityText(text: string, maxCharacters = SUMMARY_TEXT_MAX_CHARACTERS): string {
	const normalized = text.replace(/\s+/g, " ").trim();
	if (!normalized || maxCharacters <= 0) return "";
	const characters = Array.from(normalized);
	return characters.length <= maxCharacters ? normalized : `…${characters.slice(-(maxCharacters - 1)).join("")}`;
}

function toolActivityText(
	block: Extract<ConversationAgentMessageViewModel["blocks"][number], { type: "tool_call" }>,
): string {
	const phase = compactTeamActivityText(block.currentPhase ?? "");
	if (phase) return phase;
	const description =
		typeof block.args.description === "string" ? compactTeamActivityText(block.args.description) : "";
	if (description) return description;
	return compactTeamActivityText(block.toolName);
}

function publicTextPreview(message: ConversationAgentMessageViewModel): string {
	const text = message.blocks
		.filter((block): block is Extract<typeof block, { type: "text" }> => block.type === "text")
		.map((block) => block.text)
		.join("\n");
	return compactTeamActivityText(text);
}

function buildTeamMemberReplySummary(input: TeamMemberReplySummaryInput): ChatConversationItem {
	const message = input.message;
	const blocks = message?.blocks ?? [];
	const pendingTool = [...blocks]
		.reverse()
		.find(
			(block): block is Extract<typeof block, { type: "tool_call" }> =>
				block.type === "tool_call" && block.status === "pending",
		);
	const latestThinking = [...blocks]
		.reverse()
		.find(
			(block): block is Extract<typeof block, { type: "thinking" }> =>
				block.type === "thinking" && block.text.trim().length > 0,
		);
	const allTools = blocks.filter(
		(block): block is Extract<typeof block, { type: "tool_call" }> =>
			block.type === "tool_call" && block.status !== "pending",
	);
	const currentTool =
		pendingTool ??
		[...blocks]
			.reverse()
			.find((block): block is Extract<typeof block, { type: "tool_call" }> => block.type === "tool_call");
	const currentText = currentTool
		? toolActivityText(currentTool)
		: latestThinking
			? compactTeamActivityText(latestThinking.text)
			: message
				? publicTextPreview(message)
				: "";
	const recent = allTools
		.slice(-2)
		.map((block) => toolActivityText(block))
		.filter(Boolean);
	const inferredState: TeamMemberSummaryState =
		input.activityState ??
		(message?.phase === "failed"
			? "failed"
			: message?.phase === "aborted"
				? "cancelled"
				: message?.phase === "completed"
					? "completed"
					: message?.phase === "pending"
						? "pending"
						: "streaming");
	const currentKind = currentTool ? "tool" : latestThinking ? "thinking" : currentText ? "text" : "status";
	const result = inferredState === "completed" && message ? publicTextPreview(message) : undefined;
	return {
		id: `team-member-summary:${input.requestId}:${input.member.id}`,
		renderKey: `team:member-summary:${input.requestId}:${input.member.id}`,
		kind: "event",
		timestamp: input.timestamp,
		event: {
			kind: "team-member-summary",
			requestId: input.requestId,
			memberId: input.member.id,
			memberName: input.member.name,
			...(input.member.avatar ? { memberAvatar: input.member.avatar } : {}),
			memberBlueprintId: input.member.blueprintId,
			state: inferredState,
			currentKind,
			...(currentText ? { current: currentText } : {}),
			recent,
			...(result ? { result } : {}),
			...(message?.durationSeconds === undefined ? {} : { durationSeconds: message.durationSeconds }),
			timestamp: input.timestamp,
		},
	};
}
/**
 * 采纳一份推送或返回的团队快照。返回 `undefined` 表示它同时落后于会话文档与会话记录，当前那份应该留着。
 *
 * 快照可能带着**更新的会话记录 + 更旧的会话文档**。这时会话记录照拿，但会话文档不能后退：
 * 文档里装着用户刚换的模型，下一次发送读的就是它。
 */
export function adoptTeamSessionSnapshot(
	current: DesktopTeamSessionSnapshot | undefined,
	incoming: DesktopTeamSessionSnapshot,
): DesktopTeamSessionSnapshot | undefined {
	if (!current) return incoming;
	const olderSession = incoming.session.revision < current.session.revision;
	if (
		incoming.session.revision <= current.session.revision &&
		incoming.conversationRevision < current.conversationRevision
	) {
		return undefined;
	}
	return olderSession ? { ...incoming, session: current.session } : incoming;
}

export function reduceTeamStreamState(state: TeamStreamState, event: DesktopTeamSessionStreamEvent): TeamStreamState {
	if (event.type === "session-snapshot") {
		const rebuilt = (event.activeStreamEvents ?? event.activeMessageEvents).reduce(reduceTeamStreamState, {});
		const terminals = Object.entries(state).filter(
			([, turn]) => turn.message.phase === "aborted" || turn.message.phase === "completed",
		);
		if (terminals.length === 0) return rebuilt;
		let changed = false;
		const merged: Record<string, ConversationMessageEventState> = { ...rebuilt };
		for (const [messageId, terminal] of terminals) {
			const incoming = merged[messageId];
			if (incoming && incoming.message.phase !== "streaming") continue;
			merged[messageId] = terminal;
			changed = true;
		}
		return changed ? merged : rebuilt;
	}
	if (event.type === "session-updated") {
		const persisted = new Set(event.snapshot.messages.map((record) => record.id));
		return Object.fromEntries(
			Object.entries(state).filter(
				([messageId, turn]) => !persisted.has(messageId) || hasTerminalToolOverlay(turn.message),
			),
		);
	}
	if (event.type === "conversation.agent-message-discard") {
		const current = state[event.messageId];
		if (!current || event.sequence <= current.sequence) return state;
		// Keep a terminal tombstone for successful turns. Runtime delivery and
		// publication are separate async lanes, so a late assistant/tool event
		// must not recreate a stream after the discard event has closed it.
		if (event.reason === "completed") {
			return {
				...state,
				[event.messageId]: {
					...current,
					sequence: event.sequence,
					message: finishTeamStreamMessage(current.message, "completed", event.timestamp),
				},
			};
		}
		if (event.reason === "aborted") {
			return {
				...state,
				[event.messageId]: {
					...current,
					sequence: event.sequence,
					message: abortConversationAgentMessage(current.message, event.timestamp),
				},
			};
		}
		if (event.reason === "failed" || event.reason === "waiting") {
			return {
				...state,
				[event.messageId]: {
					...current,
					sequence: event.sequence,
					message: finishTeamStreamMessage(
						{
							...settlePendingToolCalls(current.message, "error"),
						},
						event.reason,
						event.timestamp,
					),
				},
			};
		}
		const next = { ...state };
		delete next[event.messageId];
		return next;
	}
	if (event.type === "desktop.team-context-usage" || event.type === "desktop.team-model-request-started") return state;
	const current = state[event.messageId];
	if (current?.message.phase === "completed" || current?.message.phase === "aborted") return state;
	if (event.type === "desktop.team-tool-execution" || event.type === "conversation.tool-execution") {
		const next = reduceConversationToolExecutionEvent(current, event);
		if (next === current) return state;
		return { ...state, [event.messageId]: next };
	}
	const next = reduceConversationMessageEvent(current, event);
	if (next === current) return state;
	return {
		...state,
		[event.messageId]: next,
	};
}

function finishTeamStreamMessage(
	message: ConversationAgentMessageViewModel,
	phase: "completed" | "failed" | "waiting",
	endedAt: number,
): ConversationAgentMessageViewModel {
	return {
		...message,
		phase,
		endedAt,
		...(message.startedAt === undefined ? {} : { durationSeconds: Math.max(0, endedAt - message.startedAt) / 1000 }),
	};
}

/**
 * A Team tool execution is display-only and can finish after the assistant
 * message that contains its tool call has already been persisted. Dropping this
 * overlay on that snapshot would project the persisted `toolUse` record as a
 * fresh pending tool on the next user turn, even though no execution restarted.
 */
function hasTerminalToolOverlay(message: ConversationAgentMessageViewModel): boolean {
	return message.blocks.some((block) => block.type === "tool_call" && block.status !== "pending");
}

export function resolveTeamMembers(
	document: AgentTeamDocument | undefined,
	team: TeamDefinition | undefined,
	selectedMemberIds: readonly string[],
	streams: TeamStreamState,
	resolveName: (profileId: string, fallbackHandle: string) => string,
	failedMemberIds: ReadonlySet<string> = new Set(),
	durableWorkingMemberIds: readonly string[] = [],
	/** 解析提供方给的头像；缺省只认用户自己挑的图。 */
	resolveAvatar: (subject: { id: string; blueprintId: string; avatar?: string }) => string = agentAvatarUrl,
): TeamMemberViewModel[] {
	if (!team) return [];
	const workingMembers = new Set(
		Object.values(streams)
			.filter((turn) => turn.message.phase === "streaming")
			.map((turn) => turn.message.authorId),
	);
	for (const memberId of durableWorkingMemberIds) workingMembers.add(memberId);
	return team.members.map((member) => {
		const profile = document?.agents.find((candidate) => candidate.id === member.binding.agentProfileId);
		return {
			id: member.id,
			kind: "agent",
			name: resolveName(member.binding.agentProfileId, member.handle),
			handle: member.handle,
			// Resolve a deterministic built-in avatar even when an older team document
			// does not contain the referenced profile. This keeps every Team surface
			// (sidebar, header and composer) visually consistent without mutating data.
			avatar: resolveAvatar({
				id: profile?.id ?? member.id,
				blueprintId: profile?.blueprintId ?? "",
				...(profile?.avatar ? { avatar: profile.avatar } : {}),
			}),
			blueprintId: profile?.blueprintId ?? "",
			selected: selectedMemberIds.includes(member.id),
			status: failedMemberIds.has(member.id) ? "error" : workingMembers.has(member.id) ? "working" : "idle",
		};
	});
}

/**
 * 时间线每次流式变化都会重投影，而投影会给每一行包上新对象。行组件按 item 身份做 memo，
 * 所以字段全同的那一行沿用上一次的对象；整表都没变时连数组本身也沿用，
 * 避免元素回复时把整块历史重绘一遍。
 */
export function reuseUnchangedTimelineItems(
	previous: readonly ChatConversationItem[],
	next: ChatConversationItem[],
): ChatConversationItem[] {
	if (previous.length === 0) return next;
	const previousById = new Map(previous.map((item) => [item.id, item]));
	let changed = previous.length !== next.length;
	const result = next.map((item, index) => {
		const prior = previousById.get(item.id);
		const kept = prior !== undefined && prior !== item && shallowEqualItems(prior, item) ? prior : item;
		if (kept !== previous[index]) changed = true;
		return kept;
	});
	return changed ? result : (previous as ChatConversationItem[]);
}

function shallowEqualItems(left: ChatConversationItem, right: ChatConversationItem): boolean {
	const leftRecord = left as unknown as Record<string, unknown>;
	const rightRecord = right as unknown as Record<string, unknown>;
	const leftKeys = Object.keys(leftRecord);
	if (leftKeys.length !== Object.keys(rightRecord).length) return false;
	return leftKeys.every((key) => Object.hasOwn(rightRecord, key) && sameValue(leftRecord[key], rightRecord[key]));
}

/**
 * 投影每帧都会重建 `blocks` 这类数组，直接比引用等于永远不相等。这里只多往下比一层：
 * 数组长度与元素引用都相同就当同一份——元素本身来自快照缓存，未变时是同一对象。
 */
function sameValue(left: unknown, right: unknown): boolean {
	if (Object.is(left, right)) return true;
	if (!Array.isArray(left) || !Array.isArray(right)) return false;
	return left.length === right.length && left.every((item, index) => Object.is(item, right[index]));
}

export function projectTeamConversationTimeline({
	snapshot,
	pending,
	streams,
	members,
	labels,
	memberId,
	previousTimeline,
}: {
	readonly snapshot: DesktopTeamSessionSnapshot | undefined;
	readonly pending: TeamPendingRequest | undefined;
	readonly streams: TeamStreamState;
	readonly members: readonly TeamMemberViewModel[];
	readonly labels: TeamTimelineLabels;
	/** When set, render only this member's native conversation inside the Team shell. */
	readonly memberId?: string;
	/** 上一次的投影结果：行身份未变时直接复用，流式重渲不会整表重绘。 */
	readonly previousTimeline?: readonly ChatConversationItem[];
}): ChatConversationItem[] {
	if (!snapshot && !pending) return [];
	const session = snapshot?.session;
	const memberMap = new Map(members.map((member) => [member.id, member]));
	const memberConversations = snapshot?.display?.memberConversations ?? [];
	const visibleMemberConversations = memberId
		? memberConversations.filter((conversation) => conversation.memberId === memberId)
		: memberConversations;
	const projectedMemberItems = visibleMemberConversations.flatMap((conversation) =>
		cachedProjectMemberConversation(conversation.memberId, conversation.history),
	);
	const latestProjectedMemberItem = projectedMemberItems.at(-1);
	const liveMemberTurns = Object.values(streams).filter((turn) => isVisibleTeamStreamPhase(turn.message.phase));
	const consumedLiveMessageIds = new Set<string>();
	// User input is persisted in the coordination conversation before member
	// turns are scheduled. Keep it as the canonical timeline item even when
	// member histories are available. Member Runtime histories contain their own
	// user input entries as execution context; those entries are not user-authored
	// Team messages and never enter either aggregate or member-scoped display.
	const coordinationItems = snapshot ? cachedProjectLegacySnapshotMessages(snapshot) : [];
	const coordinationUserItems = coordinationItems.filter((item) => item.kind === "user");
	const userAnnotationsByMessageId = new Map(
		(snapshot?.userMessageAnnotations ?? []).map((annotation) => [annotation.messageEntryId, annotation]),
	);
	const annotatedCoordinationUserItems = coordinationUserItems.map((item) => {
		const annotation = userAnnotationsByMessageId.get(item.entryId ?? item.id);
		return annotation ? { ...item, memberMentions: [...annotation.mentions] } : item;
	});
	const visibleCoordinationUserItems =
		memberId === undefined
			? annotatedCoordinationUserItems
			: annotatedCoordinationUserItems.filter((item) =>
					userAnnotationsByMessageId.get(item.entryId ?? item.id)?.participantIds.includes(memberId),
				);
	const coordinationAgentItems = mergeTeamAgentTurns(
		coordinationItems.filter((item): item is ConversationAgentMessageViewModel => item.kind === "agent"),
	);
	const coordinationDisplayItems = [...visibleCoordinationUserItems, ...coordinationAgentItems].sort(
		(left, right) => itemTimestamp(left) - itemTimestamp(right),
	);
	const consumedPublicRenderKeys = new Set<string>();
	const stabilizedMemberItems = projectedMemberItems.map((item) => {
		if (item.kind !== "agent") return item;
		const publicMatch = coordinationAgentItems.find(
			(candidate) =>
				sameMemberTurnEvidence(item, candidate) &&
				!consumedPublicRenderKeys.has(candidate.renderKey ?? candidate.entryId ?? candidate.id),
		);
		if (publicMatch) {
			const publicRenderKey = publicMatch.renderKey ?? publicMatch.entryId ?? publicMatch.id;
			consumedPublicRenderKeys.add(publicRenderKey);
			return { ...item, renderKey: publicRenderKey };
		}
		if (memberId !== undefined && item === latestProjectedMemberItem) {
			const liveMatch = liveMemberTurns.find(
				(turn) => !consumedLiveMessageIds.has(turn.message.id) && sameMemberTurnEvidence(item, turn.message),
			);
			if (liveMatch) {
				consumedLiveMessageIds.add(liveMatch.message.id);
				return {
					...liveMatch.message,
					id: item.id,
					entryId: item.entryId,
					renderKey: item.renderKey,
				};
			}
		}
		return item;
	});
	const leaderMemberId = session?.leaderMemberId;
	const activities = memberId ? [] : (snapshot?.activities ?? []);
	const leaderDelegations = activities.filter(
		(activity) => activity.sourceMemberId === leaderMemberId && activity.targetMemberId !== leaderMemberId,
	);
	const aggregateCoordinationAgentItems = coordinationAgentItems.filter(
		(item) => !leaderDelegations.some((activity) => matchesActivityReply(activity, item)),
	);
	const projectedItems =
		// The coordination Conversation is the only durable public Team timeline.
		// Member Runtime histories contain private prompts, intermediate responses,
		// and tool continuations whose shape can change after the live turn finishes.
		// They are available only in an explicit member view and never create rows in
		// the aggregate feed, so reopening a session cannot change its presentation.
		memberId === undefined
			? [...annotatedCoordinationUserItems, ...aggregateCoordinationAgentItems]
			: [...visibleCoordinationUserItems, ...stabilizedMemberItems.filter((item) => item.kind !== "user")];
	const linkedPresentations = new Map<string, ChatToolCallPresentationViewModel>();
	// Only suppress the legacy top-level activity card once the originating leader
	// tool is present in the current snapshot/stream. During the short window where
	// activities can arrive before the leader message, keep the legacy projection so
	// the member reply is not temporarily lost.
	const visibleLeaderToolCallIds = new Set(
		[...projectedItems, ...Object.values(streams).map((turn) => turn.message)]
			.filter(
				(item): item is Extract<ChatConversationItem, { kind: "agent" }> =>
					item.kind === "agent" && item.authorId === leaderMemberId,
			)
			.flatMap((item) =>
				item.blocks
					.filter((block): block is Extract<typeof block, { type: "tool_call" }> => block.type === "tool_call")
					.map((block) => block.toolCallId),
			),
	);
	const decorateLeaderMessage = (item: ChatConversationItem): ChatConversationItem => {
		if (item.kind !== "agent" || item.authorId !== leaderMemberId || linkedPresentations.size === 0) return item;
		const presentations = item.blocks
			.filter((block): block is Extract<typeof block, { type: "tool_call" }> => block.type === "tool_call")
			.map((block) => linkedPresentations.get(block.toolCallId))
			.filter((presentation): presentation is ChatToolCallPresentationViewModel => presentation !== undefined);
		return presentations.length > 0 ? { ...item, toolCallPresentations: presentations } : item;
	};
	const projectedIds = new Set(projectedItems.map((item) => item.id));
	const items = dedupeTeamUserItems([
		...projectedItems,
		...coordinationDisplayItems.filter(
			(item) =>
				!projectedIds.has(item.id) &&
				(item.kind === "user" || (memberId !== undefined && memberConversations.length === 0)),
		),
	]);
	const teamMemberSummaries = new Map<string, ChatConversationItem>();
	for (const activity of activities) {
		const source =
			memberMap.get(activity.sourceMemberId)?.name ??
			session?.memberHandles[activity.sourceMemberId] ??
			labels.unknownMember;
		const target =
			memberMap.get(activity.targetMemberId)?.name ??
			session?.memberHandles[activity.targetMemberId] ??
			labels.unknownMember;
		const targetMember = memberMap.get(activity.targetMemberId);
		if (activity.sourceMemberId === leaderMemberId && targetMember && targetMember.id !== leaderMemberId) {
			const linkedToVisibleLeaderTool =
				activity.originToolCallId !== undefined && visibleLeaderToolCallIds.has(activity.originToolCallId);
			const targetMessage = coordinationAgentItems.find(
				(item): item is ConversationAgentMessageViewModel =>
					item.kind === "agent" && matchesActivityReply(activity, item),
			);
			const streamMessage = Object.values(streams)
				.map((turn) => turn.message)
				.find((item) => matchesActivityReply(activity, item));
			const sourceMessage = streamMessage ?? targetMessage;
			const summary = buildTeamMemberReplySummary({
				member: targetMember,
				requestId: activity.requestId,
				// A summary card occupies the activity's original timeline slot for its
				// whole lifecycle. Using the eventual reply timestamp here would reorder
				// cards whenever members complete out of order and make the viewport jump.
				timestamp: activity.timestamp,
				activityState:
					activity.state === "failed"
						? "failed"
						: activity.state === "cancelled"
							? "cancelled"
							: sourceMessage?.phase === "aborted"
								? "cancelled"
								: activity.state === "completed"
									? "completed"
									: activity.state === "waiting"
										? "waiting"
										: sourceMessage
											? "streaming"
											: "pending",
				message: sourceMessage,
			});
			if (summary.kind === "event" && summary.event.kind === "team-member-summary") {
				if (linkedToVisibleLeaderTool && activity.originToolCallId) {
					const existing = linkedPresentations.get(activity.originToolCallId);
					linkedPresentations.set(activity.originToolCallId, {
						toolCallId: activity.originToolCallId,
						activities: [...(existing?.activities ?? []), summary.event],
					});
				} else {
					teamMemberSummaries.set(`${activity.requestId}:${targetMember.id}`, summary);
				}
			}
		}
		if (!activity.originToolCallId || !visibleLeaderToolCallIds.has(activity.originToolCallId)) {
			items.push({
				id: activity.id,
				renderKey: `team:activity:${activity.id}`,
				kind: "event",
				timestamp: activity.timestamp,
				event: {
					kind: "delegation",
					requestId: activity.requestId,
					label: labels.delegation(source, target),
					timestamp: activity.timestamp,
				},
			});
		}
	}
	for (let index = 0; index < items.length; index++) {
		items[index] = decorateLeaderMessage(items[index] as ChatConversationItem);
	}
	items.push(...teamMemberSummaries.values());

	const userCommitted = pending
		? (snapshot?.messages.some((record) => record.kind === "user" && record.turnId === pending.requestId) ?? false) ||
			items.some((item) => item.kind === "user" && item.turnId === pending.requestId)
		: false;
	const pendingUserVisible =
		pending !== undefined && (memberId === undefined || (pending.targetMemberIds?.includes(memberId) ?? false));
	if (pending && pendingUserVisible && !userCommitted) {
		items.push({
			id: `user:${pending.requestId}`,
			renderKey: teamUserTurnRenderKey(pending.requestId),
			turnId: pending.requestId,
			authorId: "local-user",
			kind: "user",
			role: "user",
			deliveryPhase: "pending",
			text: pending.displayText ?? stripAttachmentContext(pending.text),
			...(pending.memberMentions ? { memberMentions: [...pending.memberMentions] } : {}),
			timestamp: pending.timestamp ?? session?.updatedAt ?? Date.now(),
			attachments: [...(pending.attachments ?? [])],
		});
	}

	const persistedAgentItems = items.filter((item) => item.kind === "agent");
	const persistedResults = new Set(persistedAgentItems.map((item) => item.id));
	for (const turn of Object.values(streams).sort(
		(left, right) => (left.message.startedAt ?? 0) - (right.message.startedAt ?? 0),
	)) {
		if (!isVisibleTeamStreamPhase(turn.message.phase)) continue;
		if (consumedLiveMessageIds.has(turn.message.id)) continue;
		if (memberId && turn.message.authorId !== memberId) continue;
		if (
			!memberId &&
			turn.message.authorId !== leaderMemberId &&
			leaderDelegations.some((activity) => matchesActivityReply(activity, turn.message))
		)
			continue;
		// Runtime history, coordination history, and the live event can assign different
		// message ids to the same member turn. The stable render key is therefore the
		// primary identity while their snapshots overlap; exact text remains a fallback
		// for legacy records without that identity. Empty text is not content evidence,
		// because unrelated tool-only turns all have the same public text.
		const streamText = publicAgentText(turn.message);
		const streamRenderKey = teamAgentTurnRenderKey(turn.message.authorId, turn.message.turnId);
		const persistedIndex = items.findIndex(
			(item) =>
				item.kind === "agent" &&
				(item.id === turn.message.id || (item.renderKey ?? item.entryId ?? item.id) === streamRenderKey),
		);
		if (persistedIndex >= 0) {
			const persisted = items[persistedIndex];
			if (persisted?.kind === "agent" && turn.message.phase !== "streaming") {
				items[persistedIndex] = decorateLeaderMessage(
					mergeTeamAgentMessage(persisted, turn.message, streamRenderKey),
				);
			}
			continue;
		}
		if (
			persistedResults.has(turn.message.id) ||
			(streamText.length > 0 &&
				persistedAgentItems.some(
					(item) => item.authorId === turn.message.authorId && publicAgentText(item) === streamText,
				))
		)
			continue;
		items.push(
			decorateLeaderMessage({
				...turn.message,
				renderKey: streamRenderKey,
			}),
		);
	}
	const waitingAuthorIds = pending
		? memberId
			? (
					pending.targetMemberIds?.length
						? pending.targetMemberIds.includes(memberId)
						: memberId === (session?.leaderMemberId ?? pending.leaderMemberId)
				)
				? [memberId]
				: []
			: pending.targetMemberIds?.length
				? [...new Set(pending.targetMemberIds)]
				: [session?.leaderMemberId ?? pending.leaderMemberId ?? "leader"]
		: [];
	for (const waitingAuthorId of waitingAuthorIds) {
		if (!pending) break;
		const waitingRenderKey = teamAgentTurnRenderKey(waitingAuthorId, pending.requestId);
		const responseAlreadyVisible = items.some(
			(item) => item.kind === "agent" && (item.renderKey ?? item.entryId ?? item.id) === waitingRenderKey,
		);
		const responseIsStreaming = Object.values(streams).some(
			(turn) => turn.message.authorId === waitingAuthorId && turn.message.phase === "streaming",
		);
		if (responseAlreadyVisible || responseIsStreaming) continue;
		items.push({
			id: `waiting:${pending.requestId}:${waitingAuthorId}`,
			renderKey: waitingRenderKey,
			turnId: pending.requestId,
			authorId: waitingAuthorId,
			kind: "agent",
			role: "assistant",
			phase: "pending",
			text: "",
			blocks: [],
			timestamp: pending.timestamp ?? session?.updatedAt ?? Date.now(),
		});
	}
	settleInactiveTeamPendingTools(items, snapshot, streams);
	// Pending and live rows are appended after the durable projection above. Sort
	// once more so a Ctrl+Enter request keeps its chronological place instead of
	// being rendered below an older delegation/result card until the next snapshot.
	sortTeamTimelineItems(items);
	return reuseUnchangedTimelineItems(previousTimeline ?? [], items);
}

export function placeTeamErrorInTimeline(
	items: readonly ChatConversationItem[],
	error: TeamDisplayError | undefined,
	leaderMemberId: string,
): ChatConversationItem[] {
	if (!error) return [...items];
	// Electron 会把 IPC 抛出的错误重写成 “Error invoking remote method '…': <名字>: <正文>”。
	// 名字不只有 Error，provider 侧是 AIError——只剥 Error 会让卡片里留着 “AIError: ”。
	const text = error.message.replace(/^Error invoking remote method '[^']+': (?:Error|AIError): /u, "");
	const block = {
		type: "error" as const,
		id: `team:error:${error.turnId ?? "operation"}`,
		...(error.turnId ? { turnId: error.turnId } : {}),
		text,
		kind: classifyChatError(text),
	};
	const authorId = error.authorId ?? leaderMemberId;
	let matchingIndex = -1;
	if (error.turnId) {
		for (let index = items.length - 1; index >= 0; index--) {
			const item = items[index];
			if (item?.kind === "agent" && item.turnId === error.turnId && item.authorId === authorId) {
				matchingIndex = index;
				break;
			}
		}
	}
	if (matchingIndex >= 0) {
		const item = items[matchingIndex];
		if (item?.kind !== "agent") return [...items];
		if (item.blocks.some((existing) => existing.type === "error" && existing.turnId === error.turnId))
			return [...items];
		const next = [...items];
		next[matchingIndex] = { ...item, phase: "failed", blocks: [...item.blocks, block] };
		return next;
	}
	return [
		...items,
		{
			id: block.id,
			turnId: error.turnId ?? block.id,
			authorId,
			kind: "agent",
			role: "assistant",
			phase: "failed",
			blocks: [block],
			timestamp: Date.now(),
		},
	];
}

function matchesActivityReply(
	activity: DesktopTeamSessionSnapshot["activities"][number],
	item: ConversationAgentMessageViewModel,
): boolean {
	return (
		item.authorId === activity.targetMemberId &&
		(item.turnId === activity.requestId ||
			(activity.sourceTurnId !== undefined && item.turnId === activity.sourceTurnId) ||
			item.id === activity.requestId ||
			item.parentId === activity.requestId)
	);
}

function dedupeTeamUserItems(items: readonly ChatConversationItem[]): ChatConversationItem[] {
	const seenUserIds = new Set<string>();
	const seenTurnIds = new Set<string>();
	return items.filter((item) => {
		if (item.kind !== "user") return true;
		if (seenUserIds.has(item.id) || (item.turnId !== undefined && seenTurnIds.has(item.turnId))) return false;
		seenUserIds.add(item.id);
		if (item.turnId !== undefined) seenTurnIds.add(item.turnId);
		return true;
	});
}

const memberConversationProjectionCache = new WeakMap<readonly HistoryEntry[], Map<string, ChatConversationItem[]>>();

/** 流式增量只换 streams 对象时 snapshot 不变：成员历史按数组引用缓存，避免每 100ms 重跑全量投影。 */
function cachedProjectMemberConversation(memberId: string, history: readonly HistoryEntry[]): ChatConversationItem[] {
	let byMember = memberConversationProjectionCache.get(history);
	if (!byMember) {
		byMember = new Map();
		memberConversationProjectionCache.set(history, byMember);
	}
	const cached = byMember.get(memberId);
	if (cached) return cached;
	const projected = projectMemberConversation(memberId, history);
	byMember.set(memberId, projected);
	return projected;
}

const legacySnapshotProjectionCache = new WeakMap<DesktopTeamSessionSnapshot, ChatConversationItem[]>();

function cachedProjectLegacySnapshotMessages(snapshot: DesktopTeamSessionSnapshot): ChatConversationItem[] {
	const cached = legacySnapshotProjectionCache.get(snapshot);
	if (cached) return cached;
	const projected = projectLegacySnapshotMessages(snapshot);
	legacySnapshotProjectionCache.set(snapshot, projected);
	return projected;
}

function projectMemberConversation(memberId: string, history: readonly HistoryEntry[]) {
	const projected = splitTeamMemberHistoryTurns(history).flatMap((turn) => fullHistoryToChat([...turn]));
	return projected.map((item, index) => {
		const renderKey = `team:member:${memberId}:${index}:${item.entryId ?? item.id}`;
		if (item.kind === "agent") {
			return { ...item, authorId: memberId, renderKey };
		}
		if (item.kind === "user") {
			return { ...item, text: stripAttachmentContext(item.text), renderKey };
		}
		return { ...item, renderKey };
	});
}

function splitTeamMemberHistoryTurns(history: readonly HistoryEntry[]): HistoryEntry[][] {
	const turns: HistoryEntry[][] = [];
	let current: HistoryEntry[] = [];
	for (const entry of history) {
		// Automatic Team continuations do not append a synthetic user message. The
		// request-scoped context marker is therefore the durable boundary between the
		// completed member turn and the newly awakened one. Ordinary chat projection
		// intentionally merges consecutive assistant records, so preserve this Team
		// boundary before delegating each turn to fullHistoryToChat.
		if (entry.type === "custom_marker" && entry.customType === "agent-team.compaction-reference.v1") {
			if (current.length > 0) turns.push(current);
			current = [entry];
			continue;
		}
		current.push(entry);
	}
	if (current.length > 0) turns.push(current);
	return turns;
}

/** Compatibility for legacy Team snapshots that predate member histories. */
function projectLegacySnapshotMessages(snapshot: DesktopTeamSessionSnapshot): ChatConversationItem[] {
	const toolExecutions = snapshot.display?.toolExecutions ?? [];
	const messageTimings = new Map(snapshot.display?.messageTimings?.map((timing) => [timing.messageId, timing]));
	return snapshot.messages.map((record) => {
		if (record.kind === "user") {
			return {
				id: record.id,
				entryId: record.id,
				renderKey: teamUserTurnRenderKey(record.turnId),
				turnId: record.turnId,
				authorId: record.author.id,
				kind: "user",
				role: "user",
				deliveryPhase: "completed",
				text: stripAttachmentContext(
					typeof record.message.content === "string"
						? record.message.content
						: record.message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n"),
				),
				timestamp: record.timestamp,
				attachments: [...(record.attachments ?? [])],
			};
		}
		const projected = projectConversationAgentMessage({
			message: record.message,
			messageId: record.id,
			entryId: record.id,
			turnId: record.turnId,
			authorId: record.author.id,
			timestamp: record.timestamp,
			executions: toolExecutions,
		});
		if (projected.kind === "agent" && record.message.stopReason === "error" && record.message.errorMessage) {
			projected.blocks.push({
				type: "error",
				id: `${record.id}:error`,
				turnId: record.turnId,
				text: record.message.errorMessage,
				kind: classifyChatError(record.message.errorMessage),
			});
		}
		const normalized =
			projected.kind === "agent" && (record.message.stopReason === "stop" || record.message.stopReason === "aborted")
				? patchLegacyPendingTools(projected, record.message.stopReason === "aborted")
				: projected;
		const timing = messageTimings.get(record.id);
		// 没打点的回合（老快照、只落了终态的回合）也要有结束时间：底部「相对时间」只在
		// `hasActions && endedAt` 时渲染，缺 `endedAt` 会让同一条回复在团队里比普通会话少一个按钮。
		// 回退到记录自身的时间戳：它与消息实体几乎同时写入，比「不显示」更接近事实。
		const endedAt = timing?.endedAt ?? record.timestamp;
		return {
			...normalized,
			...(timing
				? {
						startedAt: timing.startedAt,
						endedAt,
						durationSeconds: timing.durationMs / 1000,
					}
				: endedAt
					? { endedAt }
					: {}),
			// Public Team records intentionally omit private tool-result entries.
			// Once the terminal assistant record is persisted, a pending tool block
			// is no longer running and must not render as an endless spinner.
			// The same Team turn moves through waiting, streaming and persisted
			// projections. Keep one DOM identity across every phase so the virtual
			// list updates the row in place instead of visibly reloading it.
			renderKey: teamAgentTurnRenderKey(record.author.id, record.turnId),
		};
	});
}

function patchLegacyPendingTools(
	projected: Extract<ChatConversationItem, { kind: "agent" }>,
	cancelled: boolean,
): Extract<ChatConversationItem, { kind: "agent" }> {
	return {
		...projected,
		blocks: projected.blocks.map((block) =>
			block.type === "tool_call" && block.status === "pending"
				? { ...block, status: cancelled ? ("cancelled" as const) : ("success" as const), currentPhase: undefined }
				: block,
		),
	};
}

function teamUserTurnRenderKey(turnId: string): string {
	return `team:user-turn:${turnId}`;
}

function teamAgentTurnRenderKey(authorId: string, turnId: string): string {
	return `team:agent-turn:${authorId}:${turnId}`;
}

/**
 * The public coordination conversation persists one Agent record per provider
 * step (pre-tool, tool continuation, final text), while the ordinary chat
 * projection renders those records as one assistant turn. Keep the Team feed
 * on that same contract so a completed tool call does not split the leader into
 * multiple bubbles or leave the pre-tool bubble looking active.
 */
function mergeTeamAgentTurns(items: readonly ConversationAgentMessageViewModel[]): ConversationAgentMessageViewModel[] {
	const merged: ConversationAgentMessageViewModel[] = [];
	const indexByTurn = new Map<string, number>();
	for (const item of items) {
		const turnKey = `${item.authorId}\u0000${item.turnId}`;
		const existingIndex = indexByTurn.get(turnKey);
		if (existingIndex === undefined) {
			indexByTurn.set(turnKey, merged.length);
			merged.push({ ...item, blocks: [...item.blocks], usages: item.usages ? [...item.usages] : undefined });
			continue;
		}

		const existing = merged[existingIndex];
		const phase = item.phase;
		const blocks = mergeAgentBlocks(existing.blocks, item.blocks);
		const startedAt = existing.startedAt ?? item.startedAt;
		const endedAt = item.endedAt ?? existing.endedAt;
		const durationSeconds =
			startedAt !== undefined && endedAt !== undefined
				? Math.max(0, endedAt - startedAt) / 1000
				: (item.durationSeconds ?? existing.durationSeconds);
		const withTerminalTools =
			phase === "aborted"
				? settlePendingToolCalls({ ...item, blocks }, "cancelled").blocks
				: phase === "failed" || phase === "waiting"
					? settlePendingToolCalls({ ...item, blocks }, "error").blocks
					: phase === "completed"
						? settlePendingToolCalls({ ...item, blocks }, "success").blocks
						: blocks;
		merged[existingIndex] = {
			...existing,
			phase,
			blocks: withTerminalTools,
			...(item.text ? { text: existing.text ? `${existing.text}\n${item.text}` : item.text } : {}),
			...(existing.usages || item.usages ? { usages: [...(existing.usages ?? []), ...(item.usages ?? [])] } : {}),
			...(startedAt === undefined ? {} : { startedAt }),
			...(endedAt === undefined ? {} : { endedAt }),
			...(durationSeconds === undefined ? {} : { durationSeconds }),
		};
	}
	return merged;
}

function mergeAgentBlocks(
	existing: readonly ConversationAgentMessageViewModel["blocks"][number][],
	incoming: readonly ConversationAgentMessageViewModel["blocks"][number][],
): ConversationAgentMessageViewModel["blocks"] {
	const merged = [...existing];
	const blockIndexes = new Map(merged.map((block, index) => [conversationBlockIdentity(block), index] as const));
	for (const block of incoming) {
		const existingIndex = blockIndexes.get(conversationBlockIdentity(block));
		if (existingIndex === undefined) {
			blockIndexes.set(conversationBlockIdentity(block), merged.length);
			merged.push(block);
			continue;
		}
		const current = merged[existingIndex];
		if (block.type !== "tool_call" || current?.type !== "tool_call") {
			merged[existingIndex] = block;
			continue;
		}
		const status = current.status === "pending" ? block.status : current.status;
		merged[existingIndex] = {
			...current,
			...block,
			toolName: block.toolName || current.toolName,
			args: Object.keys(block.args).length > 0 ? block.args : current.args,
			status,
			...(status === "pending" ? {} : { currentPhase: undefined }),
		};
	}
	return merged;
}

function conversationBlockIdentity(block: ConversationAgentMessageViewModel["blocks"][number]): string {
	switch (block.type) {
		case "tool_call":
			return `tool-call:${block.toolCallId}`;
		case "tool_result":
			return `tool-result:${block.toolCallId}`;
		case "text":
		case "thinking":
		case "error":
		case "compaction":
			return `${block.type}:${block.id}`;
	}
}

function mergeTeamAgentMessage(
	persisted: ConversationAgentMessageViewModel,
	live: ConversationAgentMessageViewModel,
	renderKey: string,
): ConversationAgentMessageViewModel {
	const blocks = mergeAgentBlocks(persisted.blocks, live.blocks);
	const startedAt = persisted.startedAt ?? live.startedAt;
	const endedAt = live.endedAt ?? persisted.endedAt;
	const durationSeconds =
		startedAt !== undefined && endedAt !== undefined
			? Math.max(0, endedAt - startedAt) / 1000
			: (live.durationSeconds ?? persisted.durationSeconds);
	const merged = {
		...persisted,
		phase: live.phase,
		blocks,
		text: mergePublicAgentText(persisted.text, live.text),
		renderKey,
		...(startedAt === undefined ? {} : { startedAt }),
		...(endedAt === undefined ? {} : { endedAt }),
		...(durationSeconds === undefined ? {} : { durationSeconds }),
	};
	if (live.phase === "aborted") return settlePendingToolCalls(merged, "cancelled");
	if (live.phase === "failed" || live.phase === "waiting") return settlePendingToolCalls(merged, "error");
	return merged;
}

function isVisibleTeamStreamPhase(phase: ConversationAgentMessageViewModel["phase"]): boolean {
	return phase === "streaming" || phase === "aborted" || phase === "failed" || phase === "waiting";
}

function teamAgentTurnKey(authorId: string, turnId: string): string {
	return `${authorId}\u0000${turnId}`;
}

/**
 * The Team timeline must not keep showing an executing command after a stopped or
 * finished turn. Only a live streaming turn, or the latest turn of a member that
 * the session still reports as working, may retain pending tool calls.
 */
function settleInactiveTeamPendingTools(
	items: ChatConversationItem[],
	snapshot: DesktopTeamSessionSnapshot | undefined,
	streams: TeamStreamState,
): void {
	const stopReasonsByTurn = new Map<string, Set<string>>();
	const latestTurnByAuthor = new Map<string, string>();
	for (const record of snapshot?.messages ?? []) {
		if (record.kind !== "agent") continue;
		const key = teamAgentTurnKey(record.author.id, record.turnId);
		latestTurnByAuthor.set(record.author.id, key);
		const reasons = stopReasonsByTurn.get(key) ?? new Set<string>();
		reasons.add(record.message.stopReason);
		stopReasonsByTurn.set(key, reasons);
	}
	const streamingTurns = new Set<string>();
	const terminalPhaseByTurn = new Map<string, ConversationAgentMessageViewModel["phase"]>();
	for (const turn of Object.values(streams)) {
		const key = teamAgentTurnKey(turn.message.authorId, turn.message.turnId);
		if (turn.message.phase === "streaming") {
			streamingTurns.add(key);
			continue;
		}
		if (
			(turn.message.phase === "aborted" ||
				turn.message.phase === "failed" ||
				turn.message.phase === "waiting" ||
				turn.message.phase === "completed") &&
			!terminalPhaseByTurn.has(key)
		) {
			terminalPhaseByTurn.set(key, turn.message.phase);
		}
	}
	const workingMembers = new Set(snapshot?.display?.workingMemberIds ?? []);
	for (let index = 0; index < items.length; index++) {
		const item = items[index];
		if (
			item?.kind !== "agent" ||
			!item.blocks.some((block) => block.type === "tool_call" && block.status === "pending")
		)
			continue;
		const key = teamAgentTurnKey(item.authorId, item.turnId);
		if (streamingTurns.has(key)) continue;
		const terminalPhase = terminalPhaseByTurn.get(key);
		let status: "success" | "error" | "cancelled" | undefined;
		if (terminalPhase === "aborted") status = "cancelled";
		else if (terminalPhase === "failed" || terminalPhase === "waiting") status = "error";
		else if (terminalPhase === "completed") status = "success";
		else if (workingMembers.has(item.authorId) && latestTurnByAuthor.get(item.authorId) === key) continue;
		else {
			const reasons = stopReasonsByTurn.get(key);
			if (reasons && reasons.size > 0) {
				if (reasons.has("aborted")) status = "cancelled";
				else if (reasons.has("error")) status = "error";
				else if ([...reasons].some((reason) => reason !== "toolUse")) status = "success";
				else status = "cancelled";
			} else if (item.phase === "aborted") status = "cancelled";
			else if (item.phase === "failed" || item.phase === "waiting") status = "error";
			else if (item.phase === "completed") status = "success";
		}
		if (status) items[index] = settlePendingToolCalls(item, status);
	}
}

function mergePublicAgentText(persisted: string | undefined, live: string | undefined): string | undefined {
	if (!persisted) return live;
	if (!live || persisted === live || persisted.startsWith(live)) return persisted;
	if (live.startsWith(persisted)) return live;
	return `${persisted}\n${live}`;
}

function sortTeamTimelineItems(items: ChatConversationItem[]): void {
	const userTimestampByTurn = new Map(
		items.flatMap((item) => (item.kind === "user" ? [[item.turnId, itemTimestamp(item)] as const] : [])),
	);
	items.sort((left, right) => {
		// A turn is a causal unit. Runtime/provider timestamps can precede the local
		// optimistic timestamp by a few milliseconds, but its reply still follows
		// the user input that started that same turn. Clamp only that early reply to
		// the input timestamp, preserving the order of unrelated concurrent turns.
		const sortTimestamp = (item: ChatConversationItem) => {
			const userTimestamp = item.kind === "agent" ? userTimestampByTurn.get(item.turnId) : undefined;
			return userTimestamp === undefined ? itemTimestamp(item) : Math.max(itemTimestamp(item), userTimestamp);
		};
		const timestampDelta = sortTimestamp(left) - sortTimestamp(right);
		if (timestampDelta !== 0) return timestampDelta;
		if (left.kind === "user" && right.kind !== "user") return -1;
		if (left.kind !== "user" && right.kind === "user") return 1;
		return 0;
	});
}

function itemTimestamp(item: ChatConversationItem): number {
	return item.timestamp ?? 0;
}

function publicAgentText(item: ChatConversationItem): string {
	return item.kind === "agent" ? (item.text ?? "") : "";
}

function sameMemberTurnEvidence(
	persisted: ConversationAgentMessageViewModel,
	live: ConversationAgentMessageViewModel,
): boolean {
	if (persisted.authorId !== live.authorId) return false;
	const persistedToolCallIds = new Set(
		persisted.blocks.flatMap((block) => (block.type === "tool_call" ? [block.toolCallId] : [])),
	);
	if (live.blocks.some((block) => block.type === "tool_call" && persistedToolCallIds.has(block.toolCallId)))
		return true;
	const persistedText = publicAgentText(persisted);
	const liveText = publicAgentText(live);
	return persistedText.length > 0 && persistedText === liveText;
}

export function stripAttachmentContext(text: string): string {
	return text.replace(/\n*<attachments>\n[\s\S]*?\n<\/attachments>\s*$/u, "").trimEnd();
}
