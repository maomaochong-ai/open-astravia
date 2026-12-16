# ADR-0208：工具按需加载（把 MCP 的渐进披露推广到全部非核心工具）

## 状态

已接受（决策于 2026-12-07）。三段已全部实现，默认已翻为开启（与产品默认一致），可在设置 → Agent 关闭。

实现要点补充（2026-12-08）：

- **判定按来源，不按名字前缀**：RuntimeToolDefinition.disclosureOrigin（uiltin / session /
  extension / plugin / mcp）在注册时写入、在 catalog 冻结时保留。isCoreTool 的顺序是
  「显式常驻名单 → 会话级工具 → 未知/插件/扩展来源常驻 → 内置长尾与 MCP 延后」——宁可少省
  token，也不让团队、子代理或第三方工具从 tool 表里突然消失。
- **激活账本**：eatures/tool-disclosure/activation-ledger.ts 记录本会话已加载的名字（只增、
  首次定序），与 MCP 的 
eadActivatedToolNames() 合并成「已加载名单」。
- **未加载即调用**：未加载的工具在 unlistedTools 里是替身——记录激活、把完整说明与 schema
  交回模型并要求按真实契约重试一次，而不是拿一行索引猜出来的参数直接执行。
- **索引仍是提示词里的一段文字**，不占 provider 的 	ools 字段；标为 olatile，不与稳定前缀
  混算缓存断点。
- **索引文案不承诺 	ool_search 覆盖全部**：	ool_search 目前只检索 MCP 目录。内置长尾工具走
  「直接叫名 → 替身加载 → 按真实 schema 重试」。把检索源扩到统一延后面是后续项，不是本 ADR 的
  已交付部分。

## 背景

现状核查（`packages/coding-agent`、`packages/runtime-mcp`、`apps/desktop/src/main`）：

- **已有**：MCP 工具的渐进披露。`packages/runtime-mcp/src/tools/deferred-tool-search.ts` 提供
  `tool_search`；`system-prompt-policy.ts` 的 `mcpDeferred` 开关把 MCP 段落改成「索引 + 检索」；
  模型侧工具表只列核心工具与 `tool_search`。
- **没有**：这套机制只作用于 MCP。插件工具、内置扩展工具（todo / memory / subagent / skill…）
  仍然在每个请求里全量列出。一次 `dece` 之后的现状是：工具表随插件数量线性增长，而绝大多数
  请求只用到其中三五个；带子代理的会话还要把子代理工具再列一遍。
- **没有**：「不列出但可直接调用」这条能力。运行时模型调用帧目前只有「列出」与「不注册」两态，
  缺中间态（已在索引里、可被工具调用命中，但不占每次请求的 tool 定义）。
- **没有**：设置 → Agent 里的开关，也没有「已加载工具」跨会话留存。

上游同轮迭代把这三件事一起做了（核心工具 + 一行索引、用到再加载、重开对话不重来、可关闭、
子代理会话每次约省 2k token）。本仓库只做到 MCP 这一半。

## 决策

### 1. 模型调用帧支持 `unlistedTools`

在 `packages/runtime-core` 的模型调用帧上新增「不下发但可执行」的工具集合：

- 下发集合仍由既有的工具选择策略决定（核心工具 + 本会话显式启用的工具）；
- `unlistedTools` 里的工具**不进** provider 的 `tools` 字段，但进入执行前的名字解析表——
  模型若从历史里叫出这个名字，按正常路径执行，不报「未知工具」；
- 两者互斥：同一个工具不能同时出现在下发集合与未列出集合里（构造时断言）。

这条是纯合同变更，不改任何现有工具行为；没有配置时行为与今天完全一致。

### 2. 渐进披露的判定放在 coding-agent，而不是各个工具源

新增一层「工具披露策略」：给每个注册工具标 `core` / `deferrable` 两类。

- `core`：读、写、编辑、执行、追问、todo 这类「几乎每轮都会用到」的；
- `deferrable`：插件工具、MCP 工具、低频内置扩展（memory / subagent / workflow…）。

未被判定为 `core` 的工具进 `unlistedTools`，并压缩成索引里的一行（名字 + 一句话说明 + 首次
出现顺序）。索引的渲染与 `tool_search` 的检索范围共用同一份快照，避免「索引里有、检索找不到」。

### 3. 加载状态跟会话走，并可关闭

- 命中 `tool_search` 或被直接调用后，该工具从 `unlistedTools` 移到下发集合，**并在会话里记住**
  （随会话持久化，重开同一会话不再重新检索）；新会话从零开始。
- 设置 → Agent 新增开关（默认开）。关掉即回到「全量下发」，与今天等价——这是给
  「模型老是不查索引就直接猜」的场景留的退路，也让线上问题可以一键降级。

## 备选方案

- **继续只对 MCP 做**：收益最小的一半已经拿到，剩下的插件工具才是增长最快的部分。否。
- **让每个工具自己声明是否 core**：声明权在插件手里意味着第三方可以把自己标成 core 挤占上下文，
  且判定标准会随插件数量漂移。核心与否是宿主的判断，写在宿主一侧。
- **直接砍掉工具不注册**：模型在历史里见过这个名字，砍掉后调用会失败并诱发重试，比不列出更糟。
  必须是「可执行但不下发」。

## 后果

- 每次请求的 tool 定义从「全部工具」降到「核心 + 索引一行」，收益随插件数量增长；带子代理的
  会话省得更多（子代理工具同样进索引）。
- 代价：模型必须先检索再调用，多一次往返；索引那行本身也要占几十 token。判定标准若过窄
  （把常用工具扔进索引），往返成本会吃掉收益——所以 `core` 集合要按真实会话统计调，不靠直觉。
- 分段实现（每段独立验收）：
  1. **已完成**：`RuntimeToolDefinition` 增 `unlisted?: boolean`（`agent` 与 `runtime-core`
     各一份）；`ModelCallFrame` 增 `unlistedTools`，构造时按标记分到两边（全部列出时不带
     这个字段，Frame 形状与今天一致）；`toAgentTool` 把标记透传给 `agent`，执行分派含两边、
     请求只带列出的一边（过滤抽成 `toolsAdvertisedToModel`，可单测）。
     测试：`packages/agent/test/unlisted-tools.test.ts`（4 项：过滤、全列出原样、未列出可执行、
     名字不存在仍是找不到）、`packages/runtime-core/test/kernel/model-call-frame.test.ts`
     （+2 项：分到 `unlistedTools`、全列出时不带该字段）。
  2. **已完成（策略层）**：`packages/coding-agent/src/tool-policy/tool-disclosure.ts`
     ——`isCoreTool`（核心名单 + `mcp_`/`plugin_` 前缀一律可延后，未列名的新工具**保守按核心处理**）、
     `resolveToolDisclosure`（切开两半，已加载的回到下发集合）、`renderDeferredToolIndex`
     （`<deferred_tools>` 一行一个，说明只取第一句并截断）。
     `CodingAgentModelCallFrameComposer` 接 `deferNonCoreTools()` 与 `readLoadedToolNames()`：
     开启时把非核心工具移出 `tools`，并以 `coding-agent.tool-index`（`cacheability: volatile`）
     作为独立指令块追加；`reportActiveToolNames` 只报真正下发的那批，避免界面把没下发的算成激活。
     **当前默认关闭**（`deferNonCoreTools` 缺省 undefined），所以行为与今天逐字节一致。
     测试：`packages/coding-agent/test/tool-disclosure.test.ts`（9 项：核心判定、前缀判定、
     切开与回填、索引格式与截断、空集合不产出文本、指令 id 稳定）。
  3. **部分完成**：宿主裁决已接进装配层——`CodingAgentTurnCapabilityToolDisclosurePort`
     （`isEnabled` / `readLoadedToolNames`）落在 `capability-session-assembly` 的 options 上，
     再透传给 composer；`bindForTurn` 重造的那份 composer 也继承这两个回调（否则 turn 中途会
     把披露策略丢掉，这条是自查时抓出来的隐患）。`McpDeferredToolController` 新增
     `readActivatedToolNames()`：MCP 的`tool_search` 激活记录就是现成的「已加载」来源。
     端到端测试：`packages/coding-agent/test/runtime-core/tool-disclosure-compose.test.ts`（4 项：
     关闭时全量且无索引块、开启时只留核心 + 索引各一行、已加载的回到 tools 且不重复、索引标 volatile）。
     ③ **设置开关已接通（已完成）**：`experimental.deferredTools`（缺省开）→
     `resolveSessionConfig` → `RuntimeSessionOptions.deferredTools` → 会话初始化事务构造
     `toolDisclosure` 端口 → composer。设置 → Agent 页新增「按需加载工具」开关（中英 i18n）。
     测试：`useAgentSettingsModel.test.tsx` +2 项（缺省开、关掉后写 `experimental.deferredTools`、
     只认 false）。
      **仍待做**：① 已加载名单随会话持久化——现在只覆盖 MCP 的 `tool_search` 激活记录；
      插件工具与内置扩展工具还没有激活记录来源，因此它们暂时一律按核心处理（不会消失，也就不会
      出问题，只是没省到）。② 默认已翻为开启；后续可按真实会话统计再调 `core` 名单。
- 与 ADR-0204 的关系：输入栏按钮解决「插件往输入区放入口」，本条解决「插件工具不挤占上下文」。
  两者都在减少插件对每次请求的固定成本，但互不依赖。
