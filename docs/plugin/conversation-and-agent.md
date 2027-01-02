# 对话 / Agent / 命令 / 文件 / 网络 / 存储 / 设置 / i18n API

`ctx` 上除 UI 注册外的能力出口，以及配套 React hook。

```ts
interface PluginContext {
  plugin: { id: string; version: string };
  permissions: { has(p): boolean; require(p): void };
  ui: PluginUiApi;            // 见 ui-slots.md / message-cards.md
  conversation: PluginConversationApi;
  agent: PluginAgentApi;
  command: PluginCommandApi;  // 见「命令执行」
  speech: PluginSpeechApi;    // 见「语音输入」
  downloads: PluginDownloadsApi; // 见「下载管理」
  fs: PluginFsApi;
  network: PluginNetworkApi;
  storage: PluginStorageApi;
  secrets: PluginSecretsApi;
  i18n: PluginI18nApi;        // 见「插件 i18n」
  getAgentMode(): AgentMode;  // 当前工作模式，见「工作模式」
  onAgentModeChanged(listener: (mode: AgentMode) => void): Disposable;
}
```

> **MCP 不在 `ctx` 上**：插件内聚 MCP 是 **清单声明式**（`agent.mcpServers`），由宿主聚合进会话，见 [mcp.md](./mcp.md)。

所有对话 API 都作用于**当前活动会话**（桌面同时只展示一个）；插件不能枚举或持有任意会话句柄。

## 对话：读状态

hook 直接从 `@astravia-org/plugin-sdk` import、在组件里调用，读当前活动对话并自动 rerender。需要 `agent.session.read`。

```tsx
import { useActiveConversation, useConversationMessages } from "@astravia-org/plugin-sdk";

function Sidebar() {
  const convo = useActiveConversation();
  // ConversationState: { id, cwd, sessionPath, model, isStreaming }（无会话时各为 null / false）
  const messages = useConversationMessages();
  // ConversationMessage[]: { id, role: "user"|"assistant"|"compaction", text, timestamp? }
  return <div>{convo.isStreaming ? "生成中…" : `${messages.length} 条消息`}</div>;
}
```

拿不到 hook 的地方（点击回调、`activate()`）用 `ctx.conversation.getMessages({ limit })` 一次性读：返回当前活动会话最后 `limit` 条消息（不传则全部），旧的在前，没有会话时为空数组。需要 `agent.session.read` 与 Plugin API `^2.16.0`，旧宿主上方法不存在。只在点击时读一次的场景别在常驻组件里挂 `useConversationMessages`：它随流式输出每次更新都会重渲。

```ts
const recent = ctx.conversation.getMessages?.({ limit: 6 }) ?? [];
```

## 对话：事件

`ctx.conversation.on(listener)` 推实时事件，返回 `Disposable`。需要 `agent.session.read`。调用方可提前 `dispose()`；插件 activation 结束时宿主也会兜底释放仍存活的订阅，避免重载后的旧 listener 继续收到事件。

```ts
const sub = ctx.conversation.on((event) => {
  switch (event.type) {
    case "turn-start": break;
    case "turn-end": event.stopReason; break;            // "stop" | "aborted" 等
    case "message-added": event.message; break;           // ConversationMessage
    case "message-updated": event.delta; break;           // 流式文本增量
    case "tool-call-start": event.toolCallId; event.toolName; break;
    case "tool-call-end": event.toolCallId; event.toolName; event.isError; break;
    case "conversation-changed": event.conversation; break; // 活动会话切换（ConversationState）
  }
});
// 之后：sub.dispose();
```

这些事件只来自当前活动会话：用户切到别的会话后，原会话后面的 `turn-end` 不会再送到。需要跟踪所有会话回合起止的官方插件，订阅 `ctx.official.sessions.onRunningChanged`：每个会话开始运行时推一次 `running: true`，停下时推一次 `running: false`，带 `sessionId` 与 `sessionPath`。SDK 0.3.25 起还带 `cwd`（会话的工作目录，只有用户在桌面端打开过的会话才有）和 `reason`（`agent_end` / `aborted` / `error`）；旧宿主不带这两项，拿不到 `cwd` 时应退回只处理活动会话。活动会话的回合会同时出现在两条通道里，按 `sessionId` 去重。

## 生成指标

做 tok/s 读数、首字延迟、本轮用量这类插件时，**不要自己从 `message-updated` 数字符、打时间戳**：那样量到的是事件跨进程、批量派发的节奏，数字会抖，字符换算 token 中英文能差好几倍，而且 `message-updated` 只有正文，思考与工具参数的生成期间什么都收不到。宿主把这些算好了，插件只管展示。

- Plugin API：`^2.12.0`。**用 `useGenerationMetrics` 必须声明这一档**：插件运行时 import 的是宿主提供的 SDK 模块，旧宿主上没有这个导出，插件会整个加载失败；声明了 `^2.12.0`，旧宿主给出的才是明确的版本错误
- 权限：`agent.session.metrics`（只读速度与用量，看不到对话内容）；已声明 `agent.session.read` 的插件不用再加
- 作用于当前活动会话；切会话时读数跟着换，切回来还能看到那个会话上一轮的结算

```tsx
import { useGenerationMetrics } from "@astravia-org/plugin-sdk";

function useSpeedAction() {
  const metrics = useGenerationMetrics();
  if (!metrics.supported || !metrics.call) return null;     // 团队会话、没有会话：不显示
  const { recentTokensPerSecond, tokensPerSecond, estimated, status } = metrics.call;
  // 生成中看最近 2 秒（停顿会掉到 0），结束后看整次调用的平均（此时已是真实值）。
  const speed = status === "streaming" ? recentTokensPerSecond : tokensPerSecond;
  const approx = status === "streaming" || estimated ? "≈" : "";
  const text = speed === null ? "—" : `${approx}${speed.toFixed(0)} tok/s`;
  return { title: `生成速度 ${text}`, label: text, active: status === "streaming", /* ... */ };
}
```

不在 React 里的逻辑用命令式接口。要兼容旧宿主（插件声明低于 `^2.12.0`）也只能走这条：旧宿主上这两个方法是 `undefined`，用前判断：

```ts
const snapshot = ctx.conversation.getGenerationMetrics();
const sub = ctx.conversation.onGenerationMetrics((snapshot) => { /* ... */ }); // 订阅即回放一次
```

### 快照里有什么

```ts
interface GenerationMetricsSnapshot {
  supported: boolean;          // false：没有活动会话 / 团队会话，其余字段为空
  sampledAt: number;           // 这份快照的计算时刻（ms），与其余时间戳同一时钟
  sessionId: string | null;    // 与 ConversationState.id 相同
  phase: "idle" | "waiting" | "thinking" | "text" | "tool-args" | "between-calls";
  call: GenerationCallMetrics | null;  // 正在进行的模型调用；没有则为最近一次结束的
  turn: GenerationTurnMetrics | null;  // 正在进行的轮次；没有则为最近一次结束的
}
```

- **`phase`**：`waiting` 是请求已发出、还没收到第一个增量；`between-calls` 是轮次进行中但模型没在生成（通常是工具在执行）。只有 `thinking` / `text` / `tool-args` 表示正在出字。
- **`call`**（一次模型调用；一轮里每次工具调用后模型会再被调一次）：`status`（`streaming` / `done` / `error` / `aborted`）、`requestedAt` / `firstTokenAt` / `lastTokenAt` / `endedAt`、`timeToFirstTokenMs`、`outputTokens`、`tokensPerSecond`（首字以来的平均）、`recentTokensPerSecond`（最近 2 秒，只在生成中有值）、`estimated`、`usage`（provider 报回的 `input` / `output` / `cacheRead` / `cacheWrite`，生成中或 provider 不报时为 `null`）、`model`（`{ provider, id }`）。
- **`turn`**（一轮的汇总）：`status`（`running` / `completed` / `cancelled` / `failed`）、`modelCalls`、`outputTokens`、`generationMs`、`tokensPerSecond`、`estimated`。

### 口径

- **时间戳来自运行时**，不是插件收到事件的时刻。
- **首字延迟** = 首个任何类型的增量（思考、正文、工具参数都算）− 请求发出。宿主没观察到请求发出（例如插件在生成中途才激活）时为 `null`。
- **生成速度** = 输出 token ÷（结束时刻，生成中为此刻 − 首字）。分母不含排队和首字前的等待；轮次的速度只累加各次调用「首字到结束」，不含工具执行。生成时长不到 250ms 时为 `null`，别显示成几千 tok/s。
- **近期速度** = 最近 2 秒内的输出 token ÷ 2 秒（首字后不足 2 秒按首字以来算，不足 250ms 为 `null`）。它反映「此刻」的快慢：模型停顿时降到 0，而平均速度只会慢慢往下掉。它始终是估算值，调用结束后为 `null`。实时读数用它，结算用 `tokensPerSecond`。
- **停顿了多久** = `sampledAt − lastTokenAt`。两者同一时钟，别拿插件自己的 `Date.now()` 去减。
- **估算与真实值**：生成中 provider 还没报 usage，`outputTokens` 按已收到的字符估算（中日韩文字约一字一 token，其余约四字一 token，并用同一会话上一次调用的真实值校准），`estimated: true`；调用结束后换成 provider 报的真实值。provider 不报 usage（报回 0）时一直保持估算。估算值建议加「≈」或「约」。
- **输出 token 包含思考**：provider 报的 output 通常含推理 token，速度也按它算。

### 刷新频率

首字之后、调用结束之前，宿主约每 250ms 推一次（hook 也按这个节奏重渲）。**模型停顿、没有新事件时也照推**，所以近期速度会自己降下来，插件不需要自己开定时器；连续 60 秒没有新增量时停止推送。阶段切换、调用结束、切会话时立即推。等首字阶段（`waiting`）读数不变，不推；要显示「已等待 3.2s」这类计时，请用 `requestedAt` 自己计时。插件**不需要也不应该**节流到更快；需要更慢（比如每秒刷新一次文字）在展示层做即可。

团队会话暂不提供指标（`supported: false`）。

## 对话：驾驶
## 对话：驾驶

需要 `agent.session.write`。

```ts
await ctx.conversation.sendPrompt("总结一下这个 diff"); // 发起一轮用户对话（渲染成用户气泡）
ctx.conversation.insertText("草稿文本");                 // 仅填输入框，不发送，供用户编辑
await ctx.conversation.abort();                          // 中断当前轮
```

`sendPrompt` 作用于**活动会话**，宿主没有活动会话时（例如用户停在新会话页）会抛错。插件若在这种状态下也要把话说出去，先建一个：

```ts
const { cwd } = state;                       // conversation-changed 给的 ConversationState
if (!cwd) await ctx.conversation.createSession(myWorkspaceCwd); // resolve 时会话已就绪
await ctx.conversation.sendPrompt("处理画布上新贴的备注");
```

`createSession(cwd, { navigate })` 建完即设为活动会话，默认跳转到对话页（与用户手动发送的观感一致）；后台任务可传 `navigate: false` 留在当前路由。执行模式跟随宿主当前选择。它**不做复用判断**——已有活动会话时照样新建，要不要新开由插件按自己的语义决定。与 `official.sessions.create`（按 sessionId 显式寻址、与当前路由无关的后台编排）的分工是：`createSession` 仍然是「用户当前正在看的那个会话」这条线。

> **已移除（Plugin API `^2.33.0` / SDK `^0.4.0`）**：`ctx.conversation.presentTurn` 及 `PluginConversationTurn*` 结果卡片 API 已删除，宿主也不再渲染或读取旧会话里的插件结果卡片。语音转写应作为宿主用户消息发送，由 Agent 在同一会话里回复并调用插件工具，回复就是普通的助手消息；操作审计与过程留在插件自己的活动面板/记录页（可用 `registerRecordView` / `openRecordView`）。

插件需要把一次任务记录在对话区独立展示时，用 `ctx.ui.registerRecordView({ recordType, component })` 注册记录内容，并在活动面板索引里调用 `ctx.ui.openRecordView(recordType, recordId, { title? })`。宿主打开 `/record/<pluginId>/<recordType>/<recordId>`：自带返回当前对话的按钮、标题和右侧活动面板，插件组件收到 `{ pluginId, recordType, recordId, params?, renderMessageList? }` 只负责渲染记录内容。需要 `ui.slot.activity-tab` 与 Plugin API `^2.29.0`；旧宿主没有这两个方法，调用前判空。Plugin API `^2.31.0` 起宿主还会传入 `renderMessageList(messages)`，传入 `{ id, role: "user" | "assistant", text, streaming? }` 即可复用宿主会话消息列表的流式渲染；插件不应自己绘制消息卡片。

## 注册 Agent 工具

`ctx.agent.registerTool` 让插件用 JS 注册一个 **agent 可见的工具**：coding-agent 只看到工具 shell（schema + 描述），实际执行经 IPC 回到你的 renderer handler。需要 `agent.tools.register`（注册）+ `agent.toolHandler.execute`（执行）。返回 `Disposable`。

工具描述应准确说明自身功能、作用对象和真实前提；确有容易混淆的不同资源时，可补充区分说明。多操作工具还应区分查询与修改，例如查询状态不代表要求导入或运行。Skill 的 frontmatter 保持完整的功能描述，不应为了防误调用而缩窄专业能力、要求用户显式点名或已有项目。是否选用由模型结合用户目标和上下文判断；选用后应正常执行完成任务所需的专业流程，但加载 Skill 本身不构成执行无关动作的授权。

工具描述通过模型的工具定义传递，不再在系统提示词中重复列出；通用选择原则由 Coding Agent 提供。App Action 的发现说明另见 [app-actions.md](./app-actions.md#模型选择边界)，不能用工具使用说明替代宿主权限校验。

```ts
interface PluginAgentToolRegistration<TInput = unknown> {
  id: string;                 // 插件内唯一
  name?: string;              // LLM 可见工具名（默认取 id）
  label?: string;             // 宿主 UI 展示名（Work 工具头等）。可用 %catalogKey%；不发给模型
  description: string;        // 发给模型的工具描述：准确说明功能、作用对象和真实前提
  parameters: object;         // JSON Schema（可用 TypeBox 产出）
  scope_use?: string[];       // 允许出现的对话场景（见下）。fail-closed：缺省/空 = 任何场景都不出现
  requires?: string[];        // 需要的会话能力（如 "knowledge"），一般插件无需设置
  timeoutMs?: number;
  context?: { conversation?: "summary" | "messages" }; // 大上下文 opt-in，缺省只传消息数
  handler: (context: PluginAgentHandlerContext<{
    kind: "tool-call";
    timestamp: number;
    toolCallId: string;
    toolId: string;
    toolName: string;
    input: TInput;
  }>) => unknown | Promise<unknown>;
}
```

```ts
ctx.agent.registerTool({
  id: "word-count",
  description: "统计一段文本的字数。当用户想知道字数时调用。",
  parameters: {
    type: "object",
    properties: { text: { type: "string" } },
    required: ["text"],
  },
  scope_use: ["conversation", "project"],
  handler: async ({ trigger: { input } }: { trigger: { input: { text: string } } }) => {
    return { count: input.text.length };
  },
});
```

- handler 的**返回值**会被宿主格式化成工具结果文本回给模型；该工具结果的 `details` 为 `{ pluginId, toolId, result }`（`result` = 你的返回值）。
- **返回 `cards` 即可产消息卡片**：若返回值含 `cards: CardDescriptor[]`，宿主会把它**提升**到 `details.cards`（消息卡片的 settled 数据源）并从模型可见文本里**剔除**。配合 `ctx.ui.registerCardRenderer` 即可让插件**用自己的工具**在消息下方渲染卡片——见 [message-cards.md](./message-cards.md#第三方插件如何拿到卡片数据)。
- 插件激活会等待工具 schema 注册完成；注册 / 注销 / 权限或启停变化会刷新空闲的对话 session。
- handler 需要读插件自己的配置时，直接闭包引用插件内的配置 store（`ctx.storage` / `ctx.secrets`）；
  宿主不再向 handler 注入配置快照（ADR-0105）。

### `scope_use`：按对话场景限定工具出现范围

工具是否暴露给 agent 由 `scope_use` 决定——它和内置工具完全同一套机制。**fail-closed**：不声明 `scope_use`（或给空数组）= 该工具在**任何场景都不出现**。所以注册 agent 工具时**务必显式声明** `scope_use`。

会话场景 slug（7 个）：

| slug | 场景 |
|---|---|
| `conversation` | 普通对话（`~/.astravia/conversation`） |
| `project` | 普通项目中对话 |
| `im-claw` | Claw IM 对话（飞书/微信网关） |
| `batch` | 批量任务 |
| `automation` | 自动化/定时任务 |
| `kb-processing` | 知识库加工 |
| `cli` | 裸 CLI / SDK（fallback） |

要点：

- 只声明工具**真正适用**的场景。例如业务查询工具一般给 `["conversation", "project"]`；批量/加工是非交互后台场景，通常不该出现。
- `scope_use` 只能“减”——它从“宿主已注入的工具”里过滤，不能让工具凭空出现在未注入插件的场景。
- 输入栏的开关 badge 也会跟随对应工具的 scope：工具在当前场景不出现时，对应 badge 自动隐藏（见 [ui-slots.md](./ui-slots.md#输入栏动作-registerinputaction) 的 `requiresActiveTool`）。
- `requires` 是另一条正交轴（会话能力，如 `"knowledge"`）；与 `scope_use` 取交集才激活。一般插件无需设置。
- `agent_mode` **已废弃**（ADR-0071）：容忍传入但被忽略，工具在任何模式下可用性与顺序一致。要收窄使用场景，写进 description 的反向触发段。见 [工作模式](#工作模式agent_mode)。

## 注册 Coding Agent Hook

`ctx.agent.registerHook()` 动态注册 Coding Agent 原生生命周期 Hook。插件与内置 Codex/Claude
adapter 进入同一个 Session Hook Runtime，使用相同的事件时机、结果聚合和 Stop 安全语义；Desktop
不会另建一套工具 Hook。需要同时授权 `agent.hooks.register` 和 `agent.hookHandler.execute`；当前只对
所有插件使用同一套动态 Agent handler 合同。

```ts
const hook = ctx.agent.registerHook({
  id: "protect-destructive-tools",
  eventName: "PreToolUse",
  scope_use: ["conversation", "project"],
  toolNames: ["bash", "write"], // 可选；缺省/空 = 所有工具
  timeoutMs: 3000,
  handler({ event }) {
    const input = event.toolInput;
    if (
      event.tool.hostName === "bash" &&
      typeof input === "object" && input !== null &&
      "command" in input && input.command === "rm -rf /"
    ) {
      return { action: "block", reason: "拒绝执行危险命令" };
    }
    return { action: "continue" };
  },
});

// 动态卸载；插件停用、重载或卸载时宿主也会自动清理。
hook.dispose();
```

`eventName` 与 `event` 是判别联合，handler 的返回值也按事件收窄：

| 事件 | 主要字段 | 事件专属结果 |
| --- | --- | --- |
| `SessionStart` / `SessionEnd` | 会话来源或结束原因 | 通用 continue / block / stop |
| `UserPromptSubmit` | prompt、turnId | 通用结果，可追加 context / feedback |
| `PreToolUse` | tool、toolInput、toolUseId | 可返回 `updatedToolInput` |
| `PermissionRequest` | tool、toolInput、runIdSuffix | 可返回 allow / deny 决策与消息 |
| `PostToolUse` / `PostToolUseFailure` | 工具响应或错误 | 通用结果 |
| `PreCompact` / `PostCompact` | manual / auto trigger | 通用结果 |
| `SubagentStart` / `SubagentStop` | agentId、agentType、停止信息 | `SubagentStop` 可请求继续 Agent |
| `Stop` | 最后回复与 Stop 状态 | 可返回 `continue-agent` 与续跑片段 |
| `AssistantMessagePreCommit` | 回复正文、待执行的工具调用、已拒绝次数 | 只能返回 `continue` 或 `reject`，见[在回复显示之前检查](#在回复显示之前检查) |

通用结果包括 `continue`、`block` 和 `stop`；`continue` 可附加 `additionalContexts` 或
`feedbackMessage`。事件完整字段以 `PluginCodingAgentHookEvent` 类型为准。宿主内部的 transcript 路径
不会下发给插件。

- `scope_use` 必填且 fail-closed；`toolNames` 是额外过滤轴。`agent_mode` 已废弃（ADR-0071）：容忍传入但被忽略，Hook 在所有工作模式下都按 `scope_use` 与 matcher 触发。
- 单次事件 dispatch 使用注册表快照；并发注册或注销只影响下一次 dispatch。
- handler 默认 3 秒超时，Desktop 最多接受 30 秒。异常、超时或非法返回值会记录诊断并 fail-open；只有通过事件专属校验的显式结果会改变 Agent 行为。
- `PreToolUse` 可加 `required: true`（Plugin API `^2.18.0`），把这个检查改成必须通过：handler 抛错、超时、返回非法结果或联系不上时，这次工具调用被阻止，模型和用户会在工具结果里看到是哪个检查、为什么没完成。缺省为 `false`。几点要注意：
  - 用 `toolNames` 把范围收到真正需要的工具；不写就是所有工具，检查一旦出故障，Agent 什么都做不了。
  - `required` 写在别的事件上、或不是布尔值，整条 Hook 注册失败，不会悄悄降级成可选检查。
  - 只在插件已启用且 Hook 注册成功后生效；插件被停用或没加载起来时没有这道检查。
  - 旧宿主会忽略这个字段、照常放行，所以依赖它的插件必须把 `pluginApiVersion` 写成 `^2.18.0`。
- Hook 不能扩大宿主工具权限，也不能绕过 execution mode / sandbox / confirmation。
- handler 可使用受权限约束的 `host`；返回值会在 Main 进程首次进入 Hook 领域边界时做结构校验。

### 在回复显示之前检查

`AssistantMessagePreCommit`（Plugin API `^2.21.0`）在模型写完一条回复、但用户还没看到、历史也还没保存时触发。返回 `reject` 后，宿主在后台把这条回复和 `feedback` 交给模型重写；用户只会看到通过检查的那一条，被拒的回复和 `feedback` 不显示、不保存，也不参与压缩和导出。想让用户看到纠偏过程时，继续用 `Stop` 的 `continue-agent`。

```ts
ctx.agent.registerHook({
  id: "answer-format",
  eventName: "AssistantMessagePreCommit",
  scope_use: ["conversation", "project"],
  handler({ event }) {
    // 只检查最终回答；还要调用工具的中间回复直接放行。
    if (event.toolCalls.length > 0) return { action: "continue" };
    if (event.assistantMessage.includes("## 结论")) return { action: "continue" };
    return { action: "reject", feedback: "回答必须包含「## 结论」一节。", maxRetries: 2 };
  },
});
```

| 字段 | 缺省 | 说明 |
| --- | --- | --- |
| `feedback` | 必填 | 为什么不通过、要怎么改。只有模型能看到。 |
| `maxRetries` | `3` | 这条回复最多重写几次，0 到 10 的整数。 |
| `onExhausted` | `"deliver"` | 次数用完还不通过时：`"deliver"` 把最后一次的回复交给用户，`"fail"` 改为显示一条错误，回复内容不显示。 |

- **注册后不再逐字显示。** 宿主要等检查通过才能放出内容，所以 `scope_use` 覆盖到的会话里，每条回复都会等写完再一次出现。只在真的需要静默打回时注册，不需要时用 `dispose()` 注销，下一个 Turn 起恢复逐字显示。
- 一个 Turn 里的每条模型回复都会触发，包括要调用工具的中间回复。工具在检查通过后才执行，被拒回复里的工具不会执行。
- 每次重写都是一次完整的计费请求，并且不计入设置里的「用量」。插件想留记录，用自己的 logger 记。
- 多个插件同时拒绝时，`feedback` 合并后一起给模型，`maxRetries` 取最小值，任何一个写了 `"fail"` 就按 `"fail"` 处理。
- handler 抛错、超时或返回非法结果时这条回复放行，不能把它当成唯一的安全防线。
- 旧宿主不认识这个事件，注册会抛错，所以 `pluginApiVersion` 要写成 `^2.21.0`。

## 注册动态系统提示词 Provider

`ctx.agent.registerSystemPromptProvider()` 注册一个 TypeScript handler，在每个 **Agent Turn 开始、`before_agent_start` 扩展执行前**求值。它适合按插件设置、模型、会话场景、当前消息或工具状态动态生成和修改提示词。注册需要 `agent.systemPrompt.write`；修改非本插件 block 还需要 `agent.systemPrompt.fullControl`；返回 `setToolEnabled` 或调用 `actions.tools.*` 还需要 `agent.tools.control`；请求续跑还需要 `agent.continuation.register`。

### Turn 与 effect 的生效边界

Turn 是宿主为一次任务推进建立的执行边界，其中可以包含多次模型调用和工具调用。动态
Provider 与 handler effect 遵循以下时序合同：

- System Prompt Provider 默认在一个 Turn 内只执行一次，不会在该 Turn 的每次模型调用前重新执行；
  它产生的 Prompt/Tool effects 会在同一 Turn 的后续模型调用中重放。提示词取决于用户最新要求时，
  见[用户中途改要求时刷新](#用户中途改要求时刷新)。
- 工具 handler 调用 `actions.*` 产生的 effects，在 handler **成功返回后**提交，从当前 Turn
  的下一次模型调用开始生效；handler 抛错、超时或返回非法结果时不提交这些 effects。
- 同一 Turn 内对同一个 Prompt block 或工具连续操作时按提交顺序应用，后提交的操作覆盖先前状态。
  因此工具 handler 可以用 `actions.tools.enable()` 覆盖 Turn 开始时 Provider 写入的 disable。
- 这些 effects 是 Turn-local 状态，不会作为全局配置持久化。下一个 Turn 会从新接纳的运行时快照
  开始，并重新执行 Provider。
- 修改插件自己的内存缓存、文件或设置不会让 Provider 在当前 Turn 重新求值。如果一个工具改变了
  Provider 的判定条件，并要求 Agent 在同一 Turn 继续使用受控工具，该工具必须同时通过
  `actions.tools.*` 写入当前 Turn；仅更新判定条件只能影响下一个 Turn。

下面是通用的“初始化前隐藏后续工具、初始化成功后同轮放行”模式：

```ts
const DOMAIN_TOOLS = ["domain_inspect", "domain_publish"] as const;

ctx.agent.registerSystemPromptProvider({
  id: "domain-tool-gate",
  async handler({ session }) {
    const ready = await hasDomainState(session.cwd);
    return DOMAIN_TOOLS.map((toolName) => ({
      type: "setToolEnabled" as const,
      toolName,
      enabled: ready,
    }));
  },
});

ctx.agent.registerTool({
  id: "domain-initialize",
  name: "domain_initialize",
  description: "Initialize the domain state required by the follow-up tools.",
  parameters: { type: "object", additionalProperties: false },
  scope_use: ["project", "conversation"],
  async handler({ session, actions }) {
    await initializeDomainState(session.cwd);
    for (const toolName of DOMAIN_TOOLS) actions.tools.enable(toolName);
    return { ok: true };
  },
});
```

如果省略 handler 中的 `actions.tools.enable()`，即使初始化已经改变了 Provider 下一次读取的状态，
当前 Turn 也不会重新执行 Provider；这些后续工具要到下一个 Turn 才会出现。

```ts
const domainSettings = new DomainSettingsStore(ctx.storage);

ctx.agent.registerSystemPromptProvider({
  id: "domain-guidance",
  timeoutMs: 3000,
  context: { systemPrompt: "full", conversation: "messages" }, // 大上下文 opt-in
  handler(context) {
    const { plugin, session, model, conversation, runtime, trigger, systemPrompt, actions, host } = context;
    return [{
      type: "addBlock",
      block: {
        id: `plugin.${plugin.id}.domain-guidance`,
        content: [
          domainSettings.current().instructions,
          `scenario=${session.scenario}`,
          `model=${model.provider}/${model.id}`,
          `messages=${conversation.messageCount}`,
          `tools=${runtime.activeToolNames.join(",")}`,
          `run=${runtime.runIndex}@${trigger.timestamp}`,
        ].join("\n"),
        priority: 850,
      },
    }];
  },
});
```

handler 上下文按稳定职责分组。插件配置不随 handler 上下文复制；在 `activate()` 中创建基于
`ctx.storage` / `ctx.secrets` 的配置 store，再由 handler 闭包读取：

- `plugin`：插件 id、当前 contribution id。
- `session`：session id、cwd、对话场景。
- `model`：provider、model id、API、输入能力、context window、最大输出 token。
- `conversation`：本次调用实际使用的消息快照和消息数（通过 `registration.context.conversation` 控制传 summary 还是 messages）。
- `runtime`：当前激活/可用工具名、当前 session 的 Agent run 序号。
- `trigger`：触发类型和时间戳。
- `systemPrompt`：**可选**。当前 system prompt 快照（base/current 的 blocks 和 rendered 文本）。通过 `registration.context.systemPrompt` 控制传入粒度：`"none"`（缺省，无此字段）、`"blocks"`、`"rendered"`、`"full"`。
- `actions`：**副作用操作集**，调用后累积到 handler 返回值一并提交，见下表。
- `host`：宿主简化版 API（`{ fs, conversation }`）。

`registration.context` 控制宿主以什么粒度序列化上下文发过来：

```ts
{
  systemPrompt?: "none" | "blocks" | "rendered" | "full"; // 缺省 "none"
  conversation?: "summary" | "messages";                    // 缺省 "summary"
}
```

### 副作用操作集（`actions`）

所有 handler 均可调用，操作暂存到 effects 数组，handler 返回后宿主统一处理：

| 方法 | 效果 |
|------|------|
| `actions.systemPrompt.addBlock(block)` | 新增 system prompt 块 |
| `actions.systemPrompt.replaceBlock(id, block)` | 替换块内容 |
| `actions.systemPrompt.updateBlock(id, patch)` | 更新块的部分字段 |
| `actions.systemPrompt.removeBlock(id)` | 删除块 |
| `actions.systemPrompt.setBlockEnabled(id, enabled)` | 开关块 |
| `actions.tools.setEnabled(name, enabled)` | 开关工具 |
| `actions.tools.enable(name)` | 启用工具 |
| `actions.tools.disable(name)` | 禁用工具 |
| `actions.continuation.request(result)` | 请求续跑（下一轮注入用户消息） |

返回 operation 按数组顺序执行，支持 `addBlock`、`replaceBlock`、`updateBlock`、`removeBlock`、`setBlockEnabled`、`setToolEnabled`、`requestContinuation`。`write` 权限只能操作 `plugin.<本插件 id>.*`；工具开关与续跑操作还会分别校验 `agent.tools.control` 和 `agent.continuation.register`。宿主会校验所有返回值并补齐可信的 block source。handler 异常或超时只跳过该 provider，不阻止模型调用。

### 用户中途改要求时刷新

任务运行中用户可以继续追加要求。Provider 缺省不会因此重跑，提示词里若写着上一版要求（例如「周报周二提交」），
模型会同时看到用户的新说法和过期的提示。注册时加 `refresh: "user-input"`（Plugin API `^2.18.0`）即可：

```ts
ctx.agent.registerSystemPromptProvider({
  id: "report-schedule",
  refresh: "user-input", // 缺省 "turn"：每个 Turn 只求值一次
  handler({ plugin }) {
    return [{
      type: "addBlock",
      block: { id: `plugin.${plugin.id}.schedule`, content: schedule.describe() },
    }];
  },
});
```

- 追加的消息被处理、它的 `UserPromptSubmit` Hook 跑完之后才重新求值，所以可以在 Hook 里更新状态、在 Provider 里读取。
  工具执行完继续调用模型、自动续跑、后台任务通知都不触发；排队消息要等轮到它才算。
- 新结果整份替换这个 Provider 的旧结果，包括提示词、工具开关和尚未用掉的续跑请求；其他 Provider 和工具 handler
  提交的 effects 不变。续跑请求会随重新求值再次提交，请带上 `idempotencyKey`。
- 重新求值抛错、超时或结果非法时，旧结果同样作废，本 Turn 余下的调用里没有这个 Provider 的内容。
- **内容变了就有缓存代价**：系统提示词排在对话历史前面，文本一变，模型服务商要把整段历史重新处理一次，长对话里会更慢也更贵。
  要求没变时请返回逐字相同的内容，不要把时间戳、`runtime.runIndex`、消息条数写进提示词；改工具开关的代价更大。
- 旧宿主忽略这个字段，仍然每个 Turn 求值一次。

## 注册 Agent 自动续跑策略

`ctx.agent.registerContinuationProvider()` 注册一个在 Agent 到达自然停止点时执行的策略。它与
`conversation.sendPrompt()` 不同：不会立即发起新对话，而是在当前 Agent Loop 没有更多工具、
steering 或 Todo continuation 后，决定是否注入一条用户消息继续下一轮。需要
`agent.continuation.register`。

```ts
ctx.agent.registerContinuationProvider({
  id: "workflow-next-step",
  timeoutMs: 3000,
  context?: { conversation?: "summary" | "messages" }; // 大上下文 opt-in
  async handler({ session, plugin, actions }) {
    const task = findPendingTask(session.id);
    if (!task) return null; // 允许 Agent 正常结束
    return {
      text: `继续处理工作流任务：${task.description}`,
      idempotencyKey: task.id,
    };
  },
});
```

- Todo continuation 优先；只有 Todo 不要求继续时才检查插件策略。
- 多个策略按插件 id 和 provider id 稳定排序，每个停止点最多采用一个结果。
- `idempotencyKey` 在会话内去重，避免同一任务被重复注入。
- handler 默认 3 秒超时；异常、超时、空文本都按“无需继续”处理，不阻止 Agent 正常结束。
- 单次 Agent run 最多接受 8 次插件 continuation，防止插件造成无限循环。
- 返回的 `Disposable`、插件停用、重载或卸载都会注销该策略。

## 命令执行 command

`ctx.command.run` 在**宿主主进程**用 `execFile` 跑命令（**不走 shell**，参数数组传递，无注入）。需：

1. 权限 `agent.command.run`
2. `plugin.json` 的 `commands` 声明该二进制名
3. 用户未在设置里关闭该命令

```ts
interface PluginCommandApi {
  run(
    file: string,
    args?: string[],
    options?: { cwd?: string; env?: Record<string, string>; timeoutMs?: number },
  ): Promise<{ stdout: string; stderr: string; exitCode: number | null }>;
}
```

```ts
const { stdout, exitCode } = await ctx.command.run("git", ["status", "--porcelain"], {
  cwd: projectRoot,
  timeoutMs: 30_000, // 宿主会 clamp（当前上限约 120s）
});
```

- 未声明 / 用户关闭 / 无权限：拒绝（关闭时宿主会通知用户）。
- 非零 exit：**resolve** 并带 `exitCode`，不 throw（spawn 失败才 reject）。
- 粒度 = **可执行文件名**（`git` 的所有子命令共用一条声明）。见 ADR-0032、[manifest commands](./manifest.md#commands)。

示例：`packages/plugins/presets/git`。

## 长驻进程 command.spawn

`ctx.command.spawn` 启动**长驻**进程（如本地 dev server，ADR-0054）。治理与 `run` 同模式：清单 `commands` 声明二进制 + 用户可关；但权限是独立的 `agent.command.spawn`。

```ts
interface PluginCommandApi {
	spawn(
		file: string,
		args?: string[],
		options?: {
			cwd?: string;
			env?: Record<string, string>;
			/** 宿主分配空闲端口，并替换 args/env 值中的字面量 `{{PORT}}`。 */
			allocatePort?: boolean;
		},
	): Promise<PluginCommandSpawnHandle>;
}

interface PluginCommandSpawnHandle {
	spawnId: string;
	pid: number;
	port?: number; // allocatePort 时有值
	stop(): Promise<void>; // SIGTERM 进程树，宽限后 SIGKILL；幂等
	status(): Promise<{ running: boolean; pid: number; port?: number; exit?: { exitCode: number | null; signal: string | null }; recentOutput: string }>;
	onExit(listener: (exit: { exitCode: number | null; signal: string | null }) => void): Disposable;
}
```

- 子进程运行在**独立进程组**：`stop()` 杀整棵树（vite 的 esbuild 子进程等不会残留）。
- 宿主兜底回收：插件禁用/卸载/重载、App 退出时统一清扫；每插件并发 spawn 上限 8。
- `recentOutput` 是 stdout+stderr 合并环形缓冲（约 64KB 尾部），用于诊断/进度。
- 端口竞争极小概率存在：配合 `--strictPort` 类参数，启动失败（onExit）后重试一次即可。

示例：`packages/plugins/presets/astravia-ui-design`（设计引擎 vite dev server 与 `npm install`）。

## 插件依赖的 CLI

插件要用第三方命令行工具时，在清单里声明怎么探测、怎么安装，由宿主执行：

```json
{
  "pluginApiVersion": "^2.23.0",
  "providers": {
    "cli": [
      {
        "id": "lighthouse",
        "command": "lighthouse",
        "optional": true,
        "probe": { "args": ["--version"] },
        "install": { "command": "npm", "args": ["install", "-g", "lighthouse"] }
      }
    ]
  }
}
```

```ts
const status = await ctx.cliProviders.getStatus("lighthouse"); // { phase, version?, message?, recentOutput }
if (status.phase === "missing") await ctx.cliProviders.install("lighthouse"); // 放在用户点击「安装」之后
const result = await ctx.cliProviders.run("lighthouse", [url, "--output=json"], { timeoutMs: 180_000 });
```

- **不写 `optional`**：启用插件时探测，没有就自动安装；装好之前，**整个插件的 Agent 能力（工具、技能、Hook）都不启用**。只给离了它就没法工作的 CLI 用。
- **`optional: true`**（Plugin API `^2.23.0`）：只探测，没有时状态为 `"missing"`，不自动安装，也不影响其他能力。适合只有部分功能用到的工具。
- `install()` 会改动用户的电脑，只在用户点击后调用。进度用 `onStatusChanged` 看，`recentOutput` 是安装日志的末尾；失败时 `phase` 为 `"failed"`，再次调用即重试。
- `retry()` 重新探测，适合用户自己在终端装完之后。
- `version` 从探测输出里取，输出不含版本号时没有这个字段。
- 没就绪时 `run` / `spawn` 会抛错，先检查 `phase === "ready"`。命令和参数不经过 shell。

## 离屏截图 capture.offscreen

`ctx.capture.offscreen` 让宿主用**主进程隐藏窗口**加载并截取一个 http(s) 页面（权限 `capture.offscreen`）。与 html-to-image 等 DOM 克隆方案不同，它走真实 Chromium 渲染管线，产出与页面在屏显示逐像素一致的位图（无克隆重排的断行/亚像素偏差），且完全不占插件所在渲染进程的主线程。旧宿主上 `ctx.capture` 为 `undefined`，使用前判空。

```ts
interface PluginCaptureApi {
	offscreen(options: {
		url: string; // 仅 http(s)
		width: number; // 视口 CSS 尺寸
		height: number;
		sessionKey?: string; // 同 key 串行复用同一窗口；url 未变则跳过重新加载（SPA 切路由零加载）
		prepareScript?: string; // 加载/复用后注入执行（如 postMessage 切路由）
		readyExpression?: string; // 轮询到真值才截（页面自己的「渲染完成」信号）
		settleMs?: number; // 就绪后静置（上限 5s）
		timeoutMs?: number; // 整体超时（上限 60s）
		format?: "jpeg" | "png";
		quality?: number; // 仅 jpeg，0–1
		pixelRatio?: number; // 期望的设备像素比（只升不降，上限 4）；旧宿主忽略
		exactPixelRatio?: boolean; // true 时低于显示器缩放也照办（页面缩放最低 0.25）；旧宿主忽略
	}): Promise<{ dataUrl: string; scaleFactor: number }>;
	releaseOffscreen(sessionKey: string): Promise<void>; // 幂等；下次同 key 重新加载
}
```

- `scaleFactor` 是实际设备像素比。不传 `pixelRatio` 时跟随主显示器（Retina 为 2）。
- `pixelRatio` 用于需要比屏幕更锐的交付图：宿主把窗口与页面缩放同时放大，页面看到的 CSS 视口不变，只有位图更密。显示器本身已够就按显示器出；放大后窗口边长超出宿主上限时自动降低，实际倍率以 `scaleFactor` 为准。缩放按 `sessionKey` 隔离，需要指定倍率时请带 `sessionKey`（一次性请求共用一个分区，倍率不同的并发请求可能互相影响）。
- `exactPixelRatio: true` 用于只要缩略图的场景：低于显示器缩放也按 `pixelRatio` 出图，位图越小，宿主在 UI 线程上的同步编码越短（2880×1800 的 JPEG 约 27ms，会卡住所有窗口的输入）。页面缩放最低 0.25，这是 Chromium 的下限，再低它会悄悄抬回去，CSS 视口随之出错；所以实际倍率不低于显示器缩放 × 0.25。缩小后经典滚动条仍占同样的窗口像素，折成 CSS 像素更宽（0.25 时约 60px），要精确 CSS 宽度的页面请隐藏滚动条。旧宿主忽略这个字段，实际倍率仍以 `scaleFactor` 为准。
- 会话窗口闲置约 30s 自动回收；插件禁用/卸载/重载、App 退出时统一清扫；每插件并存会话上限 4。
- `readyExpression` 求值抛错按「未就绪」处理并继续轮询，直到超时。

示例：`packages/plugins/presets/astravia-ui-design` 的画布位图队列（`src/canvas/offscreen-raster.ts`）：一个引擎 dev server 复用一个会话，`prepareScript` 发 `show-frame` 切帧，`readyExpression` 轮询引擎写入的 `window.__astraviaDesignPainted`。

## 文件 API

`ctx.fs` 受权限门控读写文件（`fs.read` / `fs.write`，缺权限**抛错**）。

```ts
interface PluginFsApi {
  readDir(dirPath): Promise<PluginFsEntry[]>;                 // fs.read
  readFile(filePath): Promise<{ content: string; encoding: "utf8" | "base64" }>; // fs.read
  readBinaryFile(filePath): Promise<{ data: string; mimeType: string; size: number }>; // fs.read
  writeFile(filePath, content: string, encoding?: "utf8" | "base64"): Promise<void>; // fs.write；base64 写二进制
  stat(filePath): Promise<{ size; modifiedAt; createdAt } | null>; // fs.read
  rename(oldPath, newPath): Promise<void>;                   // fs.write
  delete(targetPath): Promise<void>;                         // fs.write
  move(sourcePath, destDir): Promise<void>;                  // fs.write
  createDirectory(dirPath): Promise<void>;                   // fs.write
  listFilesRecursive(rootPath, options?): Promise<{ name; path; relPath }[]>; // fs.read
}
// PluginFsEntry: { name, path, isDirectory, size, modifiedAt }
```

`listFilesRecursive` 跳过点开头的条目和宿主默认的忽略目录（`node_modules`、`.git`、`dist`、`build`、`out`、`target`、`coverage`、`.next`、`.turbo`、`.cache`），最多返回 10,000 个文件。本地项目和 `ssh://` 远程项目都支持。

大仓库里只找某几种文件（比如 monorepo 里所有的 `package.json`）时，用 `options` 让宿主在遍历时就筛好，不要列出全部文件再自己筛。那样会先撞到 10,000 的上限，排在后面的项目就漏掉了：

```ts
const manifests = await ctx.fs.listFilesRecursive(cwd, {
  names: ["package.json", "Makefile"], // 只要这些文件名（精确匹配），上限按命中数算
  ignoredDirectories: ["vendor"],     // 在默认忽略目录之外再跳过这些
});
```

两个字段都只接受单个文件名或目录名（不能带 `/`，也不能是 `.` / `..`），每个最多 64 项。`options` 从 Plugin API `2.8.0` 起可用；更旧的宿主会忽略它并返回全部文件，所以要兼容旧宿主的插件应当自己再按文件名筛一遍。

### 让用户选择目录或文件

`ctx.fs` 平时只能访问已添加的项目。要用项目之外的位置，请用户在系统选择框里选，需要 Plugin API `^2.23.0`：

```ts
const grant = await ctx.fs.pickDirectory({ access: "read" }); // 取消时为 null
if (!grant) return;
const robots = await ctx.fs.readFile(`${grant.path}/robots.txt`);
await ctx.storage.writeFile("binding.json", JSON.stringify({ grantId: grant.grantId }), "utf8");
```

- **选中即授权，只授给你这个插件**，重启后仍然有效，不必每次都让用户选。用户可以在插件详情页撤销，卸载时清除。
- `access: "write"` 包含读，另外需要 `fs.write`。缺省只读；只读授权不能写、改名或删除。
- `grantId` 不变：再次选择同一位置返回同一个。保存它，不要只存路径。
- `pickFile({ filters: [{ name: "CSV", extensions: ["csv"] }] })` 只授权那一个文件。
- 用之前先确认还在：`listGrants()` 返回当前有效的授权，`available: false` 表示目录被移走或磁盘没接上；`onDidChangeGrants` 在增加、归还或被用户撤销时触发。不再需要时用 `releaseGrant(grantId)` 归还。
- 只支持本机位置。用户要选的是 Astravia 里已有的项目时，用 [`ctx.projects`](./projects-and-spaces.md)，不需要再选一次。

同一份 `fs` API 也通过工具 handler 的 `host.fs` 暴露给 agent 工具 handler。

## 网络 API

`ctx.network.request` 通过宿主主进程发起 HTTP(S) 请求，避免 renderer CORS 差异。需要 `network.fetch`；请求与响应各最多 32 MiB，超时最多 300 秒。调用绑定当前插件的 capability session，插件 id 不由 renderer 传入。

```ts
const response = await ctx.network.request<{ data: unknown[] }>({
  url: "https://api.example.com/v1/items",
  method: "POST",
  headers: { Authorization: `Bearer ${apiKey}` },
  body: { type: "json", value: { query: "example" } },
  responseType: "json", // "json" | "text" | "base64"
  timeoutMs: 30_000,
});
```

`body.type` 也可取 `"multipart"`，通过 `fields` 和 base64 `files` 组装表单。API 返回 `{ ok, status, statusText, headers, body }`，非 2xx 不自动抛错；JSON 错误响应若不是合法 JSON，会以文本返回。响应按流读取，超过上限会立即中止。

### 抓取网页

`GET` 默认跟随最多 5 次重定向，每一跳都重新检查 `allowedHosts`。下面几项需要 Plugin API `^2.23.0`：

```ts
const page = await ctx.network.request<string>({
  url,
  responseType: "text",
  encoding: "auto",      // 按 BOM、Content-Type、<meta charset> 识别；缺省始终按 UTF-8
  maxBytes: 2_000_000,   // 自己的上限，最大仍是 32 MiB
  overflow: "truncate",  // 超出时截断并置 truncated: true；缺省报错
});
page.url;                // 跟随重定向之后的最终地址
```

| 选项 | 说明 |
| --- | --- |
| `redirect: "manual"` | 不跟随，直接返回 3xx；`headers.location` 是下一跳的绝对地址。逐跳请求就能得到完整跳转链 |
| `maxBytes` / `overflow` | JSON 响应不能截断，截断后必然解析失败 |
| `encoding` | `"auto"`，或 `"gbk"`、`"shift_jis"` 等编码名；只对 `responseType: "text"` 有效。非法字节替换成 `\uFFFD`，不报错 |

要原始字节就用 `responseType: "base64"`。选项写错会报错，不发请求。旧宿主会忽略这些选项（全部跟随、按 UTF-8 解码），依赖它们的插件必须写 `^2.23.0`。

## 语音输入 ctx.speech

`ctx.speech` 复用宿主的流式语音输入（与输入栏麦克风使用同一套识别器与模型），需要 `speech.input` 权限；缺权限时每个方法都抛 `Plugin permission denied: speech.input`。插件只驱动识别会话并订阅结果，不直接持有麦克风。旧宿主没有这个接口，兼容旧宿主时使用前判空。`pushAudio()` 需要 Plugin API `^2.26.0`，旧宿主没有这个方法，使用它的插件必须声明对应下限，或调用前判空。`speak(text)` 使用宿主系统语音合成播报助手回复（而非识别原文），需要 Plugin API `^2.31.0` 与 `speech.input` 权限，新播报会打断旧播报；旧宿主没有该方法，调用前判空或回退到浏览器语音。`cancelSpeak()` 打断当前正在进行的系统语音播报（全双工 barge-in），需要 Plugin API `^2.32.0` 与 `speech.input` 权限；旧宿主没有该方法，调用前判空。

```ts
interface PluginSpeechApi {
  getStatus(): Promise<PluginSpeechStatus>;
  start(): Promise<{ sessionId: string }>;
  pushAudio(sessionId: string, samples: Float32Array): void;
  stop(sessionId: string): Promise<void>;
  cancel(sessionId: string): Promise<void>;
  speak?(text: string): Promise<void>;
  cancelSpeak?(): Promise<void>;
  onEvent(listener: (event: PluginSpeechEvent) => void): Disposable;
}

interface PluginSpeechStatus {
  supported: boolean;
  phase: "unsupported" | "unavailable" | "ready" | "loading" | "listening" | "stopping" | "error";
  modelId: string;
  errorCode?: PluginSpeechErrorCode;
}

type PluginSpeechErrorCode =
  | "unsupported-platform"
  | "bundled-model-missing"
  | "bundled-model-invalid"
  | "recognizer-start-failed"
  | "recognizer-failed"
  | "microphone-denied"
  | "microphone-silent";

type PluginSpeechEvent =
  | { type: "status"; status: PluginSpeechStatus }
  | { type: "partial"; sessionId: string; text: string }
  | { type: "final"; sessionId: string; text: string }
  | { type: "error"; sessionId?: string; code: PluginSpeechErrorCode };
```

```ts
const sub = ctx.speech.onEvent((event) => {
  switch (event.type) {
    case "status": showState(event.status.phase); break; // phase / errorCode
    case "partial": showTranscript(event.text); break;
    case "final": submitTranscript(event.text); break;
    case "error": ctx.ui.notify({ message: `语音识别失败：${event.code}` }); break;
  }
});

const status = await ctx.speech.getStatus();
if (status.phase === "ready") {
  const { sessionId } = await ctx.speech.start();
  // 结束并保留尾段：await ctx.speech.stop(sessionId);
  // 放弃本次转写：await ctx.speech.cancel(sessionId);
}
// 组件卸载或 activate 清理时：sub.dispose();
```

- `getStatus()`：返回宿主识别器的当前状态。`supported` 为 `false` 或 `phase` 是 `unsupported` / `unavailable` 时先按 `errorCode` 提示原因，不要继续开始；只有 `ready` 时才可 `start()`。`loading` / `listening` / `stopping` 是运行中的过渡状态。
- `start()`：开始一次识别会话并返回 `sessionId`。每次调用都会创建**独立**的识别会话（独立识别流），插件与宿主输入栏、多个插件可以同时听写而互不干扰；模型未就绪或麦克风授权被拒时 reject；麦克风被拒等运行期失败还会通过状态与错误事件同步原因。
- `pushAudio(sessionId, samples)`：把插件自行采集的音频块推给**该**识别会话，样本为 16 kHz 单声道 PCM `Float32Array`。只在插件需要自己采集麦克风（例如悬浮胶囊或自定义录音入口）并复用宿主识别器时使用；不需要时不要调用，由宿主输入栏自己采集。传入已停止或不存在的会话时忽略；`stop()` / `cancel()` 之后不要再推送。
- `stop(sessionId)`：结束该会话并冲刷尾段转写（有尾段时发出 `final`）；`cancel(sessionId)`：结束并丢弃该会话未完成转写。两者只影响传入的会话，其他会话继续运行；宿主未确认时会在超时后清理会话，避免卡死后续 `start()`。
- `onEvent(listener)`：订阅 `status`、`partial`、`final`、`error` 事件；`partial` / `final` 带 `sessionId`，按它忽略不属于自己会话的结果。`status` 是聚合状态：只要还有任意会话在识别，`phase` 就会保持 `listening`，所以停止自己的会话后不要依赖 `ready` 判断结束，以 `stop()` 的 resolve 为准。订阅返回 `Disposable`，组件卸载或 `activate()` 清理时调用 `dispose()`，宿主不会在插件停用时自动释放这个订阅。
- 常见 `errorCode`：`unsupported-platform`（当前平台/架构不支持）、`bundled-model-missing` / `bundled-model-invalid`（随包模型缺失或校验失败）、`microphone-denied`（系统麦克风权限被拒）、`microphone-silent`（长时间收不到声音）、`recognizer-start-failed` / `recognizer-failed`（识别器启动或运行失败）。

## 下载管理 ctx.downloads

`ctx.downloads` 操作宿主下载管理器（设置页下载任务与本地模型库共用同一份任务列表），需要 `downloads.manage` 权限；缺权限时每个方法都抛 `Plugin permission denied: downloads.manage`。插件只提供下载源与保存目录，传输、断点续传、并发队列、进度与持久化由宿主维护。旧宿主没有这个接口，兼容旧宿主时使用前判空。

```ts
interface PluginDownloadsApi {
  start(params: PluginDownloadStartParams): Promise<PluginDownloadItem>;
  pause(id: string): Promise<void>;
  resume(id: string): Promise<void>;
  cancel(id: string): Promise<void>;
  remove(id: string, deleteFile: boolean): Promise<void>;
  list(): Promise<PluginDownloadItem[]>;
  openFile(id: string): Promise<void>;
  showInFolder(id: string): Promise<void>;
  getDefaultDir(): Promise<string>;
  onEvent(listener: (event: PluginDownloadEvent) => void): Disposable;
}

interface PluginDownloadStartParams {
  url: string;
  filename?: string;
  /** 相对 saveDir 的落盘路径，可保留多文件仓库的子目录结构；拒绝绝对路径与路径穿越。 */
  relativePath?: string;
  /** 为 true 时复用同名目标文件并从 .part 断点续传，不再追加 (1) 等后缀。 */
  overwrite?: boolean;
  headers?: Record<string, string>;
  saveDir?: string;
}

interface PluginDownloadItem {
  id: string;
  url: string;
  filename: string;
  path: string;
  totalBytes: number;
  receivedBytes: number;
  status: "queued" | "downloading" | "paused" | "completed" | "failed" | "canceled";
  error?: string;
  createdAt: number;
  completedAt?: number;
  speedBytesPerSec?: number;
}

interface PluginDownloadEvent {
  type: "added" | "updated" | "removed";
  item?: PluginDownloadItem; // added / updated
  id?: string;               // removed
}
```

```ts
const defaultDir = await ctx.downloads.getDefaultDir();
const item = await ctx.downloads.start({
  url: "https://example.com/model.onnx",
  filename: "model.onnx",
  saveDir: `${defaultDir}/my-model`,
});

const owned = new Set([item.id]);
const sub = ctx.downloads.onEvent((event) => {
  if (event.type === "removed") {
    if (event.id) owned.delete(event.id);
    return;
  }
  if (!event.item || !owned.has(event.item.id)) return;
  updateProgress(event.item); // 事件很密，渲染前先合并；按自己的 id 过滤
});

await ctx.downloads.pause(item.id);
await ctx.downloads.resume(item.id);
await ctx.downloads.cancel(item.id);
await ctx.downloads.remove(item.id, true);
// 组件卸载或 activate 清理时：sub.dispose();
```

- `start(params)`：立即返回状态为 `queued` 的条目快照；`saveDir` 省略时使用 `getDefaultDir()`，`filename` 省略时从 URL 路径推断，未设置 `overwrite` 时重名会自动加 ` (1)` 等后缀。传入 `relativePath` 会保留子目录结构；传入 `overwrite: true` 会复用目标文件并从 `.part` 文件断点续传，适合模型多文件重复下载与失败重试。宿主最多同时下载 2 个任务，其余排队；下载完成前内容写入 `.part`，完成后原子重命名为目标文件。
- `pause(id)`：暂停排队或下载中的任务（已下载部分保留）；`resume(id)`：继续已暂停或失败的任务，续传从已写入的字节开始；`cancel(id)`：取消任务，状态变为 `canceled`，不删除已下载文件；`remove(id, deleteFile)`：取消并移除任务记录，`deleteFile` 为 `true` 时尽力删除本地文件。
- `list()`：返回宿主下载管理器的全部任务（按创建时间倒序），不按插件隔离；条目会跨重启持久化，重启时未完成的任务恢复为 `paused`。插件只应操作自己 `start()` 返回的 `id`，并把 id 记录到自己的存储（如 `ctx.storage`）以便重启后对账。
- `openFile(id)`：用系统默认应用打开已下载文件；`showInFolder(id)`：在文件管理器中定位；文件不存在时为空操作。
- `getDefaultDir()`：返回系统「下载」目录，取不到时回退到临时目录。
- `onEvent(listener)`：`added` / `updated` 带完整条目快照，`removed` 带 `id`。事件流来自宿主下载管理器、不按插件过滤，且 `updated` 可能随每个数据块触发得非常密集；回调里按自己的 id 过滤，UI 展示请自行节流或合并。订阅返回 `Disposable`，组件卸载或 `activate()` 清理时调用 `dispose()`，宿主不会在插件停用时自动释放这个订阅。

## 插件私有存储 API

`ctx.storage` 是按插件 id 隔离的持久化文件命名空间，物理目录位于 `~/.astravia/plugin-data/<plugin-id>/`。
公开路径都是相对路径；路径穿越和宿主保留的 `.storage` 路径会被拒绝。调用绑定当前插件的 capability
session，不能伪造其他插件 id。API 以文件和字节为核心，JSON 只是插件选择的序列化格式。

```ts
await ctx.storage.writeFile("records/item.json", JSON.stringify({ id: "item" }, null, 2), "utf8");
const text = await ctx.storage.readFile("records/item.json", "utf8");
const record = text === null ? null : JSON.parse(text);

const committed = await ctx.storage.commit([
  { type: "write", path: "city.json", data: JSON.stringify(city), encoding: "utf8" },
  { type: "write", path: "project.json", data: JSON.stringify(project), encoding: "utf8" },
  { type: "remove", path: "obsolete.json" },
]);
const snapshot = await ctx.storage.readSnapshot(["city.json", "project.json"], "utf8");
// snapshot.revision === committed.revision；两个文件来自同一个已提交 revision
const keys = await ctx.storage.list("records");

const blob = await ctx.storage.putBlob({
  data: base64Bytes,
  mimeType: "image/png",
});
// blob: { id, mimeType, url }；url 可直接给宿主媒体组件使用
const bytes = await ctx.storage.readBlob(blob.id);
const ref = await ctx.storage.getBlobRef(blob.id);
```

- `storage.read` 门控 `list`、`readFile`、`readSnapshot`、`readBlob`、`getBlobRef`、`onDidChange`。
- `onDidChange` 在本次插件写入、提交或其他窗口改动时触发，可用于刷新界面；回调参数只有变化范围，不要依赖具体顺序。
- `storage.write` 门控 `writeFile`、`commit`、`putBlob`、`putBlobFromFile`。
- `readFile/writeFile/readSnapshot` 必须显式传 `"utf8"` 或 `"base64"`；空文件是合法数据，缺失文件才返回 `null`。
- `commit` 支持 write/remove，并可传 `{ expectedRevision }` 做乐观并发控制；revision 不匹配时抛
  `CAPABILITY_CONFLICT`。一次提交最多 128 个变化且同一路径不能重复。
- 多文件提交先写不可变对象与 manifest，最后原子切换 `.storage/HEAD`；切换前中断不会发布半成品。
- `readSnapshot` 先固定 HEAD，再读取该 revision 的所有文件，因此不会混读新旧批次。
- blob 按声明的 MIME 类型通过宿主媒体 URL 提供，不限定为图片。

图片生成、供应商协议、编辑谱系等属于插件业务，应由插件基于 `ctx.network`、`ctx.storage` 与 `ctx.agent.registerTool` 组合实现。宿主只保留两类通用 UI 能力：

- `ctx.ui.setPromptAttachment(attachment | null)`：绑定下一轮的一次性插件上下文。`attachment` 包含 `id`、`label`、可选 `icon`、`instructions[]` 和 `metadata`；宿主展示胶囊、发送时合并内容并清除。
- `usePromptAttachment()`：响应式读取当前插件 prompt attachment，可用于插件卡片的选中态。
- `ctx.ui.previewImage(ref, group?)`：打开宿主全屏图片预览器。
- `ctx.ui.previewFile(file, group?)`：打开宿主全屏文件预览器，`previewImage` 的通用形态。`file` 为 `{ path? | url?, name?, mimeType?, size? }`，`path` 与 `url` 二选一；`path` 是本地绝对路径（与文件树同形态，预览器会给出「在 Finder 中显示」）。
  - 预览器**按 `name` 的扩展名**分发渲染器（不看 `mimeType`）：某扩展名若被插件用 `registerFilePreview` 注册过，就落进那个渲染器。`name` 省略时从 `path` 的 basename 取。
  - 权限随形态而定：任一条目带 `path` 需要 `fs.read`（等于把本地文件交给宿主去读）；纯 `url` 形态与 `previewImage` 同门，需要 `ui.slot.message`。
  - 传 `group` 可按组打开（图片组带缩略图条与左右翻页），起始定位到 `file`。

`readBinaryFile` 用于需要原始字节的本地文件流程：宿主做路径校验、32 MiB 限额和内容签名 MIME 嗅探，不复用文本预览的编码判断。

## 密钥 API

`ctx.secrets` 读写**本插件自己的**密钥，值存宿主加密凭据库（不落明文文件）。归属由 capability
session 决定，拿不到别的插件的密钥。需要 `secrets.read` / `secrets.write` 权限。

```ts
interface PluginSecretsApi {
  get(key: string): Promise<string | undefined>;
  has(key: string): Promise<boolean>;
  keys(): Promise<string[]>;          // 只返回键名，不返回值
  set(key: string, value: string): Promise<void>;  // 写空串等价于删除
  delete(key: string): Promise<void>;
  onChange(listener: (keys: readonly string[]) => void): Disposable;
}
```

```ts
await ctx.secrets.set("openaiApiKey", input);
const apiKey = await ctx.secrets.get("openaiApiKey");
```

密钥之外的普通配置用 `ctx.storage.readFile("settings.json", "utf8")` /
`writeFile("settings.json", JSON.stringify(value), "utf8")`。宿主不会自动添加扩展名；配置界面由插件
自己渲染——推荐 `ctx.ui.registerWorkspaceView` 的工作区配置页，见
[manifest.md](./manifest.md#插件配置放哪里)。

配置页里**不要回显已保存的密钥**：用「已保存 / 未配置」状态加一个只写输入框即可。

## 插件 i18n

与宿主语言同步（ADR-0033）。catalog 来自包内 `locales/<lang>.json`，**不需要权限**。

```ts
interface PluginI18nApi {
  readonly locale: string;  // 宿主当前语言
  t(key: string, params?: Record<string, string | number>): string; // 裸 key，支持 {{name}} 插值
  onChange(listener: (locale: string) => void): Disposable;
}
```

```tsx
import { useTranslation } from "@astravia-org/plugin-sdk";

function Panel() {
  const { t, locale } = useTranslation(); // 切语言自动 rerender
  return <button type="button">{t("panel.refresh")}</button>;
}
```

- 宿主渲染的插件串用 **`%key%`**；组件内用 **裸 key** 调 `t()`。
- fallback：当前 locale → `defaultLocale` → 裸 key。详见 [manifest i18n](./manifest.md#i18n)。

## 工作模式（agent_mode）

工作模式（ADR-0046 / ADR-0071）是**任务解释的先验**：它只改变 agent 的系统提示词引导，不影响任何能力的可用性与顺序。用户在**新会话页**选择；选定的模式在会话创建时固化，**会话内不可变**，之后改设置只影响新建的会话。合法模式由宿主的模式注册表定义（当前 `work` / `coding`，未来可扩展），插件不应硬编码枚举。

```ts
type AgentMode = string; // 模式 id，合法值来自宿主注册表
ctx.getAgentMode(): AgentMode;                                   // 同步读当前的模式设置（= 新会话默认值）
ctx.onAgentModeChanged(listener: (mode: AgentMode) => void): Disposable; // 订阅设置变更
```

> 注意：这两个 API 读到的是**当前设置值**，不是某个已存在会话被固化的模式。用它做 UI 呈现没问题；
> 不要用它去推断一个正在进行的会话当时选了什么。

```tsx
function Panel() {
  const [mode, setMode] = useState(ctx.getAgentMode());
  useEffect(() => ctx.onAgentModeChanged(setMode).dispose, []);
  return <div>{mode === "coding" ? "编程模式" : "工作模式"}</div>;
}
```

- 开发者可据当前模式做**展示层**定制（不同文案、不同默认视图）。未知模式 id 一律按通用处理。
- 声明式的 `agent_mode` 字段（插件级 / tool / MCP server / skill frontmatter）**已整体废弃**（ADR-0071）：容忍存在但无任何运行时语义。要引导模型少用某个工具，写进该工具 description 的反向触发段（何时**不该**用它及替代做法）。
  - 缺省/空 = 通用（在所有模式下都主推）；各级之间相互独立，不再取交集。
