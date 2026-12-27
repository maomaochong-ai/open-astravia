import type {
	RuntimeAgentDefinition,
	RuntimeAgentDefinitionSourceRef,
	RuntimeAgentRuntime,
	RuntimeAgentRuntimeOptions,
} from "../agents/index.js";
import type { ErrorEvent, SessionConfig, SessionEvent, SessionExecutionMode } from "../contracts.js";
import type { RuntimeObservationPort, RuntimeObservationPublisher } from "../observation/index.js";
import type { RuntimeHostAgentBackendRetirement, RuntimeHostAgentBackendRevision } from "./agent-backend-admission.js";
import type { RuntimeHostSessionBackend } from "./session-backend.js";
import type {
	RuntimeSessionConfigurationController,
	RuntimeSessionContextController,
	RuntimeSessionContextDeliveryController,
	RuntimeSessionContextUsageView,
	RuntimeSessionConversationController,
	RuntimeSessionConversationView,
	RuntimeSessionEventStream,
	RuntimeSessionExecutionController,
	RuntimeSessionExecutionObservationStream,
	RuntimeSessionExtensionHost,
	RuntimeSessionHistoryController,
	RuntimeSessionHistoryReader,
	RuntimeSessionIdentityLifecycle,
	RuntimeSessionMetadataController,
	RuntimeSessionModelController,
	RuntimeSessionModelView,
	RuntimeSessionQueueController,
	RuntimeSessionStateReader,
	RuntimeSessionToolController,
	RuntimeSessionTurnControl,
	RuntimeSessionWorkspaceView,
} from "./session-ports.js";
import type {
	RuntimeHostPathServices,
	RuntimeQueueSidecarStore,
	RuntimeSandboxGrantStore,
	RuntimeSessionAccessResolver,
	RuntimeSessionCatalog,
	RuntimeSessionFileHistoryReader,
	RuntimeSharedModelController,
} from "./session-services.js";

/** RuntimeHost 为一个活动 Session 持有的完整 Port 装配与宿主 overlay。 */
export interface RuntimeHostSessionRecord {
	lifecycle: RuntimeSessionIdentityLifecycle;
	historyReader: RuntimeSessionHistoryReader;
	historyController: RuntimeSessionHistoryController;
	executionController: RuntimeSessionExecutionController;
	workspaceView: RuntimeSessionWorkspaceView;
	extensionHost: RuntimeSessionExtensionHost | undefined;
	configurationController: RuntimeSessionConfigurationController;
	contextController: RuntimeSessionContextController | undefined;
	contextDeliveryController: RuntimeSessionContextDeliveryController | undefined;
	contextUsageView: RuntimeSessionContextUsageView | undefined;
	conversationView: RuntimeSessionConversationView | undefined;
	conversationController: RuntimeSessionConversationController | undefined;
	executionObservationStream: RuntimeSessionExecutionObservationStream | undefined;
	toolController: RuntimeSessionToolController | undefined;
	modelController: RuntimeSessionModelController;
	modelView: RuntimeSessionModelView;
	turnControl: RuntimeSessionTurnControl;
	eventStream: RuntimeSessionEventStream;
	stateReader: RuntimeSessionStateReader;
	/** 可选能力：backend 不提供时相应队列/落盘功能静默降级。 */
	queueController: RuntimeSessionQueueController | undefined;
	metadataController: RuntimeSessionMetadataController | undefined;
	executionMode: SessionExecutionMode;
	/** 宿主已接受、等待下一 Turn 发布到 Session runtime 的统一配置 overlay。 */
	pendingConfiguration: {
		executionMode: SessionExecutionMode | undefined;
		hasExecutionMode: boolean;
	};
}

/**
 * Per-session buffer of the currently-streaming LLM call's raw events.
 *
 * The runtime persists assistant messages to the JSONL history only on
 * `message_end`. So if a renderer disconnects mid-stream and reconnects
 * (e.g. user switches sessions and switches back), `getFullHistory` returns
 * nothing for the in-flight assistant, and a fresh `subscribe()` only forwards
 * future events. Without this buffer, all text/thinking/tool-call events
 * received before reconnection would be lost.
 *
 * Events retain their original order and original AssistantMessageEvent payload.
 * They are cleared when the corresponding assistant message is durably appended
 * (its `usage.update`). `isActive` flips on at `agent_start` and off at
 * `agent_end`.
 */
export interface InFlightBuffer {
	/** Events of the running Turn from `conversation.turn.started` on, for whole-Turn replay. */
	turn?: { readonly turnId: string; readonly events: SessionEvent[] };
	turnStartedAt: number;
	events: SessionEvent[];
	isActive: boolean;
	terminalReason: RunningChangedReason | undefined;
}

/**
 * running-changed 广播的回合结束语义。仅 "agent_end"（自然结束）会触发 renderer
 * 侧的消息队列出队；"aborted" / "error" 保留队列不出队。session 销毁等非回合结束
 * 的 markRunning(false) 不带 reason（undefined）。
 */
export type RunningChangedReason = "agent_end" | "aborted" | "error";

export interface RuntimeHostCompositionContext {
	/** 唯一 RuntimeHost 拥有的多主 Agent 控制面。 */
	readonly agents: RuntimeAgentRuntime;
	/** Host 与下挂 Agent/产品 Composition 共用的根观测发布器。 */
	readonly observationPublisher: RuntimeObservationPublisher;
}

export interface RuntimeHostAgentInstallationOptions {
	readonly source: RuntimeAgentDefinitionSourceRef;
	readonly definition: RuntimeAgentDefinition;
	/** Backend 可同步或异步建立；建立完成前 Definition 不会进入发现面。 */
	readonly createBackend: (
		context: RuntimeHostCompositionContext,
	) => RuntimeHostSessionBackend | Promise<RuntimeHostSessionBackend>;
	readonly catalog?: RuntimeSessionCatalog;
	/** 默认 true；共享 Backend 应显式设为 false 并由外部组合根关闭。 */
	readonly ownsBackend?: boolean;
}

export interface RuntimeHostAgentInstallationRetirement {
	readonly definitionRemoved: boolean;
	readonly backendRetirement?: RuntimeHostAgentBackendRetirement;
}

export interface RuntimeHostAgentInstallation {
	readonly agentId: string;
	readonly definitionRevisionId: string;
	readonly backendRevision: RuntimeHostAgentBackendRevision;
	/** 只退休本安装仍拥有的 current revisions；被后续更新替换时不会误删新版本。 */
	retire(): RuntimeHostAgentInstallationRetirement;
}

/** 打开既有会话前交给组合根换算的请求；只含定位持久化文件所需的字段。 */
export interface RuntimeSessionPathResolveRequest {
	readonly sessionPath: string;
	readonly sessionDir?: string;
}

export interface RuntimeHostOptions {
	/**
	 * 会话组合后端。生产宿主应在 Composition Root 显式注入；未注入时只有
	 * 不涉及创建会话的目录/历史操作可用。
	 */
	sessionBackend?: RuntimeHostSessionBackend;
	/**
	 * 需要使用 Host 内置 Agent 控制面的 Backend 应通过 factory 创建。
	 * 与 sessionBackend 互斥；factory 返回的 Backend 生命周期归 RuntimeHost 所有。
	 */
	createSessionBackend?: (context: RuntimeHostCompositionContext) => RuntimeHostSessionBackend;
	/** Agent 控制面的 Registry、ID 与 Compiler 配置；观测统一由 RuntimeHost 注入。 */
	agentRuntimeOptions?: Omit<RuntimeAgentRuntimeOptions, "observationPort" | "observationPublisher">;
	/** 根观测端口。直接注入时生命周期归 Host；共享端口应改为注入 observationPublisher。 */
	observationPort?: RuntimeObservationPort;
	/** 嵌入既有观测树时注入根 Publisher；与 observationPort 互斥。 */
	observationPublisher?: RuntimeObservationPublisher;
	/** 离线会话列表、重命名和文件删除。 */
	sessionCatalog?: RuntimeSessionCatalog;
	/** 不获取写锁的同步会话文件读取器。 */
	sessionFileHistoryReader?: RuntimeSessionFileHistoryReader;
	/** 既有会话文件到宿主可用能力的显式映射。 */
	sessionAccessResolver?: RuntimeSessionAccessResolver;
	/**
	 * 把请求打开的会话文件换成 Backend 实际会打开的文件（如旧格式导入后的新文件）。
	 * Host 按换算后的路径复用已打开的 Session，避免同一会话被组合两次；同一请求路径
	 * 的并发调用只触发一次。未注入时按原路径打开。
	 */
	resolveSessionPath?: (request: RuntimeSessionPathResolveRequest) => Promise<string>;
	/** 进程级共享模型资源。 */
	sharedModelController?: RuntimeSharedModelController;
	/** Platform path and directory operations. Omit in non-filesystem hosts. */
	pathServices?: RuntimeHostPathServices;
	/** Platform-owned persistence for queued input snapshots. */
	queueSidecarStore?: RuntimeQueueSidecarStore;
	/** Platform-owned session sandbox grants. */
	sandboxGrantStore?: RuntimeSandboxGrantStore;
	/**
	 * 最终会话错误的宿主观察端口。事件已通过产品层重试包装，适合接入日志、
	 * telemetry 等旁路；观察端抛错不会影响会话执行或事件分发。
	 */
	sessionErrorObserver?: (event: ErrorEvent) => void;
	/** 自动压缩生命周期的宿主观察端口；观察端抛错不会影响会话执行或事件分发。 */
	sessionCompactionObserver?: (
		event: Extract<SessionEvent, { readonly type: "compaction.start" | "compaction.end" }>,
	) => void;
	/** 会话没有显式指定模式、且尚未加载时调用；恢复既有会话时 config.sessionPath 有值。 */
	getDefaultExecutionMode?: (config: SessionConfig) => SessionExecutionMode | Promise<SessionExecutionMode>;
	sandboxHostPath?: string;
	linuxBubblewrapPath?: string;
	macosSandboxExecPath?: string;
	/**
	 * Astravia 远端服务 URL。宿主进程显式注入后，下挂的 createAgentSession 不会再
	 * 回退到 coding-agent 内置的 LAN 默认值，避免主进程内 desktop-app 路径
	 * （env-injected URL）与 SDK 路径（硬编码 URL）"半边大脑"。
	 */
	serverUrl?: string;
}
