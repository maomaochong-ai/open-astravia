# 会话加载与状态持久化卡顿优化（2026-12-30）

> 本文基于本机真实运行日志、真实会话文件与当前工作区源码基准定位卡顿根因，只记录已经实现并通过自动化验证的优化，以及尚未闭合的风险。
> 与历史基线的对比结论见第 5 节。

## 1. 症状与证据

用户反馈的卡顿集中在会话生命周期，而不是单纯的渲染样式：

- 首次进入应用后点击项目加载会话列表很慢；
- 切换侧栏会话、加载会话、滚动会话区时卡顿；
- 加载会话期间在对话框打字卡顿，连续点击会导致应用无响应或崩溃；
- 长会话与蜂巢模式卡顿，2 个工蜂同时活动时 CPU 约 6%、内存约 2500 MB；
- 开发桌面壳构建慢，生产应用同样卡顿。

### 1.1 主进程阻塞日志

生产版本（0.6.74）的主进程日志中持续出现主循环阻塞探针记录：

- `main loop blocked` 的 `maxMs` 常见 20,000–77,477 ms，最高一次 `maxMs: 106647`（`totalMs: 108868`），约每分钟多次；
- `phases` 大多归在 `unlabeled`，已归因项包括 `ipc:list-sessions`（例：`count: 2, maxMs: 40903, totalMs: 66545`）与 `viewer-open-tail-read`（通常 1–3 秒，曾出现 60,066 ms）；
- CPU profile 热点包括文档替换与团队归属回填路径（`replaceDocument`、`team-ownership-backfill`）、压缩资格读取（`readCompactionEligibility`），以及 `child_process.spawnSync`；
- 插件连接/数据读取存在服务未就绪与钩子超时（3,000–10,000 ms）的日志。

这与「加载会话时输入卡顿」一致：长会话解析、文档投影与列表/归属查询占用主进程或 worker，阻塞了输入事件与 IPC 响应；连续点击会叠加更多 IPC 请求，放大阻塞。

### 1.2 真实会话文件规模

本机默认数据目录下实际存在的 `.conversation.jsonl` 共 70 个，总计约 659.9 MB：

| 文件大小 | 行数构成 | 主要记录 |
|---|---|---|
| 202.2 MB（最大） | 29,887 行：16,143 事件 + 13,732 文档操作 | `message.appended` 15,512、`custom.append` 13,713；其中 `subagent_state_v1` 12,571 条、`agent-swarm.session-state.v1` 1,008 条 |
| 120.2 MB | 9,656 行：6,291 事件 + 3,364 文档操作 | `message.appended` 6,008，`subagent_state_v1` 为主 |
| 116.9 MB | 13,836 行：12,424 事件 + 1,411 文档操作 | `message.appended` 12,048 |
| 其余 | 60.8 MB、52.2 MB、33.0 MB、14.8 MB 等 | — |

最大文件单行最大 658.5 KB，说明不能简单按行数估算开销。

## 2. 根因与已实施优化

### 2.1 会话文档折叠从超线性降为线性

修复前，当前工作区源码读取 202.2 MB 会话文件时：

- `parseConversationFile`：约 3,915 ms；
- `documentFromFile`（`applyConversationRecords`）：**144,358 ms**；
- `projectConversationDocumentHistory`：约 320 ms；
- `selectConversationDocumentModelMessages`：约 245 ms。

`applyConversationRecords` 每应用一条文档操作都重建一次 `knownEntryIds = new Set(projected.entries.map((e) => e.id))`，13.7k 次全量重建；单条命令/事件路径还对 `entries` 做 `some`/`find` 与整数组复制。实测耗时随前缀长度超线性增长（1k 条约 17 ms，12k 条 3.7 秒，18k 条 17 秒，24k 条 52 秒，结束 108 秒）。

已实现：

- 新增 `packages/runtime-core/src/conversation/document-state.ts`：`ConversationDocumentBuilder` 使用可变 entries、`entryById` Map 与标量状态完成一次线性折叠；
- `document.ts`、`commands.ts` 的公开函数委托 builder，保持原有校验、类型与导出；
- `conversation-file-codec.ts` 用单一 builder 批量折叠整个文件，不再逐条复制；
- 追加谱系（`ConversationEntriesAppendLineage`）记录新 entries 数组由哪个旧数组追加而来，供投影与缓存判断「只追加」；
- 新增 `conversationDocumentAppendedBranchEntries`，只回溯新增分支并校验是否仍落回旧活动 leaf，无法证明只追加时一律回退全量重建。

修复后同一 202.2 MB 文件的基准：

```json
{
  "readMs": 421.9,
  "parseMs": 3283.5,
  "foldMs": 461.5,
  "historyMs": 255.4,
  "records": 29916,
  "entries": 29394,
  "historyEntries": 15476
}
```

文档折叠由 **144,358 ms 降至 461.5 ms（约 312 倍）**。冷解析（`parseMs` 约 3.28 秒）仍是单次打开大文件的主要成本，它已在 worker 中执行并隔离主线程；本轮没有用高风险方式改写 JSONL 解析器。

### 2.2 投影、历史、上下文与功能参与者的增量更新

只把整文件折叠线性化还不够：每条新事件仍会触发历史投影、运行时投影、Todo/Goal/Plan/配置读取以及上下文用量/压缩资格重算。已实现：

- **历史投影复用**：`packages/runtime-core/src/conversation/history-projection.ts` 的 `projectConversationHistory(document, previous?)` 支持传入上次投影，通过追加谱系只处理新增分支；同一文档引用重复 `readHistory()` 返回同一数组，避免无变化时重复创建数组。
- **运行时投影增量**：`packages/runtime-core/src/runtime-host/runtime-session-projection.ts` 仅在新增活动分支恰好接续旧活动 leaf 时追加模型消息，否则回退全量重建，保持分支切换、删除与重写语义。
- **通用活动分支追踪器**：新增 `document-branch-entry-tracker.ts`，按新增活动分支反向查找最新匹配条目；切分支、删除、重写或无谱系时回退全量扫描。已接入 Todo、Goal、Plan 与会话配置运行时，替换各自的全量反向扫描。
- **Todo 待持久化快照合并**：同一轮多次更新只保留最新待写快照，减少状态写入次数，同时保持原有持久化队列顺序。
- **上下文用量增量估算**：`context-runtime.ts` 识别「只追加模型可见消息」的文档变化，缓存模型消息与 token 估算结果；保留 provider usage anchor 语义。
- **压缩资格增量推导**：`readCompactionEligibility` 缓存可增量推导的投影字段，异常或缺少 id 时回退完整计算；`context-usage-tracker.ts` 仅从追加尾部倒扫最近 compaction，避免每轮全量扫描。
- **会话配置身份快路径**：`session-configuration.ts` 对同一文档引用跳过重复序列化比较，并保持旧版配置类型的错误语义。

### 2.3 子代理状态记录写入放大

最大会话中 `subagent_state_v1` 共 12,571 条、约 24.99 MB；其中 9,863 条为同一代理的 `completed:g4`，每个代理实际只有 12 个唯一快照。大量连续 upsert 内容完全相同。

根因：`packages/coding-agent/src/composition/subagent/state-persistence.ts` 的 `snapshotsEqual` 使用 `JSON.stringify(left) === JSON.stringify(right)`；已持久化快照经过 Zod schema 解析后键顺序与内存对象不同，导致对象相等却被判为不相等。每次文档变化都触发 `onDocumentChanged` 再写入一条相同快照，形成自写回环，造成文件膨胀、O(n²) 投影和持续 CPU 峰值。

已实现：`snapshotsEqual` 改为逐字段严格比较（覆盖快照全部字段、usage 五项与 todoProgress）；新增回归测试，验证「schema 重排键顺序后再次记录同一快照不产生新条目」。

### 2.4 文件会话仓库与历史缓存的外部追写安全增量

旧逻辑在文件 `mtime` 变化且新文件更大时，直接把新增字节当作尾部追加；若文件被外部进程整份重写并变得更大，会把旧前缀与错误尾部拼接，导致历史缓存损坏。已实现：

- `packages/runtime-node/src/conversation/file-conversation-repository.ts` 维护已读前缀的 SHA-256 摘要与字节数，追加判定先校验前缀摘要，再校验精确写入大小；
- `file-conversation-session-services.ts` 的历史缓存投影增加前缀摘要校验，只有旧前缀逐字节一致才复用上一次历史投影并增量扩展，否则全量重解析；
- 摘要未变化（`mtimeMs` 相同）走零校验快路径，避免每次读取都哈希大文件。

新增两条回归测试，分别覆盖「文件被覆盖改写且变得更大」与「连续外部追加后结果与冷解析一致」。

### 2.5 会话归属目录派生索引缓存

CPU profile 中 `team-ownership-backfill` 与 `replaceDocument` 相关，同时主进程列表/归属查询在每次读取时重复构建 `records` 查找结构。已实现：

- `apps/desktop/src/main/conversations/conversation-ownership-catalog.ts` 在缓存条目上增加派生索引：`byPath`、`ownedKeys`、`byTeam`；
- 文件身份 `(ino, size, mtimeMs)` 不变时复用索引；写操作后仍使缓存失效；
- 缺文件或读取失败时复用共享空视图，避免反复创建空文档与空索引。

## 3. 测试与验证结果

以下均为实际执行结果（命令走仓库既有脚本，不使用裸 `bun test`）：

| 范围 | 结果 |
|---|---|
| `packages/runtime-core` 相关测试 | 32 个文件 / 205 项通过；新增 `document-branch-entry-tracker.test.ts` 5 项 + 相关 54 个文件 / 394 项通过 |
| `packages/runtime-node` 相关测试 | 26 个文件 / 143 项通过、2 项跳过；新增缓存/追写回归后 `conversation-incremental-parse.test.ts` 9 项通过，`file-conversation-session-services.test.ts` 直接 16 项、相关 22 个文件 / 123 项通过、2 项跳过 |
| `packages/coding-agent` 子代理状态持久化 | 27 个文件 / 112 项通过、6 项跳过，包含新增键序重排回归测试 |
| 上下文运行时增量 | 新增 `context-runtime-incremental.test.ts` 2 项通过；`memory-context-runtime.test.ts` 3 项通过；`context-runtime.test.ts` 43 项通过 |
| 上下文运行时影响面 | 28 个文件通过、1 个文件因并行负载出现时序失败，合计 150 项通过、2 项失败、6 项跳过；该失败文件单独复跑 9/9 通过（见第 6 节） |
| 会话归属目录缓存 | 直接 4 项通过；相关 20 个文件 / 204 项通过 |
| 快速检查 | 本轮 26 个源码/测试文件 `bun run check:quick -- <files>` 通过（含 Biome、包边界、架构守卫等） |

说明：`context-runtime.ts` 影响面并行执行时，`packages/coding-agent/test/composition/self-started-turn-failure.test.ts` 在重负载下出现 2 项超时类失败（此前同一批次曾出现 5 项）；随后单独重跑该文件 9/9 通过，且 `memory-context-runtime.test.ts` 3/3 通过。这属于测试对并行负载的敏感性，不是本轮改动引入的断言回归，但仍是测试稳定性风险。

## 4. 验收目标与仍未闭合项

用户期望的资源目标：打开 2 个会话时 CPU 稳定在约 1%、内存稳定在约 800 MB。当前没有获得 UI 实机验证授权，不能宣称该目标已经实测达成。已确定的剩余方向：

1. **冷解析 3.28 秒**：大文件首次打开仍需要解析约 120–200 MB JSONL；解析在 worker 中，不直接阻塞主线程，但会拉长首次加载时间。后续可评估更快的 JSONL 解析器或索引文件，而不能牺牲损坏恢复与追加校验语义。
2. **`ipc:list-sessions` 历史 40 秒阻塞**：最可能是旧版超线性折叠在 worker 超时后回退主线程；线性化后应显著下降，但仍需在真实桌面上用日志探针复测，不能只凭源码推断。
3. **渲染进程 `ResizeObserver` 刷屏**：生产 0.6.74 日志中批量出现 `ResizeObserver loop completed with undelivered notifications.`；当前源码已有 line 0 过滤，需在重新构建后的版本中确认不再出现。
4. **未定位的 `spawnSync` 热点**：旧生产构建 profile 中占约 18%，但对应压缩产物已不存在，无法映射源码；后续需带 sourcemap 的新构建复测。
5. **蜂群状态仓库持久化**：`agent-swarm.session-state.v1` 实测 1,008 条全部唯一，属于真实状态变化，不是重复写入；其每次持久化的读取/深比较成本可在后续单独评估，但不应以牺牲跨进程持久性换取。
6. **桌面安装包与构建**：安装包体积优化已在同版本其他条目完成；本地未执行完整安装包构建（当前环境缺少 ISCC、Go 与网络），因此本轮只验证了单元/集成测试与静态检查。

## 5. 与历史基线的对比

历史基线已包含较完整的桌面渲染、蜂巢结构共享、闲时内存回收与窗口拖动降载优化（见既有性能清单 55 项）；这些实现当前仓库也已对齐或保留，本轮不重复移植。本轮实测定位到的会话持久化层问题——文档折叠超线性、子代理状态快照重复写入、外部追写前缀校验、归属目录派生索引——不在历史基线公开性能记录的覆盖范围内，因此以本机真实日志和真实会话文件为事实源实现，并补上历史基线没有的前缀摘要校验、追加谱系回退语义与回归测试。

## 6. 2026-12-31 更新：与基准版本 v0.6.77..v0.6.82 再核对

- 基准版本 `a35d8c48a perf(command-menu)`「首次打开启动器不再读完整个会话目录」与本文第 1 节「首次进入应用后点击项目/启动器很慢」直接相关。`session_history` 已按本仓库结构补齐：`session-search-sources.ts` 新增 `narrowSessionSearchSources` 按 watched 路径分配来源（worktree 归项目、batch 保留、删文件/坏头略过），`session-search-service.ts` 新增 `sessionPaths` 与 `describeSession` 旁路且不写目录缓存，worker 接通 `activePaths` 空查询路径；`runtime-core` / `runtime-desktop` / `coding-agent` / `runtime-node` 增加可选 `describeSession`。其报告 4 文件 41 项 + runtime-node 17 项 + coding-agent 5 项通过；基准版本在本机数据上的 CPU 1.4s→0.35s 为本仓库未复测数字，仍不能宣称已达成。
- 基准版本 `95e625544 perf(live-indicators)` 与「会话在跑时 CPU/GPU 持续占用」一致，已在本轮全部落地（theme-ui 与 `apps/desktop/src/renderer/shared/lib/live-animations.ts`；`activity_shell` 与 `session_history` 已补齐其余 6 处调用点）。未运行多会话出帧/占用基准，不能宣称已达到历史基线记录的 60→10 帧/秒或渲染/GPU 占用减半。
- 第 2 节会话持久化优化的证据路径已按当前源码补全包前缀（`runtime-host/runtime-session-projection.ts`、测试 `packages/coding-agent/test/composition/self-started-turn-failure.test.ts`）。
- 本工作区 `apps/desktop/src/main/conversations/**`、`apps/desktop/src/renderer/domains/conversation/hooks/useMessageListScrollModel.ts` 等文件在 2026-12-31 已带有其他 worker（`session_history` 任务 B）的未提交改动；本文第 1–5 节记录的是 2026-12-30 当时的事实源与实测结果。`session_history` 后续报告：修复大历史截断预览游标竞态（截断预览提前放行 + attach 跳过完整历史组合）、小会话有损尾片段、查看页增量丢工具结果、跨会话历史泄漏，分片映射改用 `setTimeout(0)` + 时间预算避免 rAF 后台节流，attach 后种子历史游标；其定向测试 8 文件 90 项 + runtime-node 26 项通过。该修复针对正确性与已定位慢路径，未在本机重新运行 202.2 MB 基准与真实日志复测，因此第 4 节的剩余风险（冷解析 3.28s、真实桌面 `ipc:list-sessions` 阻塞、ResizeObserver 刷屏、spawnSync 热点）状态不变，仍未实测闭合。
- 2026-12-31 另核实 review_ui 在本人拥有的 theme-ui/git 插件范围的缺陷并修复：`UpdateCheckerView` 透传下载进度与 `ready` 无 `onRestart` 回退按钮、`GitPanel.handleInit` 删除重复 `load`、Shiki 空闲回收定时器在新 `highlight` 入队时取消（避免使用中被 dispose）、ANSI SGR 冒号子参数解析；详见主清单第 10 节与定向测试记录（theme-ui 21 项、git 3 项通过）。
