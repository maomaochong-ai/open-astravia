# Changelog

All notable changes to `@astravia/runtime-core` are documented in this file.

## [Unreleased]

### Added

- `RuntimeCapabilityDefinition` 新增可选 `replyReviewer`：每次模型请求前决定是否检查回复，检查期间回复不产生任何事件，被拒的回复与反馈只进入同一次模型调用内的重试请求（ADR-0189）。未提供或不需要检查时保持逐段流式输出。

### Fixed

- 后台任务与子代理通知不再缓冲到整轮结束才续跑：AgentSession 把续跑上下文交给活动 Turn，Engine 在工具批次全部结束后、下一次模型调用前并入，等待者跟随该 Turn 结束；队列上下文写回存储前先等待前置事件落盘，避免版本冲突中断回合。


- 会话初始化、切模、设置档位与 Turn 绑定保留推理模型请求的原始 effort，修复 GPT-5.6 / GPT-6 及模型别名的 `xhigh` 在发送前被静默降为 `high`；非推理模型仍关闭推理。

- 手动与自动上下文压缩提交后会立即刷新 Context Usage，并通过一次 `compaction.end` 事件通知宿主；队列压缩不再重复发送成功事件。

- 同一持久化 Session 路径并发恢复时现在复用同一个进行中的创建操作，避免重复装配 Session、共享资源注册冲突和部分初始化残留。

- 显式取消活动 Turn 时会同时拒绝已排队及取消过程中到达的异步 continuation；停止后不再自动启动隐藏续跑，下一条用户消息可以正常进入新的 Turn。
- 手动压缩从本次 Snapshot 取得已绑定策略，并用同一策略执行摘要和提交回调；动态策略未注册时明确拒绝，释放异常也不会遗留忙碌状态。
- 同一对象承担多个 Runtime 端口时，每次 Snapshot acquisition 只绑定、释放一次；并发 acquisition 仍隔离，同步清理异常不再阻止其余资源释放。
- Model Call Frame 重建时保留 Composer 的 `promptCacheKey`，缓存分区不再丢失，也不替换独立的 Provider Session ID。
- 模型调用检查点透传调用序号，首个调用保留 Turn 准入视图，后续调用读取最新 Conversation Document；成功压缩事件同时携带提交后的上下文占用，供宿主立即刷新状态。

- 会话 continuation 后的观测使用新 Session ID；已取得的 Turn 快照保留原身份，定义 rollout 不改变在途 Trace 归属。
- Runtime Agent Session Backend 关闭会拒绝新创建，并等待已准入的 Session 激活、装配与回滚收敛后释放 Instance Pool，
  避免异步创建越过关闭边界；并发和失败后的关闭仍可重试。
- 内部 continuation 消息继续保留在模型上下文与会话树中，但不再被面向用户的历史投影误标为真人输入。
- 内部 continuation 消息在输入队列中标记为 `internal`：仍借队列做排序与 one-at-a-time 节流，但 `queue.changed` 镜像与 `getQueueState` 的用户可见投影都会剔除它，宿主不会再把它当成"已消费的用户输入"补出用户气泡；完整队列快照（持久化 sidecar 用）保持不变。

### Changed

- **破坏性变更**：标准 Kernel Session 流改为在 `channel: "assistant"` 下顶层无损传输
  `@astravia/ai` 的 `AssistantMessageEvent`，不包进 `assistant.event.event`，也不再生产压平的
  message/thinking/toolcall/final 模型事件；
  RuntimeHost 按原顺序重放并附加单调 sequence。旧类型仅保留为迁移期兼容输入。
- 通用 `SubagentInfo` 不再声明 Coding Agent Todo 进度；产品快照通过对应 Session Extension 合同扩展。
- **破坏性变更**：Runtime Core 不再声明 Question、Confirmation、Host Interaction 或 Plugin 产品协议；
  Plugin 合同迁至 `@astravia/coding-agent/plugin-runtime`，用户交互由产品扩展与最终宿主组合。

### Added

- Session 输入队列支持带稳定条目标识的 `steer`/`followUp` 请求，以及只在运行态原子入队的 `queuePromptIfRunning` 入口；宿主可以区分立即优先处理与等待完整 Turn 两种发送意图，并在重启后恢复队列。

- LLM 生成 Span 记录本次调用的有效输出上限 `maxTokens`，`stopReason: "length"` 可与 `usage.output` 对照判断是请求上限过小还是网关自行截断。

- 新增产品无关的 `ConversationAgentMessageEvent`/`ConversationMessageStreamEvent` 信封，以普通 Conversation、消息、Turn、Agent 作者和序列身份承载标准 `AssistantMessageEvent`，供不同产品复用同一流式投影。
- 新增无副作用的 `ContextSummaryStrategy` 与 Session 摘要控制面：调用方提交已授权的上下文记录，Runtime 负责 Snapshot/模型绑定、取消和释放，但不读取或改写 Conversation。
- 新增可组合的 `ManualContextCompactionStrategy`，通过能力编译和 Snapshot acquisition 绑定；可与自动压缩、模型投影共用同一 owner，绑定和释放仍只执行一次。
- Model Call Frame 支持独立 `promptCacheKey`；消息 Envelope 可携带持久 entry ID，供产品上下文投影按来源去重而不猜测正文或时间戳。
- 新增严格区分 User/Agent 的 `ConversationMessageRecord` 与命名作者引用，并提供幂等的普通 Conversation 外部消息追加端口和产品编排观测 scope。
- 新增 `RuntimeHost.createConversation()`、scoped Session 字符串 prompt 与 `stream()` 异步事件流，
  自动按 subscribe-before-prompt 顺序接线并负责退订。
- 新增可运行、无需真实 Provider 的多主 Agent 示例及功能测试，覆盖平级 Agent 隔离、Definition revision 固定、
  新 Instance 切换、在途 Turn 稳定性与显式 Session rollout。

- 原生执行 Trace 增加 Turn、模型调用标识与安全 scope 关联 Observation；默认排除错误正文和工具阶段正文，Tracer 的同步/异步异常不会改变执行结果。

- Agent Session 新增通用 Snapshot admission commit/rollback，串行协调捕获与 rollout，关闭等待在途捕获；完整快照成功后才提交上层状态。

- 新增不加载 Provider 实现的 `@astravia/runtime-core/failures` 公共入口，供 Renderer 等浏览器宿主读取并校验结构化失败；
  AI Error 投影仍由 Runtime 根入口提供。
- 新增 Session-scoped typed function registry/source：Runtime 只负责 Token、依赖解析、动态注册、在途调用捕获、
  取消与关闭，不解释函数是否用于提问、授权、UI 或其它产品行为。
- `RuntimeObservationHubView` 现在可创建不取得 Hub 生命周期所有权的 scoped Publisher；新增
  `runtime.active-session.lifecycle` 安全观测，覆盖活动 Session 事件/执行观察监听器失败、已提交切换的旧 Session
  清理失败与错误报告器失败。RuntimeHost 的 workspace 准备、队列 sidecar、Session observer 和外部订阅者失败也统一
  进入 `runtime.host.lifecycle`，不再暴露路径、事件正文或原始错误文本。
- 新增 `RuntimeHost.agentBackends` 与 `installAgent()` 动态主 Agent admission：Definition 与异构 Session Backend 可在
  运行时事务安装；Backend replace/retire/remove 立即关闭新会话入口，已有 Session 持有旧 generation lease，最后一个
  lease 成功释放后才回收。注册、路由、lease 与 dispose 通过内容安全的 `runtime.host.agent-backend` Observation 输出。
- 新增标准 `createRuntimeSessionExtensionHost()`，统一把 Session Extension Endpoint 与迟订阅初始 Observation 投影到
  RuntimeHost 合同；产品组合不再重复编写 Endpoint 转发和 event source 映射。
- 新增 `RuntimeContextUsageTracker` 与可注入时钟的 `ConsecutiveFailureCircuitBreaker`。自定义 Agent 可复用 document、
  assistant usage 与 provider composition 的 Context 状态，以及连续失败 cooldown；文档投影、token 估算和具体压缩策略
  仍由调用方注入，不新增隐藏压缩路径。
- 新增显式 `createDefaultRuntimeCapabilityDefinition()` 安全基线，以及产品无关的重试 Strategy、Coordinator 和
  RuntimeHost Session Decorator；统一处理动态设置、指数退避、`Retry-After`、单一 retry owner、取消与失败事件顺序。
  `runtime.retry.lifecycle` / `runtime.retry.issue` 只记录次数、延迟、失败 code/origin 和枚举停止原因，可安全接入日志、
  Trace、Metrics 或 UI Observation Adapter。
- 新增标准 `RuntimeAgentSessionAssemblyBackend` 与 revision-aware Instance Pool：`RuntimeHost.createSession()` 可按
  `agent` 选择平级主 Agent，并统一复用/隔离 Instance、固定 definition revision、装配 Kernel Session 与重试释放；
  Agent 生命周期和池复用/退休均进入同一安全 Observation。原生会话可选持久化稳定 `agentId`，活动状态与 Catalog
  可读取它，而 revision/Instance 代际不进入持久化格式。

- 新增通用可重试清理控制器，Agent Session、Instance、Runtime、Registry、Host Backend 与平台池在关闭失败后保留
  未完成资源的所有权；再次关闭只重试失败项，不重复释放已完成项。
- 新增 `@astravia/runtime-core/configuration` 产品无关配置基座：Configuration Definition/Source revision、幂等
  lease、原子 Source replace、retire/remove、Host 有序 Layer 深合并、逐层 Codec 校验、无效值回退和不可变
  resolved snapshot。配置值不进入 Observation；Tool、MCP 与其它 Capability 通过上层 Adapter 选择性接入。
- 新增 Source-owned `RuntimeConfigurationLayerRegistry` 与 `RuntimeConfigurationCenter`，统一动态 Layer 的
  ownership、revision 去重、原子替换、跨 Source 冲突、last-known-good 和当前 generation 捕获；Host/Agent 只作为
  Layer Source，不拥有合并规则或配置中心。
- `RuntimeObservationPublisher` 新增已有安全 record 的无损 `forward()`，并提供标准 Publisher-to-Port Adapter；子 Hub
  可继承已 scope 的父级 Publisher，保留原 timestamp，同时继续阻止子层覆盖 Agent/revision/instance/session identity。
- 新增可独立、可嵌套的 `RuntimeObservationHub`：支持动态 Adapter、domain/level/predicate 路由、父级汇聚、
  容量保护、失败隔离、安全 Hub issue、交付健康 snapshot 与幂等 close；`RuntimeAgentRuntime` 可注入父级 scoped
  Publisher 且不取得其 flush 生命周期。
- 新增 `runtime.host.lifecycle` 安全观测，覆盖 Conversation Session 释放与 Host 自有 Backend/Agent 控制面关闭失败；
  `RuntimeObservationPort` 增加可选 `close()`，仅由直接声明所有权的组合根调用。
- 新增 `runtime.session.event` 安全桥接，把既有 Session 业务事件投影为结构、计数、耗时、usage 与稳定失败字段，
  不向统一 Adapter 暴露消息、Thinking、Tool 参数/结果、扩展 payload 或错误正文。
- `InstructionBlock` 新增可选 `cacheability`，Runtime 默认按生命周期生成 Prompt Cache Layout：Snapshot/Feature
  编译期 instructions 视为稳定，模型调用期 Contribution 视为易变。基础 Agent 无需 Composer 即可自动获得
  `systemPromptStableLength` 与 block spans；非法 Composer 元数据降级为不缓存，并发布不含正文的 warning
  Observation。
- 新增 `@astravia/runtime-core/observation` 类型化观测端口、不可覆盖上层 identity 的 scoped Publisher、
  Composite/Noop Adapter 与安全错误投影。Agent Registry/Source/Host/Instance/Session、Prompt Frame 和最终
  Tool execution 已接入结构化事件；默认不记录 Prompt、用户内容、Tool 参数/结果或错误 message，Adapter
  同步/异步失败不改变主流程。
- Agent Instance/Session 工厂上下文现在接收已绑定 agent/revision/instance/session identity 的
  `RuntimeObservationPublisher`，动态 Agent 可将自有 MCP、Tool 和中间件接入同一观测作用域，而无需依赖
  具体日志或 Trace 实现。
- Definition Source 同步状态的失败摘要只保留 `errorName/errorCode`，不再保存可能含配置正文或凭证的原始
  error message；last-known-good 与失败状态语义不变。
- 新增 `@astravia/runtime-core/agents` 产品无关多主 Agent 基座：动态 Definition Source、不可变
  `RuntimeAgentRevision`、幂等 lease、原子多 Agent Registry、retire/remove、Source 全量替换与 newest-wins
  同步器。文件、代码、Plugin、数据库和远端控制面可通过同一 Source Port 发布，失败保留 last-known-good，
  普通更新不影响已有 revision lease。
- 新增 `RuntimeAgentRuntime`、`RuntimeAgentInstance` 与 `RuntimeAgentSession`：多个平级 Agent 可创建独立
  Instance/Session 并按 Session identity 路由；Definition 更新默认只影响新 Instance，显式 Session rollout
  将能力和模型绑定从下一 Turn 原子切换，当前 Turn 保持旧 generation，Session Extension 拓扑禁止热换。
- `RuntimeAgentRuntime` 新增原子 Session identity rebind：控制面、Instance 与 Session 索引同步更新，revision 和在途 lease
  保持不变，并发布 `runtime.agent/lifecycle` 安全观测，供 Conversation continuation 使用。
- `RuntimeSessionIdentity`、`RuntimeSessionIdentityLifecycle` 与 continuation 合同新增可选 `sessionDirectory`
  宿主位置事实；Kernel 在会话续接时透明更新该事实，旧存储未提供时保留原值，不解析平台路径或改变既有
  `sessionPath` 语义。

### Changed

- `RuntimeHost` 内部按状态所有权拆分为 Agent 安装、Session 生命周期/目录/事件/在线操作、离线 Catalog、扩展端点、
  Queue sidecar 和关闭协调器；公共 `SessionFacade`、创建/回滚顺序、事件回放、identity alias、Observation 与重试关闭语义
  保持不变。产品/平台兼容字段集中到 Session request factory，不再散落在生命周期实现中。
- `RuntimeHost` 现在跟随持久化 continuation 更新公开 Session identity，同时保留旧 identity 作为同一活动句柄的别名；
  `RuntimeHostSession.sessionId`、状态读取、订阅与释放始终解析到当前 canonical identity。换卷不会隐式继承旧会话的
  Sandbox grant，并发布内容安全的 `runtime.host.lifecycle/session.rebind` 观测。
- **破坏性变更**：`RuntimeHost` 不再拥有 Coding Agent 的自动标题、下一问建议、后台任务、Subagent 与 Plugin
  动态配置语义，也不再从 `SessionConfig` 接收 Plugin 产品配置。产品控制统一通过类型化 Session Extension Endpoint
  路由；Runtime Core 只保留 Session/Turn、通用配置控制、状态投影与 Endpoint Host。
- **破坏性变更**：`RuntimeHost` 现在默认拥有并公开 `host.agents` 多主 Agent 控制面；新增 Backend factory、统一
  Observation 与幂等 `close()` 生命周期。移除第二个顶层 `RuntimeAgentHost` 公共概念，改为可模块化嵌入的
  `RuntimeAgentRuntime`；Definition Instance 工厂改用 `prepareSession()` 返回可激活/回滚的
  `RuntimeAgentSessionPlan`。由 factory 创建的 Backend 与直接注入的根 Observation Port 均由 Host 关闭。

- Kernel 的 Snapshot 编译输入由带产品含义的 `AgentProfile` 改为中性的
  `RuntimeCapabilityDefinition`，编译器合同同步改为 `RuntimeCapabilityCompiler`；Feature 贡献上下文不再接收
  无消费方的 `profileId`。能力合并、动态重配和在途 Turn generation lease 语义保持不变。
- `AtomicRuntimeSnapshotProvider` 现在把模型绑定 Provider 与 Snapshot 放入同一个 generation；能力 rollout
  不会把新 Prompt/Tool Snapshot 与旧模型选择混代。旧 generation 的异步释放失败在 close 时聚合报告，
  不把已完成的原子 publish 误报为未应用。
- `RuntimeHost` 新增可选的压缩生命周期观察端口和 Session 上下文控制端口；自动压缩事件透传上下文 Token、窗口、
  阈值、原因与压缩前 Token，并在持久化失败时补发失败终态，供宿主建立不依赖 UI 订阅的诊断。
- `ModelCallContributionContext` 在 Turn admission 绑定时可读取尚未展开的 `SessionInputRequest`；Runtime Core
  仅透传不透明 payload，使动态能力可以在输入准备前完成本 Turn 隔离，而不引入产品语义。
- Runtime Model Call Frame 现在把系统提示词块位置随稳定切分点一同透传给 AI 请求诊断，并在 instruction override 替换提示词时同时丢弃两者，避免错误的块级缓存归因。
- Runtime 模型调用诊断现在利用上一条 Assistant usage 的消息谱系判断新请求是否保持追加兼容，并将分段变化原因继续附加到成功与失败终态，避免依赖 Session 全局缓存。
- `usage.update` 现在透传缓存观测级别与实际响应模型身份；Runtime tracing 在 generation 与 agent 观测中分别输出单次和本轮聚合的 `promptCache` 指标，使 Harness 能够统计可信缓存命中率，同时保持旧事件生产者兼容。
- `RuntimeHost` 的路径规范化、工作目录创建、队列 sidecar 和沙箱授权缓存改为显式 Host Port；核心不再直接依赖 Node 文件系统、路径、OS、AsyncLocalStorage 或 `process`。

### Breaking Changes

- 移除 `RuntimeSessionTodoController`、`RuntimeResources.todoController` 与 `RuntimeHost.clearTodos()`；产品命令改由可选的 `RuntimeSessionExtensionHost` 和类型化 Session Extension endpoint token 暴露。`RuntimeHost.invokeSessionExtension()` 提供通用异步转发，迟订阅初始观察由扩展宿主统一投影。
- 移除 Runtime Core 的 `TodoItem`、`TodoUpdateEvent` 与 `todo_update` Session 事件；产品观察改用通用 `session.extension` 信封。信封只声明 `extensionId/event/payload`，具体 payload 类型与跨宿主运行时校验由产品协议拥有。

### Fixed

- 标准 `SESSION_LOCKED` failure 现在可携带经过边界校验的 `lockHolder`（仅 pid、hostname、openedAt），使 Host
  Adapter 在 Storage 错误完成 Runtime 映射后仍能保留既有冲突诊断协议，而不会暴露 ownership token 或锁路径。
- `RuntimeHost.disposeAllSessions()` 不再在部分 Session 释放失败时清空全部索引；失败 Session 与 Backend lease 会保留供
  后续重试。`close()` 现在等待已 admission 的在途创建，并从失败的资源阶段继续，不再永久缓存第一次失败 Promise。
- `RuntimeHost.createSession()` 现在会在去重与 Backend 请求前统一归一化 `sessionPath`；全空白路径不再先按新建
  判断、随后被 Backend 误当成恢复请求。

- Turn engine 对排队输入随附的 context 记录不再发 `message` 事件：它们已由 `appendQueuedContext` 以
  `context.appended` 落盘，此前会以 user `message.appended` 双份持久化（ADR-0060）。

- Provider 终端失败进入 `turn.failed` 时保留具体 AI 错误码，不再把 `AI_BILLING_REQUIRED` 等结构化原因降级成泛化的 `PROVIDER_ERROR`。

- Runtime 内核不再从 AssistantMessage 的错误文案推断重试性；有结构化 Provider failure 时严格使用其合同，没有诊断时默认不可重试。

- Retry、compaction 与 MCP reload 观察事件现在统一携带 `RuntimeFailure`；AIError 的 Provider 诊断通过 `runtimeFailureFromError` 安全投影，普通边界异常默认不可重试，避免后台失败静默或被错误重试。

- Runtime 模型切换和 Turn 级模型绑定缺少凭证时，现在统一抛出 AI 认证错误合同（含 provider、model、resolve 阶段和不可重试标记）；显式选择或 Turn 请求的模型不存在时抛出 `AI_MODEL_NOT_FOUND`，不再静默替换成当前模型。

- Assistant error observations now preserve the Provider retryability classification instead of marking every `stopReason: "error"` message as retryable.

- **Provider assistant error 进入会话消息历史**：`AssistantMessage(stopReason: "error")` 现在同时作为 `message.appended` 持久化，并继续生成结构化 `turn.execution_failed/turn.failed`；Desktop 可以直接从消息列表展示错误，同时保留 turn 级重试、状态和诊断字段。

- Runtime failure contract 现在保留 Provider 的安全诊断字段（provider code、请求阶段、脱敏 URL、响应摘要与 Retry-After），并继续穿过失败事件与 prompt 回执。
- 历史 `HistoryEntry.error` 现在保留 `retryable`、`origin` 和安全的 Provider/模型诊断字段，重开会话时与实时错误事件使用同一份失败合同。

- **执行失败与终态持久化解耦**：Provider/工具执行失败先以运行时事件发布，再独立尝试写入 `turn.failed`；终态写入失败只将会话置为 `recovery_required`，不会覆盖原始错误。失败 prompt 回执保留 `turnId` 与结构化 Provider 诊断。

- **移除 `RuntimeHost.setGlobalAgentMode` 与 agent_mode 的 Turn 边界 pending 通道**：Agent Mode 现在只在
  `createSession` 时固化，会话内不可变，宿主不再能向活跃会话推送模式。Session 配置 overlay
  （`pendingConfiguration`）只保留 Execution Mode 与 Agent Plugins 两条通道。
- **`McpServerContribution.agent_mode` 字段删除（ADR-0071）**：工作模式不再以任何形式参与插件 MCP
  工具的组装与排序；desktop 构建贡献时也不再透传该字段。会话级 `agentMode`（`SessionConfig` /
  `SessionStateSnapshot`，驱动 mode 系统提示词）不变。

### Added

- 新增产品无关的 `RuntimeActiveSessionHost`，统一拥有活动 Session 身份、new/resume/fork 事务串行化、
  中断与空闲等待、提交回滚、事件重绑和资源释放；Seed、Hook、路径与后台命令继续通过窄 Port 注入。
- 新增泛型 `RuntimeOwnershipBinding`，统一可变 Runtime 身份的 Lease 获取、重绑回滚与释放重试。
- 新增平台与产品无关的 Runtime Session 资源索引，统一资源身份绑定、解绑和 Session ID 重绑机制。
- 新增产品无关的 `RuntimeActiveSessionEventRelay` 与 `RuntimeSessionTransitionCleanup`，统一拥有活动
  Session 切换时的稳定订阅、监听失败隔离，以及已提交切换后的可重试资源释放。
- 新增 `@astravia/runtime-core/session-extensions` 会话级扩展组合合同，支持依赖/冲突校验、Agent Feature、Conversation Document participant、Continuation source、initial observation source、typed service/endpoint/signal/observation 贡献、同步/异步 endpoint 宿主调用，以及初始化逆序回滚和失败释放重试；合同保持产品与平台无关。
- **统一 Turn 失败合同**：Provider 返回 `stopReason: "error"` 时统一生成结构化 `turn.failed`，并与对应 assistant error 消息绑定到同一个 turn；实时错误与历史错误携带 `turnId`，Desktop 错误卡片按 turn 幂等投影，避免错误丢失或重复。旧 assistant error 历史保持兼容读取。
- **失败 prompt 回执保留结构化错误**：`status: "failed"` 的 Runtime prompt 回执现在携带 `error` 与 `turnId`，宿主重试层不会再把已结束的额度/Provider 失败误判为成功并清掉错误事件。

- **Turn-bound Runtime Generation**（ADR-0069）：`RuntimeSnapshotProvider.acquire` 接收 Session/operation
  context，并在同一次 lease 中绑定 Snapshot、模型和动态 Model Call 组件；Turn 释放时精确释放其外部
  generation lease。Execution Mode 更新不再因活动 Session 被拒绝，而是进入统一 Session 配置 overlay，
  在下一 Turn 前应用。
- `SessionStateSnapshot` 新增可选字段 `agentMode`：回传本会话创建时固化的工作模式，供宿主按会话而非
  全局默认值渲染。未指定模式的会话（CLI/headless）不带该字段。
- `ModelCallFrame` 新增可选字段 `systemPromptStableLength`：由产品级 Frame Composer 声明系统提示词稳定前缀长度，`resolveModelCallFrame` 原样透传，Turn Engine 写入 `Context.systemPromptStableLength` 供 Provider 切缓存断点。`instructionOverride` 生效时该值被显式丢弃（override 替换了整段 Prompt，偏移不再成立）。
- 新增 `toolcall.args` 会话事件：模型流式生成工具参数时，每多解析出一个值已完整的键就播报一次（按键数增长节流，不逐 token）。`edit` / `write` 的开销几乎全在生成参数上，只听 `tool.start` 的消费方要等工具执行完才知道目标；路径通常是第一个键，这条事件能提前拿到。`tool.start` 仍是权威全量参数。
- `HistoryEntry` 新增 `error` 条目；原生 Conversation 投影会把 `turn.failed` 与 `prompt_rejected` 转成可展示、可恢复的历史事实，同时继续从模型上下文中排除这些终止错误。

### Breaking Changes

- **Runtime Host 生产 API 移除 Greenfield 迁移命名**：Kernel 驱动的会话、模型、投影、上下文与组合工厂统一改用稳定的 `Runtime*` / `KernelRuntime*` 名称，并重命名对应生产模块；不保留旧类型别名。运行时协议值、会话持久化格式和宿主行为不变。

### Added

- **Kernel 输入队列可管理化与 Desktop 打通**（ADR-0060）：`SessionInputQueue` 条目带 id，新增 `list` / `remove` / `reorderFollowUps` / `promoteToSteering` / `restore` 与变更回调；turn 以 aborted/failed 收尾时队列进入 paused（残留条目不再渗入下一个不相干 turn），`resumeQueue` / `sendQueuedNow` 提供恢复与「立即发送」（running 时在 kernel 内原子地打断当前 turn 并以该条目立刻开新 turn，空闲直接开新 turn）。`RuntimeHost.prompt` 在 streaming 中放行带 `streamingBehavior` 的请求并返回 `RuntimeTurnPromptOutcome` 回执（`queued` 携条目 id）；新增 `queue.changed` Session Event 与按会话 sidecar（`<sessionPath>.queue.json`）持久化，重启后排队消息可恢复。`SessionFacade.prompt` 返回值由 `void` 变为回执。
- **prompt 前置失败落盘**：模型选择、hook 阻断、skill 解析等 prepare 阶段失败时（会话空闲态），以 `prompt_rejected` custom entry 记录用户原文与失败原因，历史可查，不再凭空消失。

- **一次性初始化回滚事务**：新增 `InitializationRollbackScope`，按资源实际获取顺序登记、严格逆序全量回滚，并支持所有权转移时撤销旧任务；无清理错误时原样抛出初始化失败，清理也失败时以初始化错误为 `cause` 聚合诊断。Greenfield Runtime Factory 在外围初始化失败时会先关闭已创建的 Kernel Session，再释放 Composition 资源。
- **可重试 Runtime 关闭事务**：新增 `RetryableCleanup`，按 phase 全量尝试资源释放、共享并发关闭并只保留失败任务供后续重试；Greenfield Runtime Session 在首次清理失败后保持关闭准入，同时继续释放其余资源且不重复已成功的 Kernel/assembly 清理。
- **无损调用上下文与最终模型消息合同**：Runtime Message Envelope 新增产品无关的 opaque identity，并加入 Conversation Context Projector 与 Model Call Message Finalizer；Turn Pipeline 在压缩后按身份重建调用上下文，Agent Core 在调用级变换时保留产品消息身份、仅向 Provider 投影标准消息，使 Extension 等产品能力可在 Runtime Core 外无损适配且不改变持久化格式。
- **Runtime 消息身份执行观察**：新增产品无关的 `RuntimeMessageEnvelope` 与 `agent.end` / `message.*` 执行事件；Turn Pipeline 按显式 Run 顺序保留标准消息和通用 Context Record 身份，Agent Core 在 canonical 持久化前发布完整消息生命周期，不改变模型上下文或公开 Session Event。
- **Agent Run Preparation 合同**：新增显式输入专属的一次性 `AgentRunPreparer`，可在 Context Preparation 后持久化通用上下文并覆盖本次 Run 的 Prompt；系统提示词按需惰性解析，已编译的首次 Model Call Frame 由 Agent Core 复用，后续工具循环仍动态组合工具。
- **独立 Runtime 执行观察合同**：新增不依赖产品 Extension 或公开 `SessionEvent` 的 agent/turn/tool 完整执行事件，并由 Greenfield Session 提供有序异步观察流；观察者异常按订阅者隔离，不中断 Turn，也不把瞬时执行细节写入 Conversation Document。
- **Greenfield Extension 宿主所需只读 Session Port 与输入拦截点**：Core Assembly 新增 Conversation Document、待处理队列和上下文占用只读视图；Prompt Adapter 可在 Kernel 创建输入前返回变换后的请求或 `handled`，后者不会伪造消息或启动 Turn。合同不引用 Coding Agent Extension、SessionManager 或具体存储实现。
- **Greenfield Extension 会话动作端口**：新增 Session 级 Context Delivery、Metadata 与动态 Tool Controller；Kernel 原生区分活动 Turn 的 `steer` / `followUp`、下一次显式输入的 `nextTurn`、空闲仅持久化的 `record` 和立即续轮的 `triggerTurn`，并以无 `turnId` 的 `context.recorded` 保存 Turn 外上下文。Conversation Document 同时支持 Entry Label 元数据写入。
- **压缩后 Conversation continuation finalization**：`ContextStrategy` 新增通用的续接成功/失败回调；Turn Pipeline 在跨 Conversation 事务和 Session identity 重绑定后才执行成功 finalization，并以其结果决定 overflow retry，失败通知不替换原始 Store 错误。合同不包含 Memory、Hook 或 Extension 产品概念。
- **跨 Conversation Turn 续接协议**：新增独立 `ConversationContinuationStore`、`turn.transferred` / `turn.continued` 持久事实和瞬时 `conversation.continued` 重绑定事件；Turn Pipeline 可在压缩提交后保持同一 Turn 切换会话实体，AgentSession、工具调用、同步投影与宿主路径随之更新，恢复时不伪造新 Turn。
- **Greenfield Session 手动压缩与统一提交边界**：新增 `RuntimeSessionContextController`、`ManualContextCompactionRuntime` 和共享 `ContextCompactionCommitter`；Turn-start、模型调用检查点和手动压缩统一按 Repository 乐观版本提交，手动记录不伪造 Turn ID，并支持忙碌态、显式取消和自动压缩开关。
- **模型调用级 Context Checkpoint 与压缩提交**：Agent Core Turn Engine 将模型调用/assistant 结果/错误检查点桥接给 Turn Pipeline；Pipeline 在放行模型前按 Repository 顺序提交先前消息和可选 `context.compacted`，并支持 PostCompact 后的一次 overflow 恢复。检查点是进程内请求—应答事件，不进入持久会话日志。
- **Greenfield Context Strategy 与持久压缩合同**：新增可重建模型上下文的原生 compaction record、每次模型调用前的 transient Context Transformer、Profile 级 Observer 和压缩提交回调；Conversation Document 将最新摘要投影为“摘要 + 保留尾部”，同时保持完整聊天历史，Turn 输入继续与 `turn.started` 原子持久化。
- **Session-local 运行期 Context 追加边界**：新增 append-only Context Port 与 Pipeline-owned Buffer；产品 Hook 等运行期贡献只能提交通用 context record，由 Turn Pipeline 在持久消息之后及终态之前串行写入同一 Repository revision，避免产品适配器直接写会话存储或与消息事件竞争。
- **Greenfield Conversation Document Participant**：新增产品状态参与者与通用 `custom.append` 命令，Session 在初始化、分支写命令和安全的持久化事件边界同步参与者；Greenfield Core Assembly 交付真实 Todo Controller，但 Runtime Core 不解释 Todo 快照结构。
- **动态能力组合与通用 Turn Context**：新增 Session 级 `RuntimeCapabilityComposition`，以 newest-wins 编译和引用计数 lease 原子替换结构性能力；`SessionInput` 支持可持久化、可区分模型/UI 可见性的通用 context record，Conversation Document 分别投影模型历史和聊天历史，调用级贡献可读取当前 Turn input。
- **Greenfield 通用 Runtime Factory 与精确模型凭证绑定**：新增可注入 Repository、Snapshot、Model Runtime 和会话投影资源的组合工厂，统一创建/恢复 AgentSession、TurnPipeline 与 Turn Engine；模型凭证按 Turn 冻结的精确模型解析，prompt 切模与 reasoning 在当前 Turn 绑定前生效。
- **Greenfield Model Runtime 与 Turn 模型绑定**：新增抽象 Model Catalog/Credential Resolver、Session 级模型事实源和不可变 Turn Model Binding；Greenfield 的 Model Controller、Model View、State Reader 与实际 Turn 执行共享状态，运行时切模只影响后续 Turn且不重建 Capability Snapshot。
- **Conversation Document 写模型与 Greenfield History Controller**：新增独立 journal/document revision、Runtime-owned 历史命令与 Store Port；Greenfield 支持编辑导航、分支选择、删除、替换、fork 和运行中命名，活动分支会成为下一次 Turn 的真实模型上下文，默认 Legacy 生产入口保持不变。
- **Conversation Document 与 Greenfield History Read**：新增独立 `@astravia/runtime-core/conversation` 会话树读模型、Kernel Event 增量投影和宿主历史纯投影；Greenfield Core Assembly 交付真实 `historyReader`，保留旧分支、marker 和 timing 读取语义，不提供历史写操作空实现。
- **Greenfield Session Projection**：Greenfield Backend 在 create/resume 后从 Repository 初始化同步消息投影，并在持久化消息事件发布后增量更新；新增真实 Lifecycle、Workspace、Turn Control、Event Stream 和 State Reader Core Assembly、动态状态源与可执行能力矩阵，不为缺失的历史写操作、模型、Todo 或后台工作提供空实现。
- **Session Creation and Storage Boundary**：新增不暴露 SessionManager/customTools/ModelRegistry 的 `RuntimeSessionCreateRequest`，以及独立 `RuntimeSessionCatalog`、`RuntimeSessionFileHistoryReader`、`RuntimeSharedModelController` 进程级合同和 Legacy Adapter；RuntimeHost 不再直接创建旧持久化对象、沙箱工具或操作静态 SessionManager/文件历史，同时保留 create-only Backend、JSONL 列表/重命名/删除、共享模型刷新和 sessionId 延迟绑定行为。
- **Runtime Session Configuration Port**：新增统一的 `RuntimeSessionConfigurationController` 与旧 Session 适配器，由 Backend Assembly 显式交付 steering/follow-up 输入模式、插件运行时配置和 agent mode 命令；RuntimeHost 不再直接调用旧 AgentSession，并保留 turn 边界延迟应用、busy 跳过、插件失败恢复 pending 后重试及 settings 非空更新语义。
- **Runtime Session Work Management Port**：新增 `RuntimeSessionBackgroundWorkController`、`RuntimeSessionTodoController` 及保留完整 usage 的 runtime-owned subagent snapshot，由 Backend Assembly 显式交付；RuntimeHost 的后台 bash/subagent 列举、终止、联合清理和 todo 回放/受锁清空不再直接依赖旧 AgentSession/TodoStore，原返回值、复制和用户终止语义保持不变。
- **Runtime Session Execution / Workspace Port**：新增 `RuntimeSessionWorkspaceView` 与不暴露旧 custom tools 类型的 `RuntimeSessionExecutionController`，由 Backend Assembly 显式交付；RuntimeHost 的工作目录读取、执行忙碌态判断和在线模式重配置不再直接依赖旧 AgentSession/SessionManager，并保留目录自愈、全局切换预检、沙箱工具重建及不支持动态重配置时的错误行为。
- **Runtime Session Host Interaction**：新增不依赖 coding-agent UI 类型的 `RuntimeSessionHostInteractionContext` / `RuntimeSessionHostInteraction`，由 Backend Assembly 显式交付；RuntimeHost 的首次创建与同路径复用统一通过该 Port 绑定确认和沙箱授权能力，旧完整 `ExtensionUIContext` 仅由 Legacy Adapter 组装，原空实现和失败传播行为保持不变。
- **Runtime Session Model View**：新增不暴露可写 Registry 的 `RuntimeSessionModelView` 及旧 Session 适配器，由 Backend Assembly 显式交付；RuntimeHost 的图片能力判断、自动标题和输入预测不再直接读取旧 AgentSession model/modelRegistry，并保留当前模型优先、去重、三候选上限、凭证过滤、冷却和失败轮转行为。
- **Runtime Session Model Controller**：新增 `RuntimeSessionModelController` 及旧 Session 适配器，由 Backend Assembly 显式交付；RuntimeHost 的模型解析/切换、thinking level 和非共享 Registry 凭证刷新不再直接依赖旧 AgentSession，并保留 prompt `if-changed`、settings `always`、available-first/find-fallback 与切模后设置 reasoning 的原行为。
- **Runtime Session History Controller**：新增 `RuntimeSessionHistoryController` 及旧 Session 行为适配器，由 Backend Assembly 显式交付；RuntimeHost 的消息编辑、分支切换/删除、替换、fork 和在线会话命名不再直接编排旧 AgentSession/SessionManager，忙碌态、错误和上下文同步语义保持不变。
- **Runtime Session 身份、生命周期与历史读取 Port**：新增 `RuntimeSessionIdentityLifecycle`、`RuntimeSessionHistoryReader` 及旧 Session 适配器，并由 Backend Assembly 显式交付；RuntimeHost 的 sessionId/path/dispose 与完整历史读取不再直接依赖旧 AgentSession，行为保持不变。
- **Runtime Session Backend Assembly**：新增显式交付旧外围句柄与 Core Ports 的 `RuntimeHostSessionAssembly` / Backend 合同；RuntimeHost 不再自行创建 Legacy Ports，原 create-only Backend 通过独立兼容适配器继续工作。
- **Runtime Session 基础能力 Port**：新增独立 Turn Control、Event Stream 与 State Reader 合同及旧 Session 适配器；RuntimeHost 的 prompt/continue/abort、事件订阅和状态读取不再直接依赖旧 AgentSession，外围能力和生产行为保持不变。
- **显式 Session Resume 与未完成 Turn 恢复**：新增 `resumeAgentSession`、`ConversationRecoveryPolicy` 和 Greenfield Backend resume 路径；唯一未闭合 Turn 通过乐观版本追加稳定的 `turn_interrupted` 终态，非法事件序列 fail closed，且不重放模型、工具或进程内输入队列。
- **Greenfield Session Backend 与 Continue Turn**：新增显式并行的 Greenfield 后端、必需 Prompt Adapter、Kernel Runtime Factory、SessionEvent 订阅和 Repository 状态查询；Kernel 支持不追加伪用户消息的 continue Turn。默认 RuntimeHost 仍使用旧后端。
- **Greenfield Session 活动 Turn 输入队列**：新增独立 steer/follow-up 队列、逐条/全量消费模式和窄化 `TurnInputQueue` 合同；Agent Core 在既有模型循环边界消费输入，取消或错误保留未消费队列，关闭 Session 时释放队列。
- **独立 Session 观察事件与 Greenfield 宿主适配**：新增不依赖旧 `AgentSessionEvent` 的 `RuntimeSessionObservationEvent`；Agent Core Turn Engine 输出生命周期、文本/思考增量和工具生命周期，Turn Pipeline 以非持久化 envelope 发布，旧事件与 Greenfield Kernel Event 最终统一适配到现有 `SessionEvent`。
- **RuntimeHost 会话后端创建边界**：新增可注入的 `RuntimeSessionBackend` 与默认 `LegacyCodingAgentSessionBackend`；生产默认行为保持不变，为后续 Greenfield Session Backend 并行接入建立组合根切换点。
- **Capability Binding 与结构化 Tool Error**：新增按 `sourceId + capabilityId + revision` 标识模型所见能力的稳定绑定，以及从 Runtime Tool 到 Agent Tool Result 的结构化错误桥接。
- **Model Call Frame**：新增动态贡献合同与调用级 Frame 解析；Feature 实例保持长生命周期，而提示词和工具在每次模型调用前重新物化。
- **Agent Core Turn Engine Adapter**：新增 `AgentCoreTurnEngine`，将不可变 Runtime Snapshot、标准消息、模型流、Tool Loop、Tool Policy 和取消信号映射到 `@astravia/agent-core`；Runtime Tool 合同补充可取消执行、进度和阶段回报。
- **引用计数 Runtime Snapshot Provider**：新增 `AtomicRuntimeSnapshotProvider` 和 acquire/release lease；Snapshot 热更新只影响后续 Turn，retired Feature 资源在所有活动 Turn 释放后再 dispose。
- **隔离的 Greenfield Kernel 入口**：新增 `@astravia/runtime-core/kernel`，提供 Session 状态机、固定阶段 Typed Turn Pipeline、确定性 Feature Compiler、不可变 Runtime Snapshot 及存储、上下文和 Turn Engine Port；旧 `RuntimeHost` 生产入口保持不变。
- **`SessionEvent` 新增 `retry.start` / `retry.end`，`ErrorEvent` 新增 `retryAttempts`**：自动重试从此对宿主可见。`auto_retry_start` 此前被翻译成 `error` 事件（导致每次重试都在 UI 里刷一条错误），`auto_retry_end` 则根本没有翻译分支，宿主无从得知重试何时结束。宿主现在可以在退避期显示「正在自动重试 2/3」，并在最终失败的错误上说明「已自动重试 N 次」。
- **`flushPendingError(sessionId, state)`**：兑现挂起的 assistant 错误，见下方「错误延迟发射」。任何绕过 `RuntimeHost.prompt()` / `continue()` 自行驱动 agent 的路径都必须调用它，否则错误被永久吞掉。

- **`SubagentInfo` 增加 `queued` 状态、`todoProgress` 与 `title`**：透传 coding-agent 工作流子代理（ADR-0044）的排队状态、todo 进度与人类可读标题给宿主 UI。
- **顶层 `PromptRequest.promptRef` 与历史标记**：RuntimeHost 将结构化 Skill / Scene 引用透传给 coding-agent；历史转换从隐藏 expansion message 恢复 `prompt_ref_marker`，供宿主重载和编辑时重建选择状态，不把协议拼进用户正文。
- **Subagent 协议与宿主开关**：`SessionEvent` 增加 `subagents_update` / `SubagentInfo`；`RuntimeHost` 在 `conversation`/`project`/`cli` 场景启用 `enableSubagents`；`listSubagents` / `interruptSubagent` 供 UI 重放与中断。
- **`clearFinishedBackgroundTasks` 同时清理终端态子代理**：活动面板「清除已结束」一条 IPC 清 bash 已结束任务 + completed/failed/interrupted 子代理。
- **`RuntimeHost.killBackgroundTask`**：宿主可按 session/taskId 终止后台 bash 任务（`endedBy: user`），进程结束后 agent 收到用户手动终止的 task-notification。
- **RuntimeHost 固定 Skill 路径**：新增 `additionalSkillPaths`，创建会话和插件热重载时持续合并宿主提供的内置 Skill。
- **`AgentPluginRuntimeConfig.mcpServerContributions`**：插件作用域 MCP 贡献（`McpServerContribution` / `AgentPluginMcpServerConfig`），由 desktop 物化后交给 coding-agent `McpManager`（ADR-0040）。
- **Fork 血缘透出**：`SessionHistoryInfo` / `SessionStateSnapshot` 增加可选 `parentSessionPath` / `parentEntryId`；`listSessions` 与 `getState` 从 session header 透传，供桌面侧栏与来源跳转。

### Fixed

- Turn 失败从 Agent Engine 到持久化事件、Session `error` 事件全程保留 `retryable/origin/statusCode/provider/modelId/requestId`，并为宿主提供隔离故障的最终错误观察端口；旧会话中只有 `code/message` 的 `turn.failed` 记录继续按非重试 Runtime 错误兼容读取。
- **turn 失败不再伪装成自然结束**：`turn.failed` 只产生 error observation + `agent_end`，此前 `running-changed` 的 reason 落成 `"agent_end"`，下游（如 Desktop 队列）会把上游报错当自然结束继续派发。现在回合内的 error 事件会把 terminalReason 置为 `"error"`；重试后成功收尾的回合会清除该标记，仍报告 `agent_end`（ADR-0060）。
- **重开已有会话恢复该会话上次使用的模型**：会话级模型只活在进程内存里（`updateSettings({modelKey})` 不落盘），宿主重启后按 `sessionPath` 重开会话时，模型会退回宿主兜底值（Desktop 是可用列表第一个），宿主再把它同步回 UI，表现为「重启后模型被重置」。现在 `createSession` 在传了 `sessionPath` 且调用方未显式指定 `model` 时，从会话历史最后一条 assistant 记录恢复模型；模型已从 catalog 移除或缺少凭证时静默保持兜底模型，不阻断开会话。复用内存中已打开的同路径会话不受影响。
- **Greenfield 初始化发布边界**：Runtime Factory 会在最终 Assembly 投影成功后才提交初始化事务；若返回对象构造阶段抛错，已创建的 Kernel Session 与 Composition 资源仍按逆序释放。
- **会话标题与输入预测恒为中文，英文提问也拿到中文**：`generateAutoTitle` 的提示词写死「生成一个中文短标题」、system prompt 写死「只输出一个简短中文标题」，`generateNextPromptSuggestions` 与 `provide_prompt_suggestions` 的工具描述同样通篇中文——语言由提示词写死，与用户实际使用的语言无关。三处提示词改为英文撰写并显式要求「与用户消息同语言」输出（提示词自身的语言不再是语言信号）。同时放宽 `sanitizeAutoTitle` 的截断：原先一律砍到 14 个码点，对 CJK 合适，对英文不足两个词；改为含 CJK 走 14 字、纯拉丁走 40 字符且在词边界收尾，候选行长度阈值 30 → 60。

- **插件在会话创建之后注册工具时，宿主拿不到新的激活工具集**：`reconfigureAgentPlugins` 原先一律挂起到下一次 prompt 才 apply，空闲会话的 `getState().activeToolNames` 会长期停在插件 activate 之前的旧集合。现在空闲会话经 300ms 防抖提前 apply（streaming / bash 运行中仍走 turn 边界），并新增 `SessionEvent` `active_tools_update` 广播新的激活工具集；prompt 侧会先等待进行中的 apply 落定。
- **`RuntimeHost.prompt` 在开跑前确保 session cwd 存在**：desktop per-session 目录被删后 handle 仍存活时，mkdir 自愈，避免 bash/read 等工具报 Working directory does not exist。
- **一次限流在宿主侧广播出 6~7 条重复 error 事件（错误延迟发射，ADR-0057）**：coding-agent 默认重试 3 次，每次失败都是一条 `stopReason === "error"` 的 assistant message，叠加被误译成 `error` 的 `auto_retry_start`，宿主收到一串内容相同的错误。翻译 `message_end` 时无法预知后续是否重试（重试判定发生在之后的 `agent_end`），故改为把失败挂进 `MapAgentEventState.pendingError`，由 `RuntimeHost.prompt()` / `continue()` 的 `finally` 兑现成唯一一条 error——`session.prompt()` 内部 await 了 `waitForRetry()`，走到 finally 时重试必然已结束；放 `finally` 而非成功分支，是为了让 abort 与 throw 路径同样兑现。挂起项会被重试成功、后续成功的 `message_end` 或用户中止清掉。

### Changed

- **Agent Core Turn Engine 切换为无状态 Engine**：公共 `AgentCoreTurnEngine` 保持构造契约不变，生产执行改由 `runAgentTurn()` 驱动；动态 Frame、checkpoint、队列、工具进度、Runtime observation 与 tracing 由内部 Adapter 投影。Provider error 与取消分别走失败和 `AbortError`，不再伪装为正常 `completed` 终态；checkpoint 通过事件交付屏障保持消息先交付再持久化的顺序。
- **模型调用压缩的稳定切点合同**：Context Preparation 现在显式区分最新持久化 Document 与稳定的 compaction source；模型调用按 Turn 进入时分支计算切点、在最新分支提交和投影，assistant result/error 仍读取当前文档。消息身份协调同时把字符串与单一 text block 视为等价 UserMessage 表达，但保留时间戳和其他身份字段。
- **Greenfield Prompt Adapter 改为 Session 所有**：Adapter 由每个 Runtime Assembly 独立交付，不再由 Backend 全局共享，使 ResourceLoader、TodoStore 等有状态 Prompt 资源可按会话隔离。
- **Runtime Core 依赖倒置**：生产源码不再导入 `@astravia/coding-agent`；Legacy Session、历史、事件和平台沙箱工具适配器移至 `@astravia/coding-agent/runtime-host`，Desktop 通过显式 Composition Root 保持原生产行为。`RuntimeHost` 不再隐式创建具体 Backend/Catalog/History Reader，缺失组合时返回明确错误。
- **RuntimeHost Assembly 移除裸 Session**：`RuntimeHostSessionAssembly` 与内部 `SessionHandle` 不再暴露或保存旧 `AgentSession`；Legacy Backend 仅在组合时用旧 Session 构造各项 Port，RuntimeHost 注册完成后只持有稳定能力合同，并增加类型门禁防止裸 Session 字段回流。
- **Runtime Tool 输入类型泛型化**：`RuntimeToolDefinition<TInput>` 与 `RuntimeToolExecutionRequest<TInput>` 可从 TypeBox Schema 保留具体工具参数类型；异构 Runtime Snapshot 边界仍统一擦除为只读对象合同。
- **Tool Schema 完整冻结**：Feature Compiler 发布 Snapshot 前深拷贝并递归冻结 Tool JSON Schema，避免嵌套 Schema 在 Turn 执行期间被外部修改。
- **图像工具生命周期归插件（ADR-0048）**：移除 `RuntimeHostOptions.imageBackend` 与 RuntimeHost 的内置 `generate_image` / `edit_image` 注入；图像插件改用动态插件工具注册，禁用插件即可完整移除能力。
- **`RuntimeHost` 按职责拆分到 `src/runtime-host/`**：原 ~1.7k 行单文件拆为 `runtime-host`（会话编排）、`session-events`（事件映射）、`history`（历史/分支）、`peripheral-tasks`（自动标题/输入预测）、`plugin-debug`、`types`；包根 `index.ts` 从目录入口导出，对外 API 不变。
- **周边任务自动选模 + 失败轮转**：`autoTitleSession` / `nextPromptSuggestions` 不再依赖用户配置的「全局/周边模型」。改为优先使用当前会话模型，再从 `ModelRegistry.getAvailable()` 补足候选（最多 3 个）；调用失败或无可用结果时进程内冷却该模型并轮转下一个。无可用凭证时静默跳过。
- **`autoTitleSession` 日志增加 `durationMs`**：单次候选模型调用的 LLM 耗时写入成功/失败日志，便于对照 thinking 体量排查慢标题。

### Added

- **消息编辑 / 分支切换 API**：`HistoryEntry` 消息项携带 `entryId`/`parentId`/`branch`（user sibling）；`navigateForEdit` / `switchBranch` / `forkSession` 贯通 SessionFacade 与 RuntimeHost，供桌面端历史重编辑与同 session 分叉。`branch` 聚合跳过 skill 等透明节点，使编辑后的多版本能显示 `‹ i/n ›`。
- **HistoryEntry `settings_assist_marker`**：`entriesToHistory` 将 coding-agent 的 `custom_message`（`customType: settings_assist_instruction`）映射为 UI 标记（含可选 `tabId`），供 desktop 历史回放时显示「MCP配置协助」等页面对应徽章；不进入 LLM 上下文。
- `SessionHistoryInfo` 新增可选字段 `lastMessagePreview?: string`：`RuntimeHost.listSessions()` 把 coding-agent `SessionInfo.lastMessagePreview`（最后一条用户/助手消息的截断预览）透传给宿主，供桌面快捷面板「最近会话」列表展示会话末条预览。字段可选，既有调用方无需改动。
