# 桌面端性能审计与优化（2027-01-02）

> 本文基于对 `docs/performance/` 既有记录（清单 55 项、会话加载、主循环卡顿、04 轮次等）的复核，
> 结合当前工作区源码继续排查高频路径，记录本轮已落地的优化、验证结果和仍可继续的方向。
> 本轮没有运行受控 ABBA 基准或真实桌面 profile，收益以「消除了哪些重复调用/重复监听/无谓滚动」描述，不宣称实测提速比例。

## 1. 既有记录复核

- `desktop-performance-optimization-checklist.md`：55 项已落地，覆盖窗口拖拽降载、live 指示器、长上下文记忆化、会话文件锁、主进程按需加载与闲时回收、Provider 懒加载、Shiki 缓存等；#56–#63 见第 11–12 节。
- `session-loading-lag-optimization-2026-12-30.md`：会话文档折叠线性化、投影/运行时增量、子代理快照去重、仓库前缀摘要校验；剩余风险集中在 120–200 MB 文件冷解析 3.28s 与主进程堆增长。
- `official-app-main-loop-lag-2027-01-01.md`：开放能力市场/系统插件/技能运行时/插件注册表缓存与蜂群单 IPC 分发。
- `desktop-runtime-performance-audit-2027-01-01.md`：遥测 SDK 与 Shiki 按需加载、开发壳插件延迟启动。
- `performance-optimization-round-2027-01-01.md`：`live` 代码块跳过预算扫描/哈希、视口与窗口活跃共享订阅。

复核结论：既有优化继续有效；本轮新发现集中在**独立模式/文件预览标签复用文件树后，渲染进程按标签线性增长的重复订阅与重复 IPC**，以及**文件树鼠标交互触发的无谓虚拟列表滚动**。

## 2. 本轮新发现的性能问题

### 2.1 目录变更事件按标签线性增长

`window.astravia.fs.onDirChanged` 每次调用都会在 preload 的 `ipcRenderer` 上注册独立监听（`apps/desktop/src/preload/apis/helper.ts` `onIpcEvent`）。
以下每一处都各自注册一份：

- 每个文件树实例（默认文件树标签 + 独立模式下每张文件预览标签各一份）；
- 每个文件预览主体 / 文本编辑器 / 插件文件预览；
- 每个插件的 `watchDirectory`；
- git status hook 的每个实例。

独立模式保留所有已打开标签挂载，打开 N 张文件预览标签就会叠加 N 份文件树、N 份预览与 N 份目录监听，主进程每次 `astravia:fs:dir-changed` 广播后渲染进程逐个回调，同时容易触发 Electron 监听器数量告警。

**已优化**：新增 `apps/desktop/src/renderer/shared/lib/dir-change-events.ts` 的 `subscribeDirChanged`，渲染进程全局只保留一个 `onDirChanged` IPC 监听，按订阅集合分发；单个监听器抛错不影响其他订阅者；最后一个订阅者释放时立即移除 IPC 监听。已替换文件树、git status、文本编辑器、预览主体、插件预览与 `plugin-host-apis.watchDirectory` 六处调用。

### 2.2 每个文件树实例各自执行 git status

`useGitStatus` 原来每个 hook 实例各自：

- 挂载时调用一次 `window.astravia.fs.gitStatus(rootDir)`（主进程 `execFile("git", ["status", "--porcelain=v1", "-z", "--untracked-files=all"])`）；
- 注册一个 dir-changed 监听并在 500ms 后刷新；
- 在对话条目数变化（`watchKey`）时再各刷新一次。

默认文件树标签与每张文件预览标签都属于同一工作区，却各自跑一份 git status；Agent 流式对话期间消息数变化会让所有树同时重复拉取，工作区文件一变动也会触发 N 次 500ms 定时刷新。

**已优化**：`apps/desktop/src/renderer/domains/file-explorer/hooks/useGitStatus.ts` 改为按 `rootDir` 的共享外部 store（`useSyncExternalStore`）：

- 同一工作区所有树共享一份状态，只有第一个订阅者建立时拉一次并挂目录监听；
- 目录变更事件按工作区合并 500ms 防抖；并发刷新合并为一次（in-flight 期间的请求标记为 pending，结束后补跑一次）；
- 返回内容与原 Map 逐项相等时保持旧引用，不触发所有树的无效重渲染；
- 任意挂载实例的 `watchKey` 变化只触发该工作区一次刷新；
- 最后一个订阅者离开时清理定时器、删除状态并释放共享监听。

### 2.3 点击文件夹展开时触发强制滚动（用户反馈的「总是跳到别处」）

`packages/theme-ui/src/file-explorer/FileTreeView.tsx` 在聚焦行索引变化时无条件调用 `virtuosoRef.current.scrollIntoView({ index })`。鼠标点击/展开目录会先选中该行，从而改变 `focusedIndex`，即使该行就在视口内也会被 Virtuoso 滚到视口顶部，表现就是点击展开后整棵树跳到别处，同时触发多余的虚拟列表滚动与行高测量。

**已优化**：

- 鼠标点击（`onSelectEntry`）与右键（`onContextMenu`）标记被点路径，对应这次聚焦变化不再强制滚动；
- 记录 Virtuoso `rangeChanged` 的可见范围：键盘移动焦点时，只有目标行落在当前渲染窗口之外才滚动；
- `revealNonce` 变化、宿主主动聚焦（`revealFocusedRow`）与数据晚到仍保持原有的滚动定位语义。

### 2.4 框选后的尾随点击拦截会跨交互残留

`packages/theme-ui/src/file-explorer/useFileTreeMarqueeSelection.ts` 在框选结束后注册一次性捕获阶段 `click` 监听来吞掉尾随 click；若拖动结束时没有产生尾随 click（例如鼠标在窗口外松开），该监听会保留并吞掉下一次无关点击。现在在任意新的 `mousedown` / `pointerdown` 到来以及吞掉一次尾随 click 后立即清理。

## 3. 已改动文件

| 文件 | 改动 |
|---|---|
| `apps/desktop/src/renderer/shared/lib/dir-change-events.ts`（新增） | 共享目录变更订阅，单 IPC 监听分发，引用计数释放 |
| `apps/desktop/src/renderer/domains/file-explorer/hooks/useGitStatus.ts` | 按 rootDir 共享 git 状态、防抖/合并刷新与结果去重 |
| `apps/desktop/src/renderer/domains/file-explorer/hooks/useFileTree.ts` | 改用共享目录变更订阅 |
| `apps/desktop/src/renderer/domains/file-preview/hooks/useTextFileEditor.ts` | 改用共享目录变更订阅 |
| `apps/desktop/src/renderer/domains/file-preview/hooks/usePreviewBodyModel.tsx` | 改用共享目录变更订阅 |
| `apps/desktop/src/renderer/domains/file-preview/hooks/usePluginFilePreviewModel.ts` | 改用共享目录变更订阅 |
| `apps/desktop/src/renderer/domains/plugins/runtime/plugin-host-apis.ts` | `watchDirectory` 改用共享目录变更订阅 |
| `packages/theme-ui/src/file-explorer/FileTreeView.tsx` | 指针选择不再触发强制滚动；按可见范围决定键盘滚动 |
| `packages/theme-ui/src/file-explorer/useFileTreeMarqueeSelection.ts` | 尾随点击拦截在下次按压/消费后清理 |

## 4. 测试与验证

- 新增 `apps/desktop/src/renderer/shared/lib/dir-change-events.test.ts`（3 项）：多订阅者共享 1 个 IPC 监听、全部释放后移除、重新订阅建立新监听、单个监听器抛错不影响其他订阅者。
- 扩展 `apps/desktop/src/renderer/domains/file-explorer/hooks/useGitStatus.test.tsx`（4 项）：保留原有 watchKey/dir-changed 行为；新增同工作区两棵树共享 1 次 `gitStatus` 与 1 个监听、watchKey 变化只刷新一次、逐树卸载到最后才释放。
- 扩展 `apps/desktop/src/renderer/domains/file-explorer/FileTreeView.test.tsx`（18 项）：新增点击可见目录展开时不调用 `scrollIntoView` 的回归用例（`userEvent.click` 真实按压序列）；全部 18 项通过。
- 定向回归：`useFilesPanelModel.preview.test.tsx`（13）、`useFilesPanelModel.reveal.test.tsx`（6）、`file-explorer-standalone-preview.flow.test.tsx`（3）、`rename-flow.test.tsx`（4）、`FilesPanel.test.tsx`（3）共 29 项通过。
- 插件侧：`plugin-host-apis-logging.test.ts`（3）、`plugin-preview-file.test.ts`（6）共 9 项通过。
- 说明：运行期间开发机同时存在多个 Node 构建/测试进程，`FileTreeView.test.tsx` 默认 5s 单测超时曾出现环境性超时，使用 `--testTimeout=30000` 后 18 项全部通过，未改动仓库测试超时配置。

## 5. 未验证项与继续优化方向

1. **未做真实桌面实测**：本轮没有 `verify:ui:*` / Electron 实机或性能 profile 采集；共享订阅与共享 git status 的收益需在真实多标签文件树场景复测（主进程 `git status` 调用次数、渲染进程监听器数量、目录变更后的刷新延迟）。
2. **文件树可见性过滤仍按实例计算**：每棵树各自维护 `createFileTreeVisibleCache`，同一工作区多张预览标签会对相同目录缓存重复过滤；后续可按 `rootDir + preferences` 共享过滤结果（需处理各面板卸载与偏好切换的引用计数）。
3. **隐藏的独立模式标签仍保持挂载**：无可见性的文件预览标签仍保有文件树、缩略图请求与 watcher 引用；共享 IPC 监听已消除监听器线性增长，后续可评估对不可见标签暂停缩略图/预览刷新。
4. **主进程 git status 无缓存/合并**：渲染进程已按工作区合并为单次调用，但多窗口或多工作区同时刷新时主进程仍会执行多条 `git status --untracked-files=all`（未跟踪文件很多时较重），可在主进程按 `cwd + 时间窗口` 合并并缓存短时结果。
5. **既有遗留项**：120–200 MB 会话冷解析约 3.28s、main 进程长期运行内存增长（需 heap snapshot）、`spawnSync` 热点归因，沿用既有文档的未闭合记录。

## 6. 上下文压缩：重复项与性能（同日追加）

用户反馈对话区出现两条「上下文已压缩 压缩前 1.0M tokens」。根因与优化如下：

### 6.1 重复压缩结束事件

- `packages/runtime-core/src/kernel/turn-pipeline.ts` 的 `commitCompaction` 在自动压缩提交成功后额外 `publishObservation({ type: "compaction.end", success: true })`；同一时刻 `ContextCompactionCommitter` 落盘的 `context.compacted` 事件也会被 `mapKernelEventToSessionEvents` 映射成一条 `compaction.end`（见 `packages/runtime-core/src/runtime-host/kernel-session-events.ts`），两者 eventId 不同、内容相同，UI 于是追加两行已完成压缩步骤。
- 已删除提交成功路径的重复 observation，仅保留失败 observation（失败时没有持久事件可映射）。
- 渲染端 `apps/desktop/src/renderer/domains/conversation/services/conversation-feed.ts` 增加防御去重：`compaction.end` 找不到运行中步骤时，若已有同 eventId 的压缩块，或已有同 `tokensBefore` 的成功压缩块，则不再追加新行；同轮两次不同规模的压缩仍各自保留。

### 6.2 压缩耗时与 CPU

- **摘要生成后整份输入 JSON 序列化**：`generateCompactionSummaryWithRecovery` 每次拿到摘要后都执行 `JSON.stringify(candidate.messages).length`，仅用于「短摘要是否因源输入很大而算降级」这一判定（`summary.length < 80` 时才需要）。现改为惰性函数，只有摘要确实短于 80 字符时才序列化源消息；正常摘要不再为几十 MB 的上下文分配一份 JSON 字符串。
- **每次模型调用都全量估算消息 token**：`CodingAgentAutomaticCompactionStrategy.prepare` 原来在未触发压缩的普通调用里也会对所有消息做一次 `estimateTokens` 求和（为保留预算服务），而长会话每次模型调用都会重复这笔开销。现改为按需计算：只有越过阈值真正压缩、或达到预热条件时才计算保留预算；保留预算反馈与原逻辑一致。
- **流式摘要清洗每段增量全量分配**：`toCompactionDisplaySummary` 原先每次增量都无条件执行 `\n{3,}` 正则替换与 `trim()`（长摘要每 100ms 一次整串复制）；`localizeCompactionHeadings` 在不含标题时也启动全文标题正则。现增加廉价探子短路：无连续空行不 replace、首尾无空白不 trim、不含 `##` 不扫标题正则，结果与原清洗一致。
- 说明：压缩总耗时仍主要由摘要模型请求本身（长上下文输入 + 模型输出）决定；预检降级链（`prefilterSummaryCandidates`）已提前跳过必然超限的候选，本轮未改变模型选择与摘要预算（`maxTokens` 8k / 前半仓的推理强度 low 保持原样）。

### 6.3 验证

- `apps/desktop`：`conversation-feed.compaction-idempotency.test.ts`（5 项，新增同事件重放、双生产者同 tokensBefore 去重、同轮两次不同规模压缩保留）、`conversation-feed.test.ts` 55 项、`compaction-display-summary.test.ts` 13 项、`CompactionBlock.test.tsx` 4 项、`CompactionBlock.heading.test.tsx` 2 项、`SessionConversation.compaction-stream.test.tsx` 2 项全部通过。
- `packages/runtime-core`：`turn-pipeline.test.ts` 26 项（新增成功压缩不重复发 observation 断言）、`kernel-session-events.test.ts` 11 项、`kernel-runtime-session-backend.test.ts` 26 项通过。
- `packages/coding-agent`：`summary-generation-recovery.test.ts` 5 项（新增正常摘要不序列化源消息用例）、`compaction-prefilter.test.ts` 6 项、`compaction.test.ts` 34 项、`compaction-keep-budget.test.ts` 7 项、`compaction-speed-params.test.ts` 2 项、`compaction-summary-tag-hygiene.test.ts` 6 项、`automatic-compaction-turn-start.test.ts` 4 项、`compaction-prefire.test.ts` 15 项、`context-runtime.test.ts` 43 项通过。
- `bun run check:quick` 本轮 9 个修改文件通过。
- 未做真实桌面复测与受控耗时基准；压缩摘要模型请求的真实延迟仍依赖 provider，未宣称具体提速比。
