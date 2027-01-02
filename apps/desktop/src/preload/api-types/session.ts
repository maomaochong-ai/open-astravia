import type { Message } from "@astravia/ai";
import type {
	CodingAgentPlanReviewRequest,
	CodingAgentPlanReviewResult,
	CodingAgentQuestionFunctionRequest,
	CodingAgentQuestionResult,
	CodingAgentSandboxAuthorizationDecision,
	CodingAgentSandboxAuthorizationFunctionRequest,
} from "@astravia/coding-agent/function-extensions";
import type { ConversationScenario } from "@astravia/coding-agent/profile";
import type {
	CodingAgentGoalSnapshot,
	CodingAgentGoalState,
	CodingAgentPermissionMode,
	CodingAgentPlanModeState,
} from "@astravia/coding-agent/session-extensions";
import type {
	HistoryEntry,
	ProjectInfo,
	PromptRequest,
	RuntimeRecalledQueuedMessage,
	RuntimeSandboxGrantInfo,
	RuntimeSessionQueueStateView,
	RuntimeTurnPromptOutcome,
	SessionConfig,
	SessionEvent,
	SessionExecutionMode,
	SessionStateSnapshot,
	SettingsPatch,
} from "@astravia/runtime-core";
import type { HistoryCursor, HistoryDelta } from "../../shared/history-delta.js";
import type { DesktopMcpAppResourceRead, DesktopMcpAppSurface, DesktopMcpAppToolCall } from "../../shared/mcp-app.js";
import type {
	DesktopMcpElicitationRequest,
	DesktopMcpElicitationResolvedEvent,
	DesktopMcpElicitationResponse,
} from "../../shared/mcp-interaction.js";
import type { DesktopMcpTask, DesktopMcpTasksChangedEvent } from "../../shared/mcp-task.js";
import type { DesktopSessionHistoryInfo } from "../../shared/session-access.js";
import type { DesktopSessionSearchEvent, DesktopSessionSearchRequest } from "../../shared/session-search.js";

export type {
	DesktopMcpAppAttachment,
	DesktopMcpAppResourceRead,
	DesktopMcpAppSurface,
	DesktopMcpAppToolCall,
} from "../../shared/mcp-app.js";
export type {
	DesktopMcpElicitationField,
	DesktopMcpElicitationOption,
	DesktopMcpElicitationRequest,
	DesktopMcpElicitationResolvedEvent,
	DesktopMcpElicitationResponse,
	DesktopMcpElicitationValue,
} from "../../shared/mcp-interaction.js";
export type { DesktopMcpTask, DesktopMcpTaskStatus, DesktopMcpTasksChangedEvent } from "../../shared/mcp-task.js";
export type {
	DesktopSessionSearchMatch,
	DesktopSessionSearchRequest,
	DesktopSessionSearchResult,
	DesktopSessionSearchSourceKind,
} from "../../shared/session-search.js";

/**
 * 工作模式 id（agent_mode 轴）。会话创建时固化，会话内不可变。
 * 合法值由主进程的模式注册表定义，经 getAgentModes() 下发；
 * preload 层不复刻注册表，故放宽为 string，主进程写入前校验。
 */
export type AgentMode = string;

/** Desktop 在 Runtime 基础状态上组合的 Coding Agent 产品状态。 */
/** Snapshot returned by `session.attach`: durable history plus the Turn replayed as events. */
export interface DesktopHistoryPageRequest {
	/** 读取该下标之前的历史页；省略表示从最新一条开始向旧读取。 */
	readonly before?: number;
	readonly limit?: number;
}

export interface DesktopHistoryPage {
	readonly items: HistoryEntry[];
	readonly start: number;
	readonly total: number;
	/** 下一页的 before 游标；null 表示已经读到最早一条。 */
	readonly nextBefore: number | null;
	readonly cursor: HistoryCursor;
	/** 页起点之前每个回合已有的用户消息数（turnId → 数量），供单页投影续接助手段号。 */
	readonly turnSegments?: Readonly<Record<string, number>>;
}

export interface DesktopSessionAttachmentSnapshot {
	/**
	 * 完整历史。调用方带上与本地一致的游标且服务端历史未变时省略，此时用
	 * `historyUnchanged` 表示沿用渲染端已经显示的历史。
	 */
	readonly history?: HistoryEntry[];
	/** 服务端历史与调用方携带的游标完全一致：本地历史可以直接沿用，不必再传一遍。 */
	readonly historyUnchanged?: boolean;
	/**
	 * 历史仍在主进程，调用方先用首屏片段保持可交互，空闲时再通过 getFullHistory 取完整历史。
	 * 只用于大文件截断预览：避免 attach 响应再把数十 MB 历史同步克隆一次阻塞渲染线程。
	 */
	readonly historyDeferred?: boolean;
	/** Messages of this Turn are rebuilt from the replayed events, not from `history`. */
	readonly runningTurnId?: string;
}

export interface DesktopSessionAttachOptions {
	/** 先不回传完整历史，由渲染端在首屏稳定后取。 */
	readonly deferHistory?: boolean;
}

export interface DesktopSessionStateSnapshot extends SessionStateSnapshot {
	readonly scenario: ConversationScenario;
	readonly agentMode?: AgentMode;
}

export interface DesktopCodingAgentSessionConfig extends SessionConfig {
	readonly scenario?: ConversationScenario;
	readonly agentMode?: AgentMode;
	/**
	 * 本会话绑定的 Agent Profile 身份。刻意只传身份不传能力：人格与
	 * 技能 / MCP / 插件白名单一律由主进程查表折算，渲染层无从自述能力。
	 * 恢复既有会话不必传，主进程从会话目录旁挂的绑定记录读回。
	 */
	readonly agentProfileId?: string;
	readonly appendSystemPrompt?: string;
	readonly enableBackgroundTasks?: boolean;
	readonly includeAgentSkills?: boolean;
	/** 明确「不用蜂巢」：本会话不带蜂巢工具。 */
	readonly withoutSwarm?: boolean;
}

/** 工作模式选项（由主进程模式注册表下发，不含提示词正文）。 */
export interface AgentModeOption {
	id: AgentMode;
	label: string;
	description: string;
	/** iconify class，如 icon-[solar--code-linear]。 */
	icon: string;
}

/** 个性化人设选项（由 coding-agent 注册表下发，不含提示词正文）。 */
export interface PersonaOption {
	id: string;
	label: string;
	description: string;
}

/** 个性化配置：选中的人设 id + 自定义指令文本。 */
export interface PersonalizationConfig {
	personaId: string;
	customPrompt: string;
}

export type DesktopSessionKind = "conversation" | "other";

/** Privacy-safe correlation only; never forwarded into Prompt metadata or model context. */
export interface DesktopSessionTraceContext {
	interactionId: string;
}

export type DesktopUserQuestionRequest = CodingAgentQuestionFunctionRequest;

export interface DesktopUserQuestionResolvedEvent {
	requestId: string;
	sessionId: string;
}

export interface DesktopPlanReviewResolvedEvent {
	requestId: string;
	sessionId: string;
}

export interface DesktopSandboxGrantResolvedEvent {
	requestId: string;
	sessionId: string;
}

export interface DesktopSessionApi {
	create(
		config: DesktopCodingAgentSessionConfig | undefined,
		kind: DesktopSessionKind,
		traceContext?: DesktopSessionTraceContext,
	): Promise<{ sessionId: string; sessionPath: string; cwd?: string; agentProfileId?: string }>;
	listProjects(): Promise<ProjectInfo[]>;
	listSessions(cwd: string): Promise<DesktopSessionHistoryInfo[]>;
	searchSessions(
		request: DesktopSessionSearchRequest,
		onEvent: (event: DesktopSessionSearchEvent) => void,
	): () => void;
	onSessionsChanged(
		handler: (payload: {
			cwd: string;
			sessionPath: string;
			session?: { id: string; cwd: string; firstMessage: string; modifiedAt: number };
		}) => void,
	): () => void;
	/** 回执：streaming 中带 streamingBehavior 的请求入 kernel 队列并立即返回 queued。 */
	prompt(
		sessionId: string,
		request: PromptRequest,
		traceContext?: DesktopSessionTraceContext,
	): Promise<RuntimeTurnPromptOutcome>;
	continue(sessionId: string): Promise<void>;
	retry(sessionId: string): Promise<void>;
	abort(sessionId: string): Promise<void>;
	/** kernel 输入队列快照。 */
	getQueueState(sessionId: string): Promise<RuntimeSessionQueueStateView>;
	/** 在当前回复自然结束后压缩上下文；空闲时立即从队列执行。 */
	queueContextCompaction(sessionId: string): Promise<{ status: "queued"; id?: string; pendingCount: number }>;
	removeQueuedMessage(sessionId: string, itemId: string): Promise<boolean>;
	recallQueuedMessage(sessionId: string, itemId: string): Promise<RuntimeRecalledQueuedMessage | null>;
	reorderQueuedMessages(sessionId: string, itemIds: string[]): Promise<void>;
	/** streaming 中打断当前回合并立刻以该条目开新回合；空闲时直接开新回合。不等待回合结束。 */
	sendQueuedMessageNow(sessionId: string, itemId: string): Promise<"promoted" | "started" | "missing">;
	/**
	 * 引导：running 时把该条目提升为 steering，在下一个工具间隙注入当前回合而不打断它；
	 * 空闲时没有回合可注入，直接以该条目开新回合。条目原样搬运，附图不丢。
	 */
	guideQueuedMessage(sessionId: string, itemId: string): Promise<"promoted" | "started" | "missing">;
	/** 解除 abort/error 后的队列暂停并继续逐条发送。 */
	resumeQueue(sessionId: string): Promise<void>;
	clearQueue(sessionId: string): Promise<void>;
	/** 清空 session 的 todo 列表（被锁定时返回 false）。 */
	clearTodos(sessionId: string): Promise<boolean>;
	subscribe(sessionId: string, handler: (event: SessionEvent) => void): Promise<() => void>;
	/**
	 * Subscribe with a history snapshot taken in the same step. `onSnapshot`
	 * runs before any event; the running Turn arrives as events from its start.
	 */
	attach(
		sessionId: string,
		handlers: {
			readonly onSnapshot: (snapshot: DesktopSessionAttachmentSnapshot) => void;
			readonly onEvent: (event: SessionEvent) => void;
		},
		/**
		 * 调用方已经持有的历史游标。与服务端当前历史一致时快照不再回传整份历史，
		 * 避免打开会话时同一份完整历史过两次 IPC。
		 */
		historyCursor?: HistoryCursor | null,
		options?: DesktopSessionAttachOptions,
	): Promise<() => void>;
	/** ask_user_question：监听主进程发来的提问请求（携 sessionId + questions）。 */
	onQuestionRequest(handler: (request: CodingAgentQuestionFunctionRequest) => void): () => void;
	/** 当前仍等待回答的问题快照，供 Renderer 初始化或重载后恢复真实状态。 */
	listPendingQuestions(): Promise<CodingAgentQuestionFunctionRequest[]>;
	/**
	 * 仍在等用户处理的会话路径快照：含提问、计划复核与 MCP 授权询问。
	 * 与上面的请求列表互补——调用方只关心「哪几个会话在等」，不关心具体是哪一类。
	 */
	listPendingQuestionPaths(): Promise<string[]>;
	/** 「等你处理」集合变化：带 sessionPath 与是否仍有待答。 */
	onPendingQuestionChanged(handler: (event: { sessionPath: string; hasPendingQuestion: boolean }) => void): () => void;
	/** 问题由用户、Agent、取消或中断解决后统一通知 Renderer 清理面板。 */
	onQuestionResolved(handler: (event: DesktopUserQuestionResolvedEvent) => void): () => void;
	/** 回传用户对某次提问的答案 / 取消。 */
	respondToQuestion(requestId: string, result: CodingAgentQuestionResult): Promise<void>;
	/** Plan 模式：读取会话当前的权限模式与最近一份计划。 */
	getPlanModeState(sessionId: string): Promise<CodingAgentPlanModeState>;
	/** Plan 模式：用户手势切换权限模式；收紧从下一轮生效，放宽立即生效。 */
	setPermissionMode(sessionId: string, permissionMode: CodingAgentPermissionMode): Promise<CodingAgentPlanModeState>;
	/** 目标模式：读取当前会话目标；没有目标时返回 null。 */
	getGoalState(sessionId: string): Promise<CodingAgentGoalSnapshot>;
	/** 创建目标并在会话空闲时立即开始执行。 */
	startGoal(sessionId: string, objective: string): Promise<CodingAgentGoalState>;
	/** 先暂停目标状态，再中断当前执行，避免自然停止竞态继续续跑。 */
	pauseGoal(sessionId: string, goalId: string): Promise<CodingAgentGoalState>;
	resumeGoal(sessionId: string, goalId: string): Promise<CodingAgentGoalState>;
	clearGoal(sessionId: string, goalId: string): Promise<null>;
	/** exit_plan_mode：监听主进程发来的计划审批请求。 */
	onPlanReviewRequest(handler: (request: CodingAgentPlanReviewRequest) => void): () => void;
	/** 当前仍等待审批的计划快照，供 Renderer 初始化或重载后恢复真实状态。 */
	listPendingPlanReviews(): Promise<CodingAgentPlanReviewRequest[]>;
	onPlanReviewResolved(handler: (event: DesktopPlanReviewResolvedEvent) => void): () => void;
	/** 回传用户对计划的审批结论（批准 / 退回修改 / 未决定）。 */
	respondToPlanReview(requestId: string, result: CodingAgentPlanReviewResult): Promise<void>;
	onMcpElicitationRequest(handler: (request: DesktopMcpElicitationRequest) => void): () => void;
	listPendingMcpElicitations(): Promise<DesktopMcpElicitationRequest[]>;
	onMcpElicitationResolved(handler: (event: DesktopMcpElicitationResolvedEvent) => void): () => void;
	respondToMcpElicitation(requestId: string, result: DesktopMcpElicitationResponse): Promise<void>;
	onMcpTasksChanged(handler: (event: DesktopMcpTasksChangedEvent) => void): () => void;
	listMcpTasks(sessionId?: string): Promise<DesktopMcpTask[]>;
	cancelMcpTask(id: string): Promise<boolean>;
	clearFinishedMcpTasks(sessionId: string): Promise<number>;
	getMcpAppSurface(id: string): Promise<DesktopMcpAppSurface | undefined>;
	callMcpAppTool(request: DesktopMcpAppToolCall): Promise<unknown>;
	readMcpAppResource(request: DesktopMcpAppResourceRead): Promise<unknown>;
	releaseMcpAppSurface(id: string): Promise<boolean>;
	onSandboxGrantRequest(handler: (request: CodingAgentSandboxAuthorizationFunctionRequest) => void): () => void;
	onSandboxGrantResolved(handler: (event: DesktopSandboxGrantResolvedEvent) => void): () => void;
	respondToSandboxGrant(requestId: string, decision: CodingAgentSandboxAuthorizationDecision): Promise<void>;
	/** 当前仍等待用户确认的沙箱权限请求快照，供 Renderer 初始化或重载后恢复真实状态。 */
	listPendingSandboxGrants(): Promise<CodingAgentSandboxAuthorizationFunctionRequest[]>;
	listSandboxGrants(sessionId: string): Promise<RuntimeSandboxGrantInfo[]>;
	revokeSandboxGrant(sessionId: string, grantId: string): Promise<boolean>;
	revokeAllSandboxGrants(sessionId: string): Promise<number>;
	/** 清除指定 session 中所有已结束的后台任务，返回清除数量。 */
	clearFinishedBackgroundTasks(sessionId: string): Promise<number>;
	/** 用户从 UI 手动终止运行中的后台任务；成功后 agent 会收到 task-notification。 */
	killBackgroundTask(sessionId: string, taskId: string): Promise<boolean>;
	/** 读取指定后台任务的完整输出（不推进 agent 的 task_output 游标）。 */
	readBackgroundTaskOutput(sessionId: string, taskId: string): Promise<string>;
	/** 中断运行中的子代理（explorer 等）。 */
	interruptSubagent(sessionId: string, target: string): Promise<boolean>;
	getSessionPath(sessionId: string): Promise<string | undefined>;
	updateSettings(sessionId: string, partialSettings: SettingsPatch): Promise<void>;
	setExecutionMode(sessionId: string, mode: SessionExecutionMode): Promise<void>;
	setGlobalExecutionMode(mode: SessionExecutionMode): Promise<void>;
	/**
	 * 写入「新会话默认工作模式」（desktop-config 的 defaultAgentMode）。
	 * 通道名保留历史名字；它不影响任何已存在的会话。
	 */
	setGlobalAgentMode(mode: AgentMode): Promise<void>;
	/** 订阅默认工作模式变更广播：仅用于多窗口新会话页 toggle 同步显示。 */
	onAgentModeChanged(handler: (mode: AgentMode) => void): () => void;
	setGlobalThinkingLevel(level: string): Promise<void>;
	getGlobalThinkingLevel(): Promise<string>;
	getPersonas(): Promise<PersonaOption[]>;
	/** 工作模式注册表：新会话页 toggle 遍历渲染，新增模式无需改 UI。 */
	getAgentModes(): Promise<AgentModeOption[]>;
	getPersonalization(): Promise<PersonalizationConfig>;
	setPersonalization(input: PersonalizationConfig): Promise<void>;
	getState(sessionId: string): Promise<DesktopSessionStateSnapshot>;
	getMessages(sessionId: string): Promise<Message[]>;
	getFullHistory(sessionId: string): Promise<HistoryEntry[]>;
	/**
	 * 只要一段历史：带上已看到的游标，返回 `unchanged` 或只含新增条目。
	 * 长会话每回合结束时用这条替代 {@link getFullHistory}，避免整份重传与整表重算。
	 */
	getHistorySince(sessionId: string, cursor: HistoryCursor | null): Promise<HistoryDelta>;
	/** 从末尾按回合边界分页读取历史，避免超大旧会话一次 IPC 克隆整份历史。 */
	getHistoryPage(sessionId: string, request?: DesktopHistoryPageRequest): Promise<DesktopHistoryPage>;
	/** Prepare re-edit: set leaf to parent of user entry; returns text. Call before prompt. */
	navigateForEdit(sessionId: string, entryId: string): Promise<{ text: string; cancelled: boolean }>;
	/** Switch leaf to tip of subtree at entryId (sibling branch view). */
	switchBranch(sessionId: string, entryId: string): Promise<{ leafId: string }>;
	/** Permanently delete one message while preserving subsequent messages. */
	deleteMessage(sessionId: string, entryId: string): Promise<{ leafId: string | null }>;
	/** Remove the last user turn before sending its edited replacement. */
	replaceLastUserMessage(sessionId: string, entryId: string): Promise<{ leafId: string | null }>;
	/** Export fork as new session file; current session unchanged. */
	forkSession(sessionId: string, entryId: string): Promise<{ path: string; text: string }>;
	delete(sessionPath: string): Promise<void>;
	rename(sessionPath: string, name: string): Promise<void>;
	/** Persist a host-only custom entry (e.g. plugin UI turn); ignored by model context. */
	appendMetadata(sessionId: string, customType: string, data?: unknown): Promise<void>;
	autoTitle(sessionId: string, userText: string, assistantText: string): Promise<string | null>;
	/**
	 * 输入预测：基于最近几轮对话文本，预测用户下一个可能输入的 prompt，返回 0-3 条
	 * 建议。模型/key 不可用、出错或对话已收尾时返回空数组。
	 */
	nextPromptSuggestions(sessionId: string, conversation: string): Promise<string[]>;
	dispose(sessionId: string): Promise<void>;
	/** Snapshot of session paths currently in the agent loop. */
	listRunning(): Promise<string[]>;
	/**
	 * 仍有工蜂在干活的蜂巢对应的蜂后会话路径。蜂后自身可以已经空闲，
	 * 所以这些路径不在 {@link listRunning} 里。
	 */
	listSwarmWorking(): Promise<string[]>;
	/**
	 * 当前有会话在跑的项目 cwd（去重）。会话文件路径无法反推所属项目（默认落在
	 * 按 cwd 编码的分片目录里，编码不可逆），需要项目粒度的运行态时用这个。
	 */
	listRunningCwds(): Promise<string[]>;
	/** Subscribe to running-set changes. Fires for each toggle (running=true|false). */
	onRunningChanged(
		handler: (payload: {
			sessionPath: string;
			running: boolean;
			sessionId?: string;
			reason?: "agent_end" | "aborted" | "error";
			/** Working directory of an interactive session; absent for sessions this window did not open. */
			cwd?: string;
		}) => void,
	): () => void;
	/** 订阅「工蜂还在干活的蜂巢」会话路径集合变化（全量快照）。 */
	onSwarmWorkingChanged(handler: (sessionPaths: string[]) => void): () => void;
	/**
	 * 清空默认「对话」或 Claw 项目的全部会话（保留产物），按 scope 分流（物理 cwd 分家）：
	 * - "conversation"：清桌面「对话」cwd 的 .astravia/sessions
	 * - "claw"：清 IM cwd 的 .astravia/sessions
	 * 主进程会先 dispose 本 scope 涉及的 session handle；若该 scope 仍有运行中的会话则抛错拒绝。
	 */
	clearDefaultConversation(scope: "conversation" | "claw"): Promise<void>;
	/**
	 * 清空默认「对话」或 Claw 项目 cwd 下的产物文件（保留 .astravia 目录，会话不受影响）。
	 */
	clearDefaultArtifacts(scope: "conversation" | "claw"): Promise<void>;
	/**
	 * Open a session for read-only viewing. Does NOT acquire the
	 * session-file lock, so IM-owned sessions (sidecar may be actively
	 * writing) can be viewed live without conflict.
	 */
	openViewer(path: string): Promise<{ history: HistoryEntry[] }>;
	/**
	 * 只读会话文件尾部，用于首屏快速预览。返回的 `truncated` 为 true 时，
	 * 调用方应在拿到完整历史后用 `openViewer` 替换这份片段。
	 */
	openViewerTail(path: string, tailBytes?: number): Promise<{ history: HistoryEntry[]; truncated: boolean }>;
	/**
	 * 只让主进程把这份历史读进缓存，不回传内容。悬停预取用它，避免把整份历史
	 * 结构化克隆进渲染进程后又立刻丢弃。
	 */
	prefetchViewer?(path: string): Promise<void>;
	/**
	 * Subscribe to live updates for a viewer-mode session. Handler fires
	 * whenever the underlying .jsonl is written, carrying only the entries
	 * appended since the previous push (`mode: "delta"`); `mode: "full"`
	 * means the caller must replace what it has (rewrite, truncation, or a
	 * cursor the main process could not honour). Returns an unsubscribe
	 * function — caller MUST call it on unmount to release the fs.watch.
	 */
	subscribeViewer(path: string, handler: (delta: HistoryDelta) => void): Promise<() => void>;
}
