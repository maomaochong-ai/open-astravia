import type { ContextCompactionEligibility, ContextCompositionReport } from "@astravia/runtime-core";
import type { DesktopMcpElicitationRequest } from "@preload/api";
import type {
	AppshotAttachment,
	ChatErrorDetails,
	ConversationAgentMessageViewModel,
	ConversationTimelineItemViewModel,
	ConversationUserMessageViewModel,
	MentionedFile,
	PendingQuestion,
} from "@shared/conversation";
import type { InputSegment } from "@shared/lib/input-tokens";
import { atom } from "jotai";
import { selectAtom } from "jotai/utils";
import { DESKTOP_DEFAULT_EXECUTION_MODE } from "@/shared/execution-mode-defaults";
import type { BrowserCapture } from "../../../shared/browser-capture";
import type { LastActiveSession } from "./last-active-session-storage";
import { LAST_ACTIVE_SESSION_STORAGE_KEY, readLastActiveSession } from "./last-active-session-storage";
import { runningSessionPathsAtom } from "./running-sessions-atoms";
import { readSelectedModel } from "./selected-model-storage";

export type TeamMemberSummaryEventViewModel = {
	readonly kind: "team-member-summary";
	readonly requestId: string;
	readonly memberId: string;
	readonly memberName: string;
	readonly memberAvatar?: string;
	readonly memberBlueprintId?: string;
	readonly state: "pending" | "streaming" | "completed" | "failed" | "waiting" | "cancelled";
	readonly currentKind?: "thinking" | "tool" | "text" | "status";
	readonly current?: string;
	readonly recent: readonly string[];
	readonly result?: string;
	readonly durationSeconds?: number;
	readonly timestamp: number;
};

export type ChatTimelineEventViewModel =
	| {
			readonly kind: "compaction";
			readonly summary: string;
			/** 压缩前的上下文 token 数（历史投影可得；账目行展示用）。 */
			readonly tokensBefore?: number;
	  }
	| { readonly kind: "delegation"; readonly label: string; readonly requestId: string; readonly timestamp: number }
	| TeamMemberSummaryEventViewModel;

/** Display-only content kept beside a specific tool row and rendered independently while the process is expanded. */
export interface ChatToolCallPresentationViewModel {
	readonly toolCallId: string;
	readonly activities: readonly TeamMemberSummaryEventViewModel[];
}

export type ChatAgentMessageViewModel = ConversationAgentMessageViewModel & {
	readonly toolCallPresentations?: readonly ChatToolCallPresentationViewModel[];
};

type BaseChatConversationItem = ConversationTimelineItemViewModel<ChatTimelineEventViewModel>;
export type ChatConversationItem =
	| Exclude<BaseChatConversationItem, ConversationAgentMessageViewModel>
	| ChatAgentMessageViewModel;

export type {
	AskUserQuestionResolution,
	ChatErrorDetails,
	CompactionBlock,
	ContentBlock,
	ErrorBlock,
	KnowledgeToolUiDetails,
	PendingQuestion,
	PlanReviewResolution,
	QuestionAnswer,
	QuestionItem,
	QuestionOption,
	TextBlock,
	ThinkingBlock,
	ToolAudioPreview,
	ToolCallBlock,
	ToolCallUiDetails,
	ToolImagePreview,
	ToolPhaseInfo,
	ToolResultBlock,
} from "@shared/conversation";

/**
 * 正在输入框里编辑的一条用户消息。历史变更发生在**发送**时（不是点编辑时），所以取消编辑
 * 对会话没有任何副作用。
 *
 * - `replace`：最后一条用户消息，它和它的回复就地替换；
 * - `branch`：更早的一条，从它的父节点长出一条兄弟分支，原消息及其之后的内容留在旧分支上。
 */
export interface PendingMessageEdit {
	entryId: string;
	mode: "replace" | "branch";
}

export interface ActiveSession {
	cwd: string;
	sessionPath: string;
	runtimeId: string;
	/** Parent session jsonl path when this session was forked. */
	parentSessionPath?: string;
	/** User entry id in the parent session this fork was created from. */
	parentEntryId?: string;
	/**
	 * 本会话绑定的 Agent Profile id，由主进程在创建/恢复时解析后回传。
	 * 仅用于展示（回合头像与昵称）；能力裁剪始终发生在主进程。
	 */
	agentProfileId?: string;
}

/**
 * Renderer-only state while a brand-new session is being created. It keeps the
 * chat route renderable before a runtimeId exists and coordinates deferred work.
 * It must not be used as a presentation or interaction-disabled signal.
 */
export interface PendingSessionCreation {
	cwd: string;
	interactionId: string;
	/** 新会话页的独立模式布局标识；发出首条消息后转给建出的会话。 */
	newSessionDraftKey?: string;
	/** Optional live status label shown while preparing resources (e.g. worktree setup) before session.create. */
	statusLabel?: string;
}

/**
 * Renderer-only transition state while an existing Session runtime is restored.
 * The target path is available before runtimeId, so the sidebar, draft scope and
 * Viewer history can switch immediately. Runtime-bound work waits internally for
 * this exact transition; UI controls remain available.
 */
export interface PendingSessionOpen {
	cwd: string;
	sessionPath: string;
	interactionId: string;
}

/** After opening a parent session from a fork banner, scroll to this entry. */
export interface PendingScrollToEntry {
	entryId: string;
}

export const pendingScrollToEntryAtom = atom<PendingScrollToEntry | null>(null);

export type { LastActiveSession } from "./last-active-session-storage";

export type SessionExecutionMode = "sandbox" | "full-access";
export type ExecutionModeOverride = "inherit" | SessionExecutionMode;

// ─── Attached images ───

export interface AttachedImage {
	/** Unique ID for React key */
	id: string;
	/** Base64-encoded image data (no data URI prefix) */
	data: string;
	/** MIME type, e.g. "image/png" */
	mimeType: string;
	/** Display name (file name or "Pasted image") */
	name: string;
}

// ─── Appshot attachment ───

/** Appshot 全局手势捕获的前台窗口附件（v1 单附件，新捕获覆盖旧的）。 */
export const appshotAttachmentAtom = atom<AppshotAttachment | null>(null);

/** 聚焦输入框请求计数器：bump 后 InputBar 的 effect focus textarea。 */
export const focusInputRequestAtom = atom(0);

// ─── Usage tracking ───

export interface TurnUsageData {
	/** Output speed: tokens per second */
	outputSpeed: number;
	/** Duration of this turn in seconds */
	durationSeconds: number;
}

export interface ContextUsageData {
	/** Context usage percentage (0-100), or null if unknown */
	percent: number | null;
	/** Provider-reported context tokens; absent/null while only an estimate is available. */
	contextTokens?: number | null;
	/** Context window size in tokens */
	contextWindow: number;
	/**
	 * 自动压缩触发线（token），由 Runtime 的压缩策略下发。环形指示用它判断「是不是该压缩了」，
	 * 不再用一个写死的百分比，否则大窗口模型会在红色区间里长期什么也不做。
	 */
	compactionThresholdTokens?: number;
	/** Latest privacy-safe model-call composition report. */
	composition?: ContextCompositionReport;
}

// ─── Slash panel (skill selection) ───

export interface SelectedSkill {
	name: string;
	alias?: string;
	type: "skill";
}

// ─── Mentioned files (@file selection) ───

export type { AppshotAttachment, MentionedFile } from "@shared/conversation";

/**
 * The active conversation feed. Every write goes through
 * `reduceConversationFeed`; the message list is a read-only projection of it.
 */
export interface ConversationFeedState {
	/** Runtime that owns this feed; runtime-scoped writes for any other Runtime are ignored. */
	readonly runtimeId: string | null;
	/** Display order. */
	readonly items: readonly ChatConversationItem[];
	/** Ids confirmed by the latest applied durable history snapshot. */
	readonly durableIds: ReadonlySet<string>;
	/** Token of the applied history snapshot; responses to older requests are ignored. */
	readonly historyRevision: number;
	/** Last applied Runtime event sequence of the current subscription. */
	readonly sequence: number;
	/** Sends queued behind a running Turn: editor-only metadata waiting for the Kernel append. */
	readonly queuedUsers: readonly ConversationUserMessageViewModel[];
	/** Turn currently streaming, from `conversation.turn.*` facts. */
	readonly activeTurnId: string | null;
	/**
	 * A failed reply that an automatic retry runs again, as it was when it failed. The row
	 * shows in progress meanwhile; the retry's Turn continues it, or a stopped retry restores it.
	 */
	readonly awaitingRetry: Extract<ChatConversationItem, { readonly kind: "agent" }> | null;
	/** Counter for renderer-local item ids (drafts before a Turn exists, local errors). */
	readonly localSequence: number;
	/**
	 * 已通过分页 prepend 插到列表前面的条目数。
	 *
	 * 虚拟列表据此递减 `firstItemIndex`，让插到顶部的页保持原可见行的位置；
	 * 否则每加载一页旧历史，视口会被拽回列表顶部。
	 */
	readonly prependedCount: number;
}

export function createConversationFeedState(runtimeId: string | null = null): ConversationFeedState {
	return {
		runtimeId,
		items: [],
		durableIds: new Set(),
		historyRevision: 0,
		sequence: 0,
		queuedUsers: [],
		activeTurnId: null,
		awaitingRetry: null,
		localSequence: 0,
		prependedCount: 0,
	};
}

export const conversationFeedAtom = atom<ConversationFeedState>(createConversationFeedState());

/**
 * Read-only view of the active feed's items. Direct writes replace the items
 * wholesale and keep only the durable marks that still apply; they exist for
 * fixtures and must not be used by production writers.
 */
export const chatMessagesAtom = atom(
	(get) => get(conversationFeedAtom).items as ChatConversationItem[],
	(get, set, update: ChatConversationItem[] | ((previous: ChatConversationItem[]) => ChatConversationItem[])) => {
		const feed = get(conversationFeedAtom);
		const items = typeof update === "function" ? update(feed.items as ChatConversationItem[]) : update;
		if (items === feed.items) return;
		const ids = new Set(items.map((item) => item.id));
		set(conversationFeedAtom, {
			...feed,
			items,
			durableIds: new Set([...feed.durableIds].filter((id) => ids.has(id))),
		});
	},
);

/** Pending latest-message replacement, deferred until send. */
export const pendingMessageEditAtom = atom<PendingMessageEdit | null>(null);

export const inputValueAtom = atom<string>("");
/** 编辑器的结构化真相快照；inputValueAtom 只是发送/兼容协议的文本投影。 */
export const inputSegmentsAtom = atom<InputSegment[]>([]);
export const attachedImagesAtom = atom<AttachedImage[]>([]);
export const activeSessionAtom = atom<ActiveSession | null>(null);

/**
 * 当前会话的 cwd（本地绝对路径或 `ssh://<hostId>/<path>`）。
 * 单独派生一个 atom：消费方只关心目录变化，订阅整个 activeSession 会让流式期间
 * 每条消息都触发一次重渲。
 */
export const activeSessionCwdAtom = selectAtom(activeSessionAtom, (session) => session?.cwd ?? null);
/**
 * 会话的 runtimeId 与 sessionPath 同样各自派生：插件顶栏动作是常驻的，
 * 会话对象换实例但这两项没变时，订阅方不该重渲（selectAtom 按 Object.is 比较选中值）。
 */
export const activeSessionRuntimeIdAtom = selectAtom(activeSessionAtom, (session) => session?.runtimeId ?? null);
export const activeSessionPathAtom = selectAtom(activeSessionAtom, (session) => session?.sessionPath ?? null);
export const pendingSessionCreationAtom = atom<PendingSessionCreation | null>(null);
export const pendingSessionOpenAtom = atom<PendingSessionOpen | null>(null);
/** 已接受发送、但新会话/runtime 尚未准备好的 UI 过渡态。 */
export const pendingSessionSendAtom = atom<{ messageId: string; interactionId: string } | null>(null);

const lastActiveSessionStorageAtom = atom<LastActiveSession | null>(readLastActiveSession());

/**
 * 可跨 renderer 刷新恢复的会话定位信息。
 * runtimeId 仅在当前进程有效，因此这里只持久化可交给 session.create 重新打开的 cwd + sessionPath。
 */
export const lastActiveSessionAtom = atom(
	(get) => get(lastActiveSessionStorageAtom),
	(_get, set, value: LastActiveSession | null) => {
		set(lastActiveSessionStorageAtom, value);
		if (value) {
			localStorage.setItem(LAST_ACTIVE_SESSION_STORAGE_KEY, JSON.stringify(value));
		} else {
			localStorage.removeItem(LAST_ACTIVE_SESSION_STORAGE_KEY);
		}
	},
);

/**
 * 「当前 active session 正在 streaming」的本地直读信号。
 *
 * 由 useSessionManager 的 IPC subscribe 在收到 agent_start/agent_end 时写入。
 * 它能 cover 一个场景：brand-new session 创建后第一次 streaming —— 此时
 * activeSession.sessionPath 可能还没解析完，runningSessionPathsAtom 也尚未
 * 同步到当前会话，但 in-renderer subscribe 已经能直接听到 agent_start。
 *
 * 切走会话再切回的丢失场景由 runningSessionPathsAtom 兜底（main 进程全局广播，
 * 不依赖单一 subscribe 的存活）。两路 OR 起来即可。
 */
export const activeSessionStreamingAtom = atom<boolean>(false);

/**
 * 当前 active session 是否处于 streaming（agent_start..agent_end）。
 * = 本地信号 OR (runningSessionPathsAtom 中存在当前 sessionPath)
 */
export const isStreamingAtom = atom<boolean>((get) => {
	// 没有 activeSession 时一律视为非 streaming，避免上一个会话残留的
	// activeSessionStreamingAtom=true 信号污染 NewSessionPage 等无会话场景。
	const active = get(activeSessionAtom);
	if (!active) return false;
	if (get(activeSessionStreamingAtom)) return true;
	if (!active.sessionPath) return false;
	return get(runningSessionPathsAtom).has(active.sessionPath);
});
/** 面向输入栏和会话视图的忙碌态，包含新会话创建期间的发送过渡。 */
export const isConversationBusyAtom = atom<boolean>(
	(get) => get(isStreamingAtom) || get(pendingSessionSendAtom) !== null,
);
function getStoredExecutionMode(): SessionExecutionMode {
	// 纯 Node 环境（单元测试、无 DOM 渲染）没有 localStorage，按默认模式走。
	try {
		return localStorage.getItem("astravia-session-execution-mode") === "full-access"
			? "full-access"
			: DESKTOP_DEFAULT_EXECUTION_MODE;
	} catch {
		return DESKTOP_DEFAULT_EXECUTION_MODE;
	}
}

/** 当前会话（或正在新建的会话）的实际执行模式。设置里的默认值见 defaultExecutionModeAtom。 */
export const sessionExecutionModeAtom = atom<SessionExecutionMode>(getStoredExecutionMode());

const defaultExecutionModeValueAtom = atom<SessionExecutionMode>(getStoredExecutionMode());

/**
 * 新会话的默认执行模式，真源是主进程的 desktop-config。
 * 有会话打开时只改默认值：那个会话的模式没有变，它的显示也不能变。
 */
export const defaultExecutionModeAtom = atom(
	(get) => get(defaultExecutionModeValueAtom),
	(get, set, mode: SessionExecutionMode) => {
		set(defaultExecutionModeValueAtom, mode);
		try {
			localStorage.setItem("astravia-session-execution-mode", mode);
		} catch {
			// 纯 Node 环境没有 localStorage。
		}
		if (get(activeSessionAtom) === null) set(sessionExecutionModeAtom, mode);
	},
);

/**
 * 新会话的默认工作模式（agent_mode 轴）。真源在主进程 desktop-config 的
 * defaultAgentMode，本 atom 于新会话页读取时由 config.get() 水合、并跟随主进程广播更新。
 *
 * 注意语义：这里只是「下一个新会话用哪个模式」。会话的模式在创建时固化、会话内不可变，
 * 改这个值不会影响任何已存在的会话。
 */
export type AgentMode = string;
/** 出厂默认模式：atom 水合前的初始值，也是模式 toggle 的显示排序锚点（默认模式排最前）。 */
export const FACTORY_DEFAULT_AGENT_MODE: AgentMode = "work";
export const defaultAgentModeAtom = atom<AgentMode>(FACTORY_DEFAULT_AGENT_MODE);

/** Per-turn stats (speed, duration) for the last completed turn */
export const lastTurnUsageAtom = atom<TurnUsageData | null>(null);

/** Current context window usage */
export const contextUsageAtom = atom<ContextUsageData | null>(null);

/** Whether context compaction is currently in progress */
export const isCompactingAtom = atom<boolean>(false);

/** 当前会话由 Runtime 计算的压缩资格；不属于新会话草稿。 */
export const contextCompactionEligibilityAtom = atom<ContextCompactionEligibility>({ status: "unknown" });

/** 自动重试退避中的进度；null = 没在重试。由 retry.start / retry.end 驱动。 */
export interface RetryProgress {
	attempt: number;
	maxAttempts: number;
	/** 上一次失败的原始原因；UI 只展示归类后的人话，最终失败卡仍可展开原文。 */
	errorMessage: string;
	details?: ChatErrorDetails;
}
export const retryProgressAtom = atom<RetryProgress | null>(null);

/** 当前 session 是否正在懒重载 MCP 配置（用户发 prompt 后 ~1-3s）。
 * 仅由 Coding Agent MCP 扩展观察驱动；UI 用一条非阻塞的小提示告知用户。 */
export const isReloadingMcpAtom = atom<boolean>(false);

/**
 * 待答的 ask_user_question 请求，按发起 session 的 runtimeId 索引。
 * InputBar 据此把对应 session 的输入栏接管为「问答面板」；切换 session 只是隐藏，
 * 切回恢复（该 session 的 agent 仍阻塞等回答）。提交/取消后由面板删除对应项。
 */
export const pendingQuestionsAtom = atom<Record<string, PendingQuestion>>({});
export const pendingMcpElicitationsAtom = atom<Record<string, DesktopMcpElicitationRequest>>({});

/**
 * 输入预测建议，按发起会话的 runtimeId 索引（仿 pendingQuestionsAtom 的 Record 形态）。
 * agent 一轮正常完成后异步生成 0-3 条；该会话发出下一个 prompt 即清空。切会话只是
 * 隐藏、切回恢复；纯内存态，不持久化。首条同时作为 InputBar placeholder。
 */
export const promptSuggestionsAtom = atom<Record<string, string[]>>({});
/**
 * 输入框里那条预测（第一条）已被放弃的会话：记下当时那组预测的数组引用。
 * 用户打字、按 Esc 或按 Tab 填入后，这一组的第一条不再出现在输入框里；
 * 新一轮预测会换一个新数组，自然重新显示，不需要另外清理。
 */
export const promptSuggestionDismissedAtom = atom<Record<string, readonly string[]>>({});

/**
 * 输入预测「生成中」状态，按会话 runtimeId 索引。生成调用在飞时为 true，
 * 用于在该会话末条 assistant 消息的操作栏右侧显示「Astravia 正在预测…」闪光提示。
 */
export const promptPredictingAtom = atom<Record<string, boolean>>({});

/** 新会话全局模型偏好（localStorage）；已有会话仍以 session settings 为准 pull 覆盖。 */
export { SELECTED_MODEL_STORAGE_KEY } from "./selected-model-storage";

/**
 * 当前选中模型，格式 "provider/modelId"。
 * - 新会话 / 欢迎页：从 localStorage 的全局偏好恢复，用户切换时写回。
 * - 打开已有会话：由后端 session settings pull 覆盖为该会话模型。
 */
export const selectedModelAtom = atom<string | null>(readSelectedModel());

/**
 * Per-model reasoning level memory: maps modelKey ("provider/modelId") → chosen level value.
 * Persisted to localStorage so each model remembers its last-chosen level across sessions/restart.
 */
const REASONING_BY_MODEL_KEY = "astravia-reasoning-by-model";
function loadReasoningByModel(): Record<string, string> {
	try {
		const raw = localStorage.getItem(REASONING_BY_MODEL_KEY);
		return raw ? (JSON.parse(raw) as Record<string, string>) : {};
	} catch {
		return {};
	}
}
const reasoningByModelBaseAtom = atom<Record<string, string>>(loadReasoningByModel());
export const reasoningByModelAtom = atom(
	(get) => get(reasoningByModelBaseAtom),
	(_get, set, next: Record<string, string>) => {
		set(reasoningByModelBaseAtom, next);
		try {
			localStorage.setItem(REASONING_BY_MODEL_KEY, JSON.stringify(next));
		} catch {
			// ignore persistence errors (private mode / quota)
		}
	},
);

/** Whether the current session model supports image input */
export const modelSupportsImagesAtom = atom<boolean>(true);

export const mentionedFilesAtom = atom<MentionedFile[]>([]);

// ─── Action button bar ───

export interface ActionButtonDef {
	/** Unique identifier */
	id: string;
	/** Display label */
	label: string;
	/** MDI icon class name, e.g. "icon-[mdi--swap-horizontal]" */
	icon?: string;
	/** Sort weight — lower values appear first (default 0) */
	order?: number;
}

/** Registered button definitions */
export const actionButtonDefsAtom = atom<ActionButtonDef[]>([]);

/** Set of hidden button ids for visibility control */
export const hiddenActionButtonsAtom = atom<Set<string>>(new Set<string>());

/** Derived: visible buttons sorted by order */
export const visibleActionButtonsAtom = atom((get) => {
	const defs = get(actionButtonDefsAtom);
	const hidden = get(hiddenActionButtonsAtom);
	return defs.filter((d) => !hidden.has(d.id)).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
});

/** Registry mapping button id → click handler */
export const actionButtonHandlersAtom = atom<Map<string, () => void>>(new Map());

/** Options for {@link openSessionFnRef} / useSessionManager.openSession. */
export interface OpenSessionOptions {
	/**
	 * When false, create/subscribe the session and set it active, but stay on the
	 * current route (e.g. Settings AI assist fly-to-sidebar). Default true.
	 */
	navigate?: boolean;
	/** Correlates Renderer interaction timing with the Main-process creation trace. */
	interactionId?: string;
	/** Model already being applied before the initial Goal starts. */
	initialGoalModelKey?: string;
	/**
	 * 启动恢复 / 切空间恢复旧会话时，会话文件已不在是正常的失效状态：静默退回，
	 * 不弹「对话没能打开」。其它失败仍照常提示。
	 */
	quietMissingSession?: boolean;
	/**
	 * Runs once the event subscription is live, before nonessential Session hydration
	 * finishes. Dispatched, never awaited: the first prompt's IPC only settles when the
	 * whole turn ends, so awaiting it would hold Session hydration for the turn.
	 */
	onPromptReady?: (sessionId: string) => unknown;
	/**
	 * For a new session, render the chat route and yield a paint before starting
	 * runtime creation. Existing-session opens ignore this option.
	 */
	navigateBeforeCreate?: boolean;
	/** Keep a caller-staged optimistic message instead of clearing the message list. */
	preserveMessagesBeforeCreate?: boolean;
	/** Lets a staged new-session send restore its input snapshot if creation fails. */
	onCreateError?: (error: unknown) => void;
	/** 新会话页的独立模式布局标识；发出首条消息后转给建出的会话。 */
	newSessionDraftKey?: string;
	/** 新建会话明确不用蜂巢：本会话不注入蜂巢工具。 */
	withoutSwarm?: boolean;
	/** New session runs in this worktree instead of the project directory. */
	worktreePath?: string;
	/**
	 * 在导航到会话页并完成首帧绘制后执行的 worktree 创建与初始化（UI 优先）。
	 * 返回 worktree 路径、undefined（在项目目录运行）或 null（放弃/失败，退回新会话页并恢复草稿）。
	 */
	prepareWorktree?: (onProgress: (label: string | null) => void) => Promise<string | null | undefined>;
	/**
	 * 新建会话时绑定的 Agent Profile 身份。刻意只传身份、不传任何能力字段：
	 * 人格与技能 / MCP / 插件白名单一律由主进程按身份查表折算，渲染层无从自述能力。
	 * 打开既有会话不必传，主进程从会话目录旁挂的绑定记录读回。
	 */
	agentProfileId?: string;
}

/** Immutable input captured before a new session has a runtimeId. */
export interface StagedSendInput {
	/** 这条消息随行的浏览器截图（已固定图片，不含草稿态）。 */
	browserCaptures?: BrowserCapture[];
	/** Draft scope that owned the input when the user submitted it. */
	draftKey: string | null;
	rawText: string;
	/** Structured editor snapshot captured before the new session gets a runtime id. */
	inputSegments: InputSegment[];
	hasOverride: boolean;
	attachedImages: AttachedImage[];
	mentionedFiles: MentionedFile[];
	appshot: AppshotAttachment | null;
	selectedModel: string | null;
	/** Image support of `selectedModel`, captured with it so a later model switch cannot change the payload. */
	modelSupportsImages?: boolean;
	optimisticMessage: ConversationUserMessageViewModel;
}

/** Global callback to open a session (set by useSessionManager, consumed by other pages) */
// Use a module-level ref instead of atom to avoid structured clone issues with functions
export const openSessionFnRef: {
	current:
		| ((
				cwd: string,
				sessionPath?: string,
				executionMode?: SessionExecutionMode,
				options?: OpenSessionOptions,
		  ) => Promise<void>)
		| null;
} = {
	current: null,
};

/** Optional per-send options for {@link sendMessageFnRef} / useSessionManager.sendMessage. */
export interface SendMessageOptions {
	/** Diagnostic correlation only; never merged into Prompt metadata or model context. */
	interactionId?: string;
	/**
	 * Merged into PromptRequest.metadata (host-side / input-pipeline only; not shown as
	 * user bubble text). e.g. settingsAssistInstruction for model-only settings assist.
	 */
	metadata?: Record<string, unknown>;
	/** Settings page tab id for the optimistic bubble badge (e.g. "mcp" →「MCP配置协助」). */
	settingsAssistTabId?: string;
	/** 插件 sendPrompt 路径：不清用户输入预测、不消费用户挂的 promptAttachment。 */
	source?: "plugin";
	/** New-session input already rendered optimistically before runtime creation. */
	stagedInput?: StagedSendInput;
	/** Identifies staged input whose owner is the newly-created session draft. */
	stagedInputOrigin?: "new-session";
	/** 用户发送意图：Ctrl+Enter 走 steer，Enter 走 followUp。 */
	streamingBehavior?: "steer" | "followUp";
}

/** sendMessage 的回执：streaming 中入 kernel 队列时返回 queued + 条目 id。 */
export interface SendMessageResult {
	status: "sent" | "queued" | "failed";
	error?: { message: string };
	queueItemId?: string;
}

/**
 * Global send path (set by useSessionManager). Prefer after openSession in the same tick —
 * openSession writes activeSessionRef so overrideText can go out immediately.
 */
export const sendMessageFnRef: {
	current: ((overrideText?: string, options?: SendMessageOptions) => Promise<SendMessageResult | undefined>) | null;
} = {
	current: null,
};

export const abortMessageFnRef: {
	current: (() => Promise<void>) | null;
} = {
	current: null,
};

export const sendQueuedNowFnRef: {
	current: ((runtimeId: string, id: string) => Promise<void>) | null;
} = {
	current: null,
};

/**
 * 取模块级会话管理函数。它们只由 RootLayout 那一份 useSessionManager 赋值；
 * 为 null 说明调用发生在挂载点之外，打日志而不是静默吞掉这次操作。
 */
export function readSessionManagerFn<T>(ref: { current: T | null }, name: string): T | null {
	if (ref.current === null) {
		console.error(`[session-manager] ${name} 未挂载：RootLayout 的 useSessionManager 尚未就绪，本次调用被丢弃`);
	}
	return ref.current;
}
