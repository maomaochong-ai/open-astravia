import type { Disposable } from "./disposable.js";
import type { GenerationMetricsSnapshot } from "./generation-metrics.js";

export interface ConversationState {
	/** Active session runtimeId, or null when no conversation is active. */
	id: string | null;
	cwd: string | null;
	sessionPath: string | null;
	model: string | null;
	isStreaming: boolean;
}

export interface ConversationMessage {
	id: string;
	role: "user" | "assistant" | "compaction";
	text: string;
	timestamp?: number;
	/**
	 * 这条助手消息里调用过的工具名（去重，按首次出现顺序）。没有调用工具时省略。
	 * 来自对话记录本身，打开历史会话同样有，插件可据此判断「这个会话做过某类事」。
	 * Plugin API `^2.14.0`；旧宿主不提供这个字段。
	 */
	toolNames?: string[];
}

export type ConversationEvent =
	| { type: "turn-start" }
	| { type: "turn-end"; stopReason: string }
	| { type: "message-added"; message: ConversationMessage }
	| { type: "message-updated"; delta: string }
	/**
	 * 模型还在生成这次调用，流式参数已解析出新的键。
	 *
	 * 用它做「agent 正在动某个目标」这类实时 UI：`edit` / `write` 真正耗时的是
	 * 生成参数（一整份文件正文），执行只要几毫秒，等 `tool-call-start` 到手时活
	 * 已经干完了。目标路径通常是参数里的第一个键，所以能提前几秒拿到。
	 *
	 * 天然是残缺的：后面的键还没到，正在生成的那个键也不含在内。要权威全量参数
	 * 请用 `tool-call-start`。同一次调用会随键数增长发多次，不会逐 token 发。
	 */
	| { type: "tool-call-args"; toolCallId: string; toolName: string; args: Record<string, unknown> }
	| { type: "tool-call-start"; toolCallId: string; toolName: string; args?: Record<string, unknown> }
	| { type: "tool-call-end"; toolCallId: string; toolName: string; isError: boolean }
	| { type: "conversation-changed"; conversation: ConversationState }
	| { type: "queue-changed"; queue: ConversationQueueState };

/** 会话输入队列快照：排队中的 prompt 与暂停状态。 */
export interface ConversationQueueState {
	/** abort/error 后队列暂停；恢复由用户在宿主 UI 操作。 */
	paused: boolean;
	items: Array<{ id: string; displayText: string }>;
}

/**
 * sendPrompt 的回执。streaming 中发送不再静默排队：返回 `queued` 与
 * 队列条目 id，插件可结合 `queue-changed` 事件呈现「已排队/已发出/被移除」状态。
 */
export interface SendPromptResult {
	status: "sent" | "queued" | "failed";
	error?: { message: string };
	queueItemId?: string;
}

/** createSession 的可选项。 */
export interface CreateSessionOptions {
	/**
	 * false 时会话照常创建并设为活跃，但宿主停留在当前路由（后台任务用）。
	 * 默认 true：与用户在新会话页手动发送的观感一致，发出去就进对话页。
	 */
	navigate?: boolean;
}

export type PluginConversationTurnSource = "voice" | "text" | "suggestion";

export type PluginConversationTurnStatus = "running" | "done" | "partial" | "failed" | "cancelled";

export type PluginConversationTurnPhase = "observing" | "planning" | "acting" | "summarizing";

export interface PluginConversationTurnAction {
	readonly id?: string;
	readonly text: string;
	readonly status: "pending" | "running" | "done" | "confirm" | "failed" | "skipped";
	readonly kind?: string;
	readonly note?: string;
}

export interface PluginConversationTurnArtifact {
	readonly kind: "markdown" | "file" | "agentSession" | "other";
	readonly name?: string;
	readonly path?: string;
}

/**
 * A UI-only turn shown in the conversation timeline by a plugin (for example Farsight).
 * It never enters model context and does not trigger a host Agent turn.
 */
/** 指向插件在对话区独立记录页里的记录（`ctx.ui.openRecordView`）。 */
export interface PluginConversationTurnRecordRef {
	readonly recordType: string;
	readonly recordId: string;
	readonly title?: string;
}

export interface PluginConversationTurn {
	readonly id: string;
	readonly pluginId: string;
	readonly source: PluginConversationTurnSource;
	readonly goal: string;
	readonly phase?: PluginConversationTurnPhase;
	readonly actions: readonly PluginConversationTurnAction[];
	readonly reply: string;
	readonly status: PluginConversationTurnStatus;
	readonly startedAt: number;
	readonly endedAt?: number;
	readonly artifacts?: readonly PluginConversationTurnArtifact[];
	readonly recordRef?: PluginConversationTurnRecordRef;
	readonly error?: string;
}

export interface PresentPluginConversationTurnOptions {
	/** Workspace used to create/reuse a conversation when none is active. */
	readonly workspaceCwd?: string;
	/** Persist the finished turn into the session history so it survives reopen. */
	readonly persist?: boolean;
	/**
	 * Runtime id of the conversation this turn belongs to. When omitted the turn follows the
	 * currently active conversation; when provided it keeps the conversation the task started in.
	 */
	readonly sessionId?: string;
}

export interface PluginConversationApi {
	/**
	 * Send a prompt into the active conversation (renders as a user turn).
	 * Streaming 中会进入会话队列并立即 resolve `{ status: "queued" }`；
	 * 队列在本轮自然停止点接力消费，abort/error 后暂停待用户处置。
	 *
	 * 没有活跃会话时抛错。插件若想在这种情况下也把话说出去，先 {@link createSession}。
	 */
	sendPrompt(text: string): Promise<SendPromptResult>;
	/**
	 * Create a conversation in `cwd` and make it active, resolving once it is ready
	 * to receive prompts — `await createSession(cwd)` 后可以直接 {@link sendPrompt}。
	 *
	 * 用于宿主此刻没有活跃会话的场景（例如用户停在新会话页，插件侧却已经产生了要
	 * 交给 agent 的工作）。已有活跃会话时照样新建一个，不做复用判断——要不要新开由
	 * 插件按自己的语义决定。
	 *
	 * 执行模式跟随宿主当前选择，插件不感知。
	 */
	createSession(cwd: string, options?: CreateSessionOptions): Promise<ConversationState>;
	/** Fill the input bar without sending; the user can edit and send. */
	insertText(text: string): void;
	/**
	 * Open a persisted session record in the host conversation viewer, like a swarm worker record.
	 * Requires `agent.session.read`. Plugin API `^2.27.0`; check before calling on older hosts.
	 */
	openSessionRecord?(path: string, title?: string): void;
	/**
	 * Best available workspace directory for background work: active session, current route
	 * workspace, or the default project. Requires `agent.session.write`.
	 */
	getWorkspaceCwd?(): string | null;
	/** Abort the active conversation's current turn. */
	abort(): Promise<void>;
	/**
	 * 当前活动会话此刻的消息，旧的在前；`limit` 只取最后几条。没有活动会话时为空数组。
	 * 与 `useConversationMessages()` 同源，给拿不到 hook 的地方（点击回调、`activate()`）一次性读用。
	 * 需要 `agent.session.read`。Plugin API `^2.16.0`；旧宿主上为 `undefined`。
	 */
	getMessages(options?: { readonly limit?: number }): ConversationMessage[];
	/**
	 * Present a UI-only turn in the active conversation timeline. Hosts without this optional
	 * method ignore plugin turns; plugins should treat failures as non-fatal presentation errors.
	 * Plugin API `^2.28.0`.
	 */
	presentTurn?(turn: PluginConversationTurn, options?: PresentPluginConversationTurnOptions): Promise<void>;
	/**
	 * Subscribe to real-time conversation events. The listener is replayed one
	 * `conversation-changed` with the current state right after subscribing (in a
	 * microtask), so logic keyed off the active conversation — e.g. deciding
	 * whether an activity tab belongs in the tab bar for this cwd — runs without
	 * waiting for the next session switch.
	 */
	on(listener: (event: ConversationEvent) => void): Disposable;
	/**
	 * 当前活动会话的生成指标快照（首字延迟、tok/s、token 用量），口径见 {@link GenerationMetricsSnapshot}。
	 * 需要 `agent.session.metrics`（或 `agent.session.read`）。Plugin API `^2.12.0`；旧宿主上为 `undefined`。
	 */
	getGenerationMetrics(): GenerationMetricsSnapshot;
	/**
	 * 订阅生成指标。生成中宿主限频推送（约每 250ms 一次），阶段切换、调用结束、切换会话时立即推送；
	 * 订阅后在微任务里回放一次当前快照。权限与版本要求同 {@link getGenerationMetrics}。
	 */
	onGenerationMetrics(listener: (snapshot: GenerationMetricsSnapshot) => void): Disposable;
}
