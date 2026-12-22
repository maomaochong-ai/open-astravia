import type { Api, Model } from "@astravia/ai";
import type { EcosystemHookAdapterFactory, HookConfigLayer } from "@astravia/ecosystem-adapter";
import type {
	RuntimeAgentDefinition,
	RuntimeAgentDefinitionSourceRef,
	RuntimeAgentRuntime,
	RuntimeObservationHubIssue,
	RuntimeObservationPort,
	RuntimeObservationPublisher,
	RuntimeObservationRouteOptions,
	SessionConfig,
} from "@astravia/runtime-core";
import type { AgentCoreTurnEngineOptions } from "@astravia/runtime-core/kernel";
import type {
	SessionExtensionDefinition,
	SessionExtensionFunctionSource,
} from "@astravia/runtime-core/session-extensions";
import type { McpRuntimeToolSource } from "@astravia/runtime-mcp";
import type { ConversationOwnershipManager } from "@astravia/runtime-storage/conversation";
import type { SubagentTypeRegistryLike } from "@astravia/runtime-subagents";
import type { CodingToolResultPolicy } from "@astravia/runtime-tools";
import type { CodemodeLevel, CodemodeSandboxAssets } from "../../features/codemode/index.js";
import type { CodingAgentKnowledgeRuntime } from "../../features/knowledge/contracts.js";
import type { CodingAgentSessionAssistancePreferenceReader } from "../../features/session-assistance/session-assistance-contract.js";
import type { CodingAgentTodoRuntime } from "../../features/todo/contracts.js";
import type { CodingAgentMemoryRolloverRuntime } from "../../memory/index.js";
import type { ModelInputImageProcessor } from "../../model-context/image-normalization.js";
import type { CodingAgentModePromptResolver } from "../../model-context/system-prompt-sources.js";
import type { ConversationScenario } from "../../profiles/index.js";
import type {
	CodingAgentCompactionExtensionRuntime,
	CodingAgentCompactionRuntimeOptions,
	CodingAgentContextRuntimeFactory,
	CodingAgentExtensionToolSource,
	CodingAgentPluginMcpRuntime,
	CodingAgentPluginRuntimeSource,
	CodingAgentPromptResourceResolver,
	CodingAgentPromptResourceSource,
	CodingAgentPromptSettingsSource,
	CodingAgentRuntimeModelSource,
	CodingAgentSystemPromptOptionsResolver,
	CodingAgentToolActivation,
} from "../../runtime-contracts/index.js";
import type { CodingAgentConversationPersistenceFactory } from "./conversation-persistence.js";
import type { CodingAgentMemoryRuntimeFactoryOptions } from "./memory-runtime.js";
import type { CodingAgentRuntimeHostModelSettings, CodingAgentRuntimeHostRetrySettings } from "./runtime-host.js";
import type { CodingAgentRuntimeSessionOptions } from "./runtime-session-options.js";
import type { CodingAgentSessionExecutionEnvironmentFactory } from "./session-execution-environment.js";
import type {
	CodingAgentSubagentChildFactory,
	CodingAgentSubagentChildFactoryContext,
	CodingAgentSubagentProfile,
	CodingAgentSubagentWorkspacePort,
} from "./subagent.js";
import type { CodingAgentToolEnvironmentFactory } from "./tool-environment.js";

export type {
	CodingAgentKnowledgePage,
	CodingAgentKnowledgeQueryOperations,
	CodingAgentKnowledgeRuntime,
	CodingAgentKnowledgeWriteOperations,
} from "../../features/knowledge/contracts.js";
export type { CodingAgentMemoryRuntimeFactoryOptions } from "./memory-runtime.js";

export interface CodingAgentRuntimeEnvironmentOptions {
	readonly cwd?: string;
	readonly agentDir?: string;
	readonly scenario?: ConversationScenario;
}

export interface CodingAgentRuntimeConversationOptions {
	/** 由宿主持久化工厂解释的 Conversation 根目录上下文。 */
	readonly conversationDir: string;
	/** 为每个 Composition 创建独占持久化端口；Composition 负责关闭。 */
	readonly createConversationPersistence: CodingAgentConversationPersistenceFactory;
	/** 可选的进程级会话所有权；与 Repository 单次写锁相互独立。 */
	readonly conversationOwnershipManager?: ConversationOwnershipManager;
}

export interface CodingAgentRuntimeModelOptions {
	readonly modelRegistry: CodingAgentRuntimeModelSource;
	readonly initialModel: NonNullable<SessionConfig["model"]>;
	readonly initialThinkingLevel: NonNullable<SessionConfig["thinkingLevel"]>;
	readonly streamFn?: AgentCoreTurnEngineOptions["streamFn"];
	/**
	 * Where one Session model call actually goes, for example through a local gateway a plugin runs.
	 * Asked on every call because a Session keeps a snapshot of its model; an endpoint stored there
	 * would outlive the gateway. Applies to the Session's Turn calls and to compaction decisions only:
	 * calls without a sessionId, titles and next-prompt suggestions keep the model as configured.
	 */
	readonly resolveModelForCall?: (model: Model<Api>) => Model<Api>;
	/** 模型图片处理由最终平台选择；缺省时安全省略图片，不隐式选择 Node 实现。 */
	readonly modelInputImageProcessor?: ModelInputImageProcessor;
}

export interface CodingAgentRuntimeToolOptions {
	/** 平台工具环境由最终宿主显式选择；Coding Agent 不提供 Node 默认实现。 */
	readonly createToolEnvironment: CodingAgentToolEnvironmentFactory;
	/** 为每个 Session 创建独占的命令、后台任务与 sandbox 宿主环境。 */
	readonly createSessionExecutionEnvironment: CodingAgentSessionExecutionEnvironmentFactory;
	/** 大结果如何投影由宿主显式选择；缺省保留完整结果且不产生环境副作用。 */
	readonly codingToolResultPolicy?: CodingToolResultPolicy;
	readonly activation?: CodingAgentToolActivation;
	/** Knowledge 的查询与写入实现由最终宿主选择；缺省时不注册 Knowledge Tool。 */
	readonly knowledgeRuntime?: CodingAgentKnowledgeRuntime;
	/** 仅用于保留宿主既有系统提示词合同；不会把名称对应的工具加入可执行 Tool Frame。 */
	readonly systemPromptAdvertisedToolNames?: readonly string[];
	readonly mcpSource?: McpRuntimeToolSource;
	readonly tokenBudget?: number;
	readonly reservedOutputTokens?: number;
	/** Host-resolved process-wide OCR concurrency. */
	readonly ocrMaxConcurrent?: number;
}

export interface CodingAgentRuntimeSubagentOptions {
	/** 仅 Root Profile 启用；子 Session 必须显式关闭，保持单层委派。 */
	readonly enableSubagents?: boolean;
	readonly subagentMaxConcurrent?: number;
	/** 运行时实时读取的子代理类型注册表；注册变化影响后续 spawn，不重建当前 Session。 */
	readonly subagentTypeRegistry?: SubagentTypeRegistryLike<CodingAgentSubagentProfile>;
	readonly createSubagentId?: () => string;
	readonly subagentPathPort?: {
		dirname(path: string): string;
		join(...parts: readonly string[]): string;
	};
	/** Host-owned workspace lease provider for definitions that request isolation. */
	readonly subagentWorkspacePort?: CodingAgentSubagentWorkspacePort;
	/** 子代理 Child 创建的产品边界；未提供时使用 Coding Agent Child Composition。 */
	readonly createSubagentChildFactory?: (
		context: CodingAgentSubagentChildFactoryContext,
	) => CodingAgentSubagentChildFactory;
}

export interface CodingAgentRuntimePromptOptions {
	/** 会话创建前由宿主探测并固化的工作区事实；Prompt Runtime 不直接读取文件系统。 */
	readonly workspaceFacts?: string;
	/** 为每个 Session 创建资源与设置事实源；文件与环境实现由最终宿主选择。 */
	readonly createPromptRuntimeSources?: (
		context: CodingAgentPromptRuntimeSourceContext,
	) => Promise<CodingAgentPromptRuntimeSources>;
	/** 已由宿主 Bootstrap 加载的共享动态资源；必须与 promptSettingsSource 同时提供。 */
	readonly promptResourceSource?: CodingAgentPromptResourceSource;
	/** 已由宿主 Bootstrap 加载的共享设置；必须与 promptResourceSource 同时提供。 */
	readonly promptSettingsSource?: CodingAgentPromptSettingsSource;
	/** 优先使用会话工厂，避免有状态 ResourceLoader / TodoStore 被多个 Session 共享。 */
	readonly createPromptResourceResolver?: (
		sessionOptions: CodingAgentRuntimeSessionOptions,
		todoRuntime: CodingAgentTodoRuntime,
	) => CodingAgentPromptResourceResolver;
	/** 无状态解析器的兼容入口。 */
	readonly resolvePromptResource?: CodingAgentPromptResourceResolver;
	/** 为每个 Session 创建调用级系统提示词来源。 */
	readonly createSystemPromptOptionsResolver?: (
		sessionOptions: CodingAgentRuntimeSessionOptions,
	) => CodingAgentSystemPromptOptionsResolver;
	/** 无状态系统提示词来源的兼容入口。 */
	readonly resolveSystemPromptOptions?: CodingAgentSystemPromptOptionsResolver;
	/**
	 * 工作模式 id → mode 提示词正文的宿主解析器（修订）。
	 *
	 * 模式注册表归宿主所有（desktop 的 `main/agent-modes`）；不提供即等于任何 agentMode
	 * 都不追加 `core.mode` block，CLI / SDK 宿主的默认行为。
	 */
	readonly resolveModePrompt?: CodingAgentModePromptResolver;
}

export interface CodingAgentPromptRuntimeSourceContext {
	readonly sessionOptions: CodingAgentRuntimeSessionOptions;
	readonly cwd: string;
	readonly agentDir?: string;
	readonly scenario: ConversationScenario;
	/** Plugin-owned Skill paths folded into the first resource load to avoid a second full scan. */
	readonly runtimeSkillPaths: readonly string[];
}

export interface CodingAgentPromptRuntimeSources {
	readonly resourceSource: CodingAgentPromptResourceSource;
	readonly settingsSource: CodingAgentPromptSettingsSource;
	/**
	 * 远程项目的资源刷新经 SSH 扫描，通常要数秒到数十秒。置位后 Turn admission
	 * 不等待刷新：本轮沿用上一次快照，后台扫描完成后从下一次 admission 生效。
	 */
	readonly deferredResourceRefresh?: boolean;
}

export interface CodingAgentRuntimePluginOptions {
	/** 为每个 Session 绑定动态 Plugin Provider 与 Continuation bridge。 */
	readonly createPluginRuntime?: (
		sessionOptions: CodingAgentRuntimeSessionOptions,
	) => CodingAgentPluginRuntimeSource | undefined;
	/** 为每个 Session 创建仅承载插件动态 Server 的 MCP Runtime；不得复用共享文件 MCP Source。 */
	readonly createPluginMcpRuntime?: (context: {
		readonly cwd: string;
		readonly agentDir?: string;
		readonly sessionOptions: CodingAgentRuntimeSessionOptions;
	}) => Promise<CodingAgentPluginMcpRuntime>;
}

export interface CodingAgentRuntimeExtensionOptions {
	/** 已由宿主加载的 Extension Tool 注册；只在 Coding Agent 调用级 Frame 中物化。 */
	readonly extensionTools?: readonly CodingAgentExtensionToolSource[];
	/** 追加到每个 Session 内置 Codex/Claude Hook Adapter 之后。 */
	readonly additionalHookAdapterFactories?: readonly EcosystemHookAdapterFactory[];
	/** Session-owned membership; adapters still capture it in their existing Turn lease. */
	readonly createSessionHookAdapterFactories?: (context: {
		readonly sessionId: string;
		readonly isPluginEnabled: (pluginId: string) => boolean;
	}) => readonly EcosystemHookAdapterFactory[];
	/** 显式 Hook 配置层；未提供时由内置 Adapter 使用各自默认发现规则。 */
	readonly hookConfigLayers?: readonly HookConfigLayer[];
	readonly maxStopHookContinuations?: number;
}

export interface CodingAgentRuntimeContextOptions {
	/** 替换完整的 Session Context/Compaction 产品能力；Runtime Core 仍拥有提交与生命周期机制。 */
	readonly createContextRuntime?: CodingAgentContextRuntimeFactory;
	/** 为每个 Session 贡献产品能力定义；具体状态与副作用由各 Extension Instance 自己持有。 */
	readonly createSessionExtensionDefinitions?: (
		sessionOptions: CodingAgentRuntimeSessionOptions,
	) => readonly SessionExtensionDefinition[] | Promise<readonly SessionExtensionDefinition[]>;
	/** 外围 Composition Root 向产品 Session Extension 提供的通用 typed functions。 */
	readonly sessionExtensionFunctions?: SessionExtensionFunctionSource;
	/** 为每个 Session 创建唯一 Todo Runtime；Tool、Continuation 与 Controller 共享它。 */
	readonly createTodoRuntime?: (sessionOptions: CodingAgentRuntimeSessionOptions) => CodingAgentTodoRuntime;
	/** 运行中读取压缩设置；未提供时使用 Coding Agent 既有默认值。 */
	readonly resolveCompactionSettings?: CodingAgentCompactionRuntimeOptions["resolveSettings"];
	/** 每个模型调用读取「实验性 codemode」档位（off / auto / prefer）；未提供视为 off。 */
	readonly resolveCodemodeLevel?: () => CodemodeLevel;
	/** 打包后的宿主提供沙箱 worker 与 wasm 的位置；未提供时用 pi-codemode 的默认解析。 */
	readonly codemodeSandboxAssets?: CodemodeSandboxAssets;
	/** 读取自动标题、输入预测的专用模型与档位；未提供或未指定时用会话模型的最低档。 */
	readonly readSessionAssistancePreference?: CodingAgentSessionAssistancePreferenceReader;
	/** 为每个 Session 创建 Extension 压缩事件的窄适配器。 */
	readonly createCompactionExtensionRuntime?: (
		sessionOptions: CodingAgentRuntimeSessionOptions,
	) => CodingAgentCompactionExtensionRuntime | undefined;
	/** 测试或宿主可替换摘要调用；生产默认复用 Coding Agent 既有实现。 */
	readonly generateCompaction?: CodingAgentCompactionRuntimeOptions["generateCompaction"];
	/** 为每个 memory-mode Session 创建产品级 Memory Runtime；文件与其他存储由宿主显式注入。 */
	readonly createMemoryRolloverRuntime?: (
		options: CodingAgentMemoryRuntimeFactoryOptions,
		sessionOptions: CodingAgentRuntimeSessionOptions,
	) => CodingAgentMemoryRolloverRuntime;
}

export interface CodingAgentRuntimeObservabilityOptions {
	/**
	 * Agent 控制面注入的兼容 scoped Publisher。Composition 会通过无损 Port Adapter 将它作为自有子 Hub
	 * 的上游；不能与 observationHub.parent 同时提供。
	 */
	readonly observationPublisher?: RuntimeObservationPublisher;
	/** Coding Agent Composition 自有 Hub 的父级、局部路由与健康诊断配置。 */
	readonly observationHub?: CodingAgentObservationHubOptions;
	/** 平台中立的进程级观测端口；Composition 与 Runtime 均不拥有其生命周期。 */
	readonly tracer?: AgentCoreTurnEngineOptions["tracer"];
	/** Session 间共享的观测策略；Turn Engine 会覆盖真实 Session 身份。 */
	readonly tracing?: AgentCoreTurnEngineOptions["tracing"];
}
export interface CodingAgentRuntimeHostOptions {
	/** 可选的 Coding Agent 自动重试设置；由通用 Assembly decorator 承载状态机。 */
	readonly runtimeHostRetrySettings?: CodingAgentRuntimeHostRetrySettings;
	/** Provider transport 偏好；每次模型调用动态读取。 */
	readonly runtimeHostModelSettings?: CodingAgentRuntimeHostModelSettings;
}

export interface CodingAgentObservationRoute {
	readonly port: RuntimeObservationPort;
	readonly route: RuntimeObservationRouteOptions;
}

export interface CodingAgentObservationHubOptions {
	/** 上层应用/Agent Hub，只接收原记录且不归 Coding Agent 所有。 */
	readonly parent?: RuntimeObservationPort;
	/** 创建 Composition 时立即注册的局部 Adapter；外部资源仍由提供者释放。 */
	readonly routes?: readonly CodingAgentObservationRoute[];
	readonly maxPendingRecords?: number;
	/** 子 Hub 自身容量、关闭或 Adapter 问题的紧急诊断旁路。 */
	readonly onIssue?: (issue: RuntimeObservationHubIssue) => void;
}

export interface CodingAgentRuntimeAgentOptions {
	/** RuntimeHost 下挂的共享多主 Agent 控制面；未提供时 Composition 创建并拥有一个独立控制面。 */
	readonly runtime?: RuntimeAgentRuntime;
	/** 要从共享 Registry 获取的平级主 Agent；默认 `coding-agent`。 */
	readonly agentId?: string;
	/** 传给 execution Definition transform 的应用级 Instance 配置；Definition 负责校验。 */
	readonly instanceConfiguration?: unknown;
	/** 仅用于自有 Agent 控制面的 Coding Agent execution-compatible Definition。 */
	readonly definition?: RuntimeAgentDefinition;
	/** 自有 Agent 控制面发布 Definition 时使用的来源身份。 */
	readonly source?: RuntimeAgentDefinitionSourceRef;
}

export interface CodingAgentRuntimeAgentBindingOptions {
	/** Coding Agent Definition/Instance/Session 的多主 Agent 基座接线。 */
	readonly agentRuntime?: CodingAgentRuntimeAgentOptions;
}

export interface CodingAgentRuntimeCompositionOptions
	extends CodingAgentRuntimeEnvironmentOptions,
		CodingAgentRuntimeConversationOptions,
		CodingAgentRuntimeModelOptions,
		CodingAgentRuntimeToolOptions,
		CodingAgentRuntimeSubagentOptions,
		CodingAgentRuntimePromptOptions,
		CodingAgentRuntimePluginOptions,
		CodingAgentRuntimeExtensionOptions,
		CodingAgentRuntimeContextOptions,
		CodingAgentRuntimeObservabilityOptions,
		CodingAgentRuntimeHostOptions,
		CodingAgentRuntimeAgentBindingOptions {}
