# 桌面端性能优化清单（v0.6.77 基线 vs 当前实现）

> 数据时间：2026-12-31（初版 2026-12-29）。基准版本 v0.6.77，当前分支 0.6.77 + 本轮性能优化改动。
> 本文档为静态源码对照与仓库内已有实测数字汇总；除特别注明外，百分比是**静态覆盖度**而非实测提速比。
> 2026-12-31 新增第 9 节，对照基准版本 v0.6.77..v0.6.82 的 122 个提交逐项核对实现状态。
> 2027-01-01 复核：清理外部产品名与对比口径，统一改为「基准版本」「历史基线」「现有实现」；补充第 11 节本轮核对与优化记录。

## 1. 结论与覆盖度

- 可识别的桌面性能优化项共 **55 项**：当前实现已全部落地 **55** 项（其中 #15、#23 以当前项目等价方案实现）。
- 静态落地覆盖率：`55 / 55 = 100%`。
- 缺口最大的高影响簇已全部闭环：
  1. 窗口/面板拖动渲染降载（resize-pin、window-resize、拖动实心顶栏）；
  2. 闲时内存/隐藏窗口回收/空闲会话回收与最小化 10 分钟后释放内存；
  3. 蜂群留言板只重渲变化部分（结构共享）；
  4. 长上下文按消息对象记忆化（token/字节/哈希，只处理新消息）；
  5. 工具参数校验编译缓存；
  6. Provider SDK 首次请求动态导入；
  7. 非焦点窗口冻结动画、SegmentedControl/TabBar 移除 motion；
  8. 延迟加载工具不改动请求前缀（tools 与索引保持稳定）。

## 2. 性能优化清单

状态：✅ 已落地（含等价实现）

### A. 聊天 / 渲染进程 / 动画

| # | 优化点 | 状态 | 当前实现证据 |
|---|---|---|---|
| 1 | 流式写完的 Markdown 段落不再反复解析（stable-blocks） | ✅ | `packages/theme-ui/src/markdown/stable-blocks.ts` |
| 2 | 进行中指示器改 WAAPI 步进动画（统一 100ms 一步），不再为一行文字满帧重绘 | ✅ | `apps/desktop/src/renderer/shared/lib/live-animations.ts`（`astravia-live-dot/pulse/ping/spin/orbit`）、`packages/theme-ui/src/styles.css`（`.astravia-live-spin` 八辐图形） |
| 3 | 长上下文按消息对象缓存，只处理新消息（streaming/长上下文重渲染优化） | ✅ | `packages/ai/src/protocol/message-memo.ts`、`packages/ai/src/protocol/prompt-cache-diagnostics.ts`、`packages/coding-agent/src/model-context/message-measure.ts`、`packages/coding-agent/src/compaction/token-policy.ts`、`packages/coding-agent/src/model-context/image-budget.ts`、`packages/runtime-core/src/context-composition/code-points.ts` |
| 4 | 活动面板标签 meta 不变时不重渲整面板 | ✅ | `apps/desktop/src/renderer/domains/activity-panel/registry/ActivityTabMetaHost.tsx`（`shallowEqualMeta`） |
| 5 | 子代理状态按会话订阅并按帧合并写入 | ✅ | `apps/desktop/src/renderer/shared/store/subagents-atoms.ts`（`useSessionSubagents`）、`apps/desktop/src/renderer/domains/conversation/components/message-list/SubagentReplyCards.tsx`，测试 `subagents-atoms.test.tsx` |
| 6 | 只读查看器只推变化历史，渲染端只转换新增 | ✅ | `apps/desktop/src/renderer/domains/conversation/services/viewer-history-delta.ts`、`historyDelta`、`coalescer`、`VIEWER_PREFETCH` |
| 7 | 窗口拖拽缩放期间渲染降载（window-resize/scroll/terminal） | ✅ | `apps/desktop/src/renderer/shared/lib/window-resize.ts`；`TerminalSurface.tsx`、`useMessageFeedScrollModel.ts`、`ChatDoodleBackdrop.tsx` 接入 |
| 8 | 拖动期间消息流渐隐换实心顶栏 | ✅ | `apps/desktop/src/renderer/styles.css`（`data-window-resizing` / `data-resizing` 停用 transition、mask-image 与 backdrop-filter） |
| 9 | 拖拽窗口边角时侧栏底部按钮文字不突然变亮/滑动 | ✅ | `window-resize.ts` 挂 `data-window-resizing` + `styles.css` 过渡禁止规则 |
| 10 | 拖侧边栏/活动面板时锁住内容宽度（resize-pin） | ✅ | `packages/theme-ui/src/layout/resize-pin.ts`（+ `resize-pin.test.tsx`），`ActivityPanelView.tsx` 接入 |
| 11 | 标签栏选中轮廓改 CSS 淡入，不再 motion 滑动 | ✅ | `packages/theme-ui/src/shared/TabBar.tsx`（+ `TabBar.outline.test.tsx`） |
| 12 | 分段控件选中块改 CSS 过渡 | ✅ | `packages/theme-ui/src/shared/SegmentedControl.tsx`（单次测量 + CSS transition，+ `SegmentedControl.test.tsx`） |
| 13 | 像素蜂每个图层画成一条路径 | ✅ | `packages/theme-ui/src/swarm/PixelBee.tsx` |
| 14 | 蜂群动画对齐节拍每帧合并一次 | ✅ | `packages/theme-ui/src/swarm/swarm-motion.tsx` |
| 15 | 侧栏运行中图标不再按屏幕刷新率整窗重绘 | ✅ | `packages/theme-ui/src/sidebar/SessionStatusIcon.tsx`、`packages/theme-ui/src/project/DefaultSessionRowView.tsx`、`packages/theme-ui/src/project/ProjectDetailPageView.tsx`、`ScheduleStatusView.tsx`、`RunningPulseDot.tsx`、`WaitingPulseBadge.tsx` 改用 `astravia-live-spin/ping/pulse/dot` 步进动画（`styles.css` 八辐图形）；非焦点窗口由 `apps/desktop/src/renderer/shared/lib/inactive-window-animations.ts` 统一冻结 |
| 16 | 下调 read 图片压缩阈值并跳过冗余 resize | ✅ | `packages/runtime-node/src/coding/tools/read/image-resize.ts` |
| 17 | 启动加载期间关闭窗口不再继续初始化 | ✅ | `apps/desktop/src/main/main.ts`（异步加载后检查 `isDestroyed`）、`apps/desktop/src/main/window-manager.ts` |
| 18 | Electron 37 macOS `SkiaGraphite` 回退 + ResizeObserver 诊断过滤 | ✅ | `apps/desktop/src/main/main.ts`（禁用 `SkiaGraphite`）、`apps/desktop/src/main/window-manager.ts`（`isChromiumResizeObserverDiagnostic`） |

### B. 会话 / 历史 / 主进程内存与闲时回收

| # | 优化点 | 状态 | 当前实现证据 |
|---|---|---|---|
| 19 | runtime-core 会话历史增量投影 + 差异 | ✅ | `packages/runtime-core/src/conversation/history-patch.ts`（+ 增量投影测试） |
| 20 | 历史读取异步化并复用未变条目 | ✅ | `readSessionHistoryFromFileAsync`、增量解析缓存（`file-conversation-session-services.ts`） |
| 21 | 会话解析缓存字节预算 + 仓储关闭清空 | ✅ | `file-conversation-repository.ts`（`close()` 清空 `parsedFiles` 与 `cachedBytes`）、`clearSessionHistoryCache` |
| 22 | 下调解析缓存与本地 trace 上限 | ✅ | `HISTORY_CACHE_BYTE_BUDGET = 16MB`；`local-observation-repository.ts` 默认 1000 条 / 4MB 上限 |
| 23 | 非 git 目录开蜂群工作副本提速 | ✅ | `apps/desktop/src/main/agent-swarm/swarm-workspace.ts`：非 git 目录走快照树差异，`snapshotTree` 跳过 `.git`/`node_modules`，不再每次重克隆整目录比较 |
| 24 | 新会话 worktree 创建/初始化体验 | ✅ | `apps/desktop/src/main/worktrees/worktree-model.ts`（`withLineEndingOf`）、`worktree-service.ts`（`projectContentId`，CRLF/LF 感知） |
| 25 | 通知标题只读会话文件头部 | ✅ | `SESSION_TITLE_HEAD_BYTES = 64KB` |
| 26 | 后台任务结束后回收常驻会话 | ✅ | `apps/desktop/src/main/conversations/background-session-release.ts`（`apps/desktop/src/main/batch-tasks/batch-task-executor.ts`、`apps/desktop/src/main/scheduler/task-executor.ts` 接入） |
| 27 | 回收空闲会话时不中断后台命令/子代理 | ✅ | `apps/desktop/src/main/conversations/idle-session-residency.ts` 后台工作判定（+ 测试） |
| 28 | 最小化/隐藏 10 分钟后回收闲置隐藏窗口渲染进程释放内存 | ✅ | `apps/desktop/src/main/renderer-suspension.ts`、`renderer-ready-gate.ts`、`window-manager.ts` 联动（+ 测试） |
| 29 | 唤起窗口不再无故重载/空白玻璃 | ✅ | `renderer-ready-gate.ts` 与 `wakeSuspendedMainWindowRenderer`（`window-manager.ts`、`main.ts`） |
| 30 | 空闲会话回收后手机端仍可继续 | ✅ | `background-session-release.ts` + 会话重建路径（+ 测试） |
| 31 | 收敛闲时内存 + 主进程按需拆分加载 | ✅ | `apps/desktop/src/main/app-monitor/bounded-lru.ts`、`apps/desktop/src/main/cli/detect-cli-mode.ts`、`apps/desktop/src/main/protocol-privileges.ts`、`apps/desktop/src/main/main.ts` 动态导入 CLI/协议/cloud/闲时回收；`apps/desktop/src/main/markdown/mermaid-service.ts` 缓存清理、`apps/desktop/src/main/speech-input/speech-input-service.ts` 空闲回收、`apps/desktop/src/main/ipc/index.ts` `reclaimIdleSessions`/`reclaimIdleSpeechInput`；终端后台释放 WebGL（`TerminalSurface.tsx`） |
| 32 | 限制本地 Vitest 默认并发 | ✅ | `scripts/quality/run-vitest.mjs` |
| 33 | 子代理并发压测入口 | ✅ | `packages/coding-agent/test/perf/subagent-concurrency.perf.test.ts`（`ASTRAVIA_PERF` 开关，默认跳过）、`packages/ai/src/testing/paced-assistant-stream.ts` |
| 34 | 蜂巢渲染压测脚本 | ✅ | `apps/desktop/scripts/swarm-render.bench.mjs` + `.tsx` |
| 35 | 面板拖动压测脚本 | ✅ | `apps/desktop/scripts/panel-resize.bench.mjs` + `.tsx` |
| 36 | 渲染压测构建/计量公用模块 | ✅ | `apps/desktop/scripts/render-bench-harness.mjs` |

### C. AI / 工具 / 上下文

| # | 优化点 | 状态 | 当前实现证据 |
|---|---|---|---|
| 37 | Provider SDK 首次请求动态导入（冷启动/内存） | ✅ | `packages/ai/src/providers/sdk-loaders.ts`；Anthropic/OpenAI/Google/Vertex/Bedrock 客户端工厂均改懒加载（+ `provider-sdk-lazy-loading.test.ts`） |
| 38 | 工具参数校验器按 schema 内容缓存编译结果 | ✅ | `packages/ai/src/utils/validation.ts`（身份 WeakMap + 内容 LRU(256) + `createToolArgumentValidator`，+ `tool-argument-validation-cache.test.ts`） |
| 39 | `subagent_state_v1` 按追加边界增量折叠 | ✅ | `packages/coding-agent/src/composition/subagent/state-persistence.ts` |
| 40 | 不再每次模型调用前清空较早回复的思考 | ✅ | `packages/coding-agent/src/compaction/microcompact.ts` 保留思考内容（+ `microcompact-prefix-stability.test.ts`） |
| 41 | 不再按上下文占比裁剪旧工具结果 | ✅ | `packages/coding-agent/src/compaction/runtime/model-call-context-projection.ts` 移除按压力裁剪（保持前缀稳定） |
| 42 | 延迟加载工具不改动请求前缀（缓存稳定） | ✅ | `packages/coding-agent/src/tool-policy/tool-disclosure.ts`、`packages/coding-agent/src/model-context/model-call-frame-composer.ts`、`packages/coding-agent/src/features/tool-disclosure/activation-ledger.ts`：加载后工具仍留在 `unlistedTools`，`tools` 与索引不随加载变化，完整定义经替身结果回传，后续按真名直接执行（+ 3 项缓存契约测试、6 项组合测试） |
| 43 | openai-completions 按会话带 `prompt_cache_key` | ✅ | 已有实现 |
| 44 | 被动后台命令超时上限 + 拦截宽泛递归 grep | ✅ | `DEFAULT_AUTO_PROMOTED_TIMEOUT_SEC = 300`、`packages/runtime-node/src/coding/shared/command-search-guard.ts` |
| 45 | 降低 Agent bash 子进程调度优先级 | ✅ | `packages/runtime-node/src/coding/host/process-tree.ts` `PRIORITY_BELOW_NORMAL` |

### D. 内存 / 懒加载 / 插件 / 查看器资源

| # | 优化点 | 状态 | 当前实现证据 |
|---|---|---|---|
| 46 | 收敛代码高亮缓存 + 重型插件面板延迟加载 | ✅ | `packages/theme-ui/src/shared/shiki-highlighter.ts`；content-creation 与 git 插件入口改 `lazy`/`Suspense`（`packages/plugins/presets/content-creation/src/index.tsx`、`packages/plugins/presets/git/src/index.tsx`） |
| 47 | 限制 Shiki 语言缓存并在空闲时释放 | ✅ | `packages/theme-ui/src/shared/shiki-highlighter.ts`（最多 8 种语言、空闲 60s dispose，+ 测试） |
| 48 | 文件预览专用插件延迟到首次预览激活 | ✅ | `apps/desktop/src/renderer/domains/plugins/runtime/plugin-file-preview-activation.ts`（`usePreviewBodyModel.tsx`、`PluginGlobalSlotHost.tsx` 接入，+ 测试） |
| 49 | 首次打开纹理/聊天背景/装饰件舞台不卡顿（StageWarmup） | ✅ | `apps/desktop/src/renderer/domains/settings/components/StageWarmup.tsx`（`DecorPicker.tsx` 接入，+ 测试） |
| 50 | 空闲 stdio MCP 自动回收 + 限制历史读缓存 | ✅ | `packages/runtime-mcp/src/server/supervisor.ts`（`reclaimIdleStdioServers`）、`lazy-client.ts`、`apps/desktop/src/main/agent-runtime/composition.ts` `reclaimDesktopRuntimeIdleMemory`；历史读缓存上限 16MB |
| 51 | 真正调用过工具的 stdio MCP 不再因空闲被回收；仅列举过工具/资源的仍可回收 | ✅ | `packages/runtime-mcp/src/server/supervisor.ts`（`reclaimIdleStdioServers` 仍只回收从未被真正调用过的 stdio server，`wrapForIdle` / `unusedWaiters` 语义；`ensureStarted` 等待 `startPromise` 修复惰性/空闲回收后首次调用竞态）；`packages/runtime-mcp/src/server/lazy-client.ts` 仅 `callTool` 置 `called = true`，`listTools` / `listResources` / `readResource` / `listPrompts` 不再置真；测试 `packages/runtime-mcp/test/server-supervisor.test.ts`（列举后可回收为 1、`callTool` 后回收为 0；缓存 idle 与空闲回收后 lease 立即调用、并发 lease 均通过） |
| 52 | 蜂群推送只重渲变化部分，留言板更快 | ✅ | `apps/desktop/src/renderer/shared/lib/share-structure.ts`（`shareStructure`，+ 测试），`useLiveSwarmSessions.ts`、`swarm-hooks.ts` 接入；`SwarmBoardView.tsx` |
| 53 | IPC 前外置 toolResult 大图，走 asset 协议按需加载 | ✅ | `apps/desktop/src/main/conversations/externalize-images-for-ipc.ts` |
| 54 | Git 面板开着时不回收差异高亮器 | ✅ | `packages/plugins/presets/git/src/components/diffHighlighterLifecycle.ts`（`GitPanel.tsx` 引用计数，+ 测试） |
| 55 | 旧语音识别进程退出不再打断新录音 | ✅ | `apps/desktop/src/main/speech-input/speech-input-service.ts`（仅处理当前宿主子进程事件，+ 回归测试） |

## 3. 用户点名类别对照摘要

| 类别 | 主要优化 | 当前实现现状 |
|---|---|---|
| 内存优化 | 最小化/隐藏 10 分钟释放内存；#28/#29 渲染进程回收；#26/#27 空闲会话回收；#31 主进程按需拆分；#46/#47 高亮缓存；#50 MCP 回收 | 已全部落地：隐藏窗口回收与后台工作保留、16MB 历史缓存、空闲 MCP 回收 |
| 砍掉 JS motion 动画 | #11 TabBar、#12 SegmentedControl、#2 指标 WAAPI；#18 Electron 37 合成修复 | 已全部落地 |
| 冷启动优化 | #17 关闭窗口保护、#31 主进程拆分/懒加载、#37 Provider SDK 动态导入、#46 插件面板延迟加载 | 已全部落地：`main.ts` CLI 与协议按需加载，插件面板 `lazy` |
| 耗时任务/grep 大目录 | #44 拦截宽泛递归 grep + 后台命令超时上限、#45 子进程降优先级、#42 工具按需披露、#5 子代理帧合并 | 已全部落地 |
| 闲时优化 | #26/#27 空闲会话回收、#31 闲时回收闭环（历史/Mermaid/语音/MCP/Trace）、#47 Shiki 空闲释放、#50 空闲 stdio MCP 回收 | 已全部落地 |
| 最小化时优化 | 最小化/隐藏 10 分钟释放内存；#28 回收隐藏窗口渲染进程；#29 唤起不重载 | 已全部落地 |
| 非焦点窗口冻结动画 | #15 侧栏旋转图标平滑；自有 `inactive-window-animations` | 已全部落地 |
| 动画优化 | #2 WAAPI steps(16)、#11/#12 CSS 过渡、#13 像素蜂单路径、#14 动画帧合并 | 已全部落地 |
| 画布性能优化 | 画布平移/缓存/内存；当前实现自有瓦片/位图渲染、IntersectionObserver | 自有实现更完善（见下节） |
| streaming 重渲染优化 | #3 长上下文按消息对象 memo、#52 蜂群结构共享、#2 指示器 WAAPI、Markdown stable-blocks | 已全部落地 |

## 4. 历史基线实测数字（历史记录，非本次新跑）

- 历史基线记录：
  - 长上下文重复计算主进程（8 子代理×40 轮，40 万字符父会话，录 profile）：p99 39.3ms→6.8ms、最大停顿 103ms→57.8ms、用户态 CPU 15.4s→6.4s、墙钟 33.9s→25.5s。
  - 渲染进程蜂巢基准：打开留言板 60.6→29.0ms；待办切蜂群 57.2→37.6ms；滚动主线程占用 20.6/17.3/14.6%→18.1/14.4/13.1%。
  - 查看器增量推送：5 个总字节 2.26MB→0.72MB；8 个 3.72MB→1.13MB；每次推送 66/71KB→20/22KB。
  - 子代理并发事件循环延迟（8 个）p99 4.9ms、最大停顿 25ms。
- Markdown 渲染基准（2026-09-23，单次观察）：长正文 1146→361.6ms，大表格 1744→490.3ms，长代码 288→57.8ms。
- 会话启动/初始化（Windows，5 次中位）：创建到模型请求 3344.7→630.2ms（-81.2%）；团队 10s MCP 夹具 10891.5→917.4ms（-91.6%）。
- 其他版本记录：v0.6.72 最小化/隐藏 10 分钟释放内存；v0.6.49 拖动侧栏/面板回到约 60fps；v0.6.47 画布平移最慢帧 2.1s→49ms、内存三成；v0.6.66 40MB/6000 条会话读取 2.6s→3ms。

## 5. 当前实现独有优化（历史基线无）

- `3b4c2d4de`：打开既有会话 skip 整份历史回传 + attach 游标 + 分片映射。
- `228090609`：投影缓存 + 悬停预取只写主进程（16MB 上限、单并发）。
- 自研查看器增量链路：`viewer-history-delta.ts`、`viewer-change-gate.ts`、`viewer-emit-coalescer.ts`。
- `3c045d44b`：会话尾片段先恢复运行时；Windows 陈旧锁 `process.kill` 快速判活（进一步扩展到会话文件锁）。
- `361017c15` / `ded4e2b25`：会话读取分块让出事件循环、解析移 worker、字节淘汰缓存。
- 主线程阻塞探针/归因（`main-loop-lag-probe*`）、渲染 long task 探针。
- 设计/内容创作画布位图、瓦片渲染、IntersectionObserver、节点语义复用。
- 会话文件锁 owner 元数据 + 孤儿锁即时回收 + 进程内路径排队（13 项测试）。

## 6. 可执行基准命令

```powershell
# 1. Markdown 流式渲染
node apps/desktop/scripts/markdown-render.bench.mjs [result.json]

# 2. 蜂巢渲染 / 面板拖动 / 流式动效 A/B
node apps/desktop/scripts/swarm-render.bench.mjs [result.json]
node apps/desktop/scripts/panel-resize.bench.mjs [result.json]
node apps/desktop/scripts/streaming-motion.ab.mjs

# 3. 会话启动/初始化受控基准（环境变量前缀 ASTRAVIA_）
$env:ASTRAVIA_STARTUP_BENCHMARK_RUNS = '5'
bun scripts/quality/run-vitest.mjs --config apps/desktop/vitest.config.ts --run --maxWorkers=1 apps/desktop/src/main/agent-runtime/session-startup-performance.test.ts

# 4. 长会话派生性能测试
bun scripts/quality/run-vitest.mjs --config apps/desktop/vitest.config.ts --run apps/desktop/src/renderer/domains/conversation/components/message-list/long-conversation.performance.test.tsx

# 5. 会话文件读取基准（需先 build runtime-node，输入真实 .conversation.jsonl）
bun x turbo run build --filter=@astravia/runtime-node
node --expose-gc docs/analysis/bench/conversation-repository-bench.mjs <file.conversation.jsonl> 3

# 6. 子代理并发压测（默认跳过）
bunx turbo run build --filter='@astravia/coding-agent^...'
cd packages/coding-agent
$env:ASTRAVIA_PERF = '1'; $env:ASTRAVIA_PERF_COUNTS = '5,8'; $env:ASTRAVIA_PERF_REPEATS = '3'
$env:ASTRAVIA_PERF_PARENT_CHARS = '400000'; $env:ASTRAVIA_PERF_VIEWERS = '1'
bun ../../scripts/quality/run-vitest.mjs run test/perf/subagent-concurrency.perf.test.ts

# 7. 启动日志取证
node apps/desktop/scripts/startup-report.mjs --dir "$env:USERPROFILE\.astravia\desktop-app\logs\main" --startups 5 --slowest 10 --json
```

跨版本百分比必须同机同日、交错 ABBA、≥3 轮实跑后才能宣称，静态覆盖度只能作为优化排序依据。

## 7. 优化落地明细

1. **会话文件锁超时修复**（`packages/runtime-node/src/conversation/conversation-file-lock.ts`）
   - 锁文件写 owner JSON `{token,pid,hostname,createdAt}`；同机进程已退出/本进程遗留未登记 token 立即回收；跨主机/旧格式仍按 mtime 5 分钟。
   - 写入/关闭失败清理本次锁文件；进程内按解析路径排队；超时预算 15 秒。
   - 新增 `test/conversation/conversation-file-lock.test.ts` 13 项。
2. **Provider SDK 懒加载 + 工具参数校验缓存**（`packages/ai`）
   - 新增 `providers/sdk-loaders.ts` 动态加载 OpenAI/Anthropic/Google/Bedrock；参数校验失败不触发加载。
   - `utils/validation.ts` 身份 WeakMap + 内容 LRU(256) + `createToolArgumentValidator`。
   - 新增 2 个测试文件并适配 `provider-retry-policy.test.ts`。
3. **移除 motion 布局动画**（`packages/theme-ui/src/shared`）
   - `TabBar.tsx` 改普通 span + CSS 淡入；`SegmentedControl.tsx` 单次测量 + CSS transition，保留 badge/count/icon 语义。
   - 更新 `TabBar.outline.test.tsx`，新增 `SegmentedControl.test.tsx`。
4. **长上下文记忆化**（`packages/ai`、`packages/coding-agent`、`packages/runtime-core`）
   - `message-memo.ts`、`message-measure.ts`、`code-points.ts`；token 估算、请求体字节数、提示词缓存诊断按消息对象缓存。
5. **主进程按需加载与闲时回收**
   - `main.ts` 通过 `detectCliMode` + `protocol-privileges.ts` 动态导入 CLI 与协议处理器；`bounded-lru.ts` 限制会话/月度缓存；`reclaimMarkdownIdleMemory`、`reclaimDesktopRuntimeIdleMemory`、`reclaimIdleSessions`、`reclaimIdleSpeechInput` 接入回收流程。
6. **工具披露前缀稳定**
   - `resolveToolDisclosure` 不再把已加载工具放回 `listed`；`model-call-frame-composer.ts` 对已加载项直接使用真工具（`unlistedTools`），未加载项保留替身回传 schema；更新 3 个测试文件锁定 tools/索引稳定。

7. **命令输出乱码与自动压缩条显示修复**
   - `packages/theme-ui/src/chat/ansi.tsx`：新增 ANSI SGR 解析与 `AnsiText`，命令结果/后台任务尾输出（`BashTerminalCard.tsx`）与通用工具结果/错误块（`ToolCallBlock.tsx`）按终端 16 色/256 色/真彩色与粗体、斜体、下划线、删除、反显渲染；丢弃光标移动、清行、OSC 等控制序列，不再显示 ESC 控制符乱码。
   - `apps/desktop/src/renderer/domains/conversation/session-conversation/session-extensions.tsx`：自动压缩进行中始终显示对话区底部的上下文压缩指示条，不再因回复内已有压缩步骤而被隐藏。
   - `apps/desktop/src/renderer/domains/conversation/services/conversation-feed.ts`：`compaction.end` 在缺少对应 `compaction.start` 时补出一条已落定（成功/跳过/失败）的压缩步骤，保留摘要与压缩前 token 数。

## 8. 验证记录

- `base`：`conversation-file-lock.test.ts` 13 项、`SegmentedControl/TabBar.outline` 8 项、`packages/ai` 3 文件 17 项、`packages/ai` 全量 534 项通过。
- `ai`：`prompt-cache-diagnostics`、`tool-argument-validation-cache`、`provider-sdk-lazy-loading` 共 18 项通过。
- `runtime-core`：`context-composition` 与 `incremental-history-projection` 19 项通过；`runtime-mcp` `server-supervisor` 17 项通过。
- `coding-agent`：`tool-disclosure`、`tool-disclosure-compose`、`tool-disclosure-prompt-cache-contract`、`codemode`、`model-call-and-prompt-runtime`、`model-call-context-projection` 共 79 项通过；`image-budget`、`microcompact-prefix-stability` 共 20 项通过；并发压测入口可加载并默认跳过。
- `desktop`：`window-manager`、`renderer-suspension`、`renderer-ready-gate`、`idle-session-residency`、`background-session-release`、`session-background-work`、`speech-input` 共 47 项通过。
- `theme-ui`：`src/chat/ansi.test.tsx` 5 项通过；`desktop`：`conversation-feed.test.ts` 54 项、`chat-service-compaction.test.ts` 5 项、`CompactionBlock.test.tsx` 4 项通过。
- 静态检查：`main.ts` `bun run check:lint` 通过；`bunx tsgo --noEmit` 通过。

## 9. 2026-12-31 对照基准版本 v0.6.77..v0.6.82 新增对齐项

对基准版本 v0.6.77..v0.6.82 之间 122 个提交逐个查看 `--stat` 与关键 diff，并阅读基准版本的 `docs/performance/layout-animation.md`。四个明确 `perf(...)` 提交对照结果如下；其余提交为独立模式/能力/赞助/插件等新功能或非性能修复，未发现额外的性能提交。

| 基准提交 | 优化点 | 本仓库状态 | 实现证据 / 说明 |
|---|---|---|---|
| `95e625544` perf(live-indicators) | 会话/工具/后台任务运行中不再按屏幕刷新率整窗重绘；转圈改八辐步进图形，所有指示器统一 100ms 换帧 | ✅ 已全部落地（跨 worker 补齐完成） | `apps/desktop/src/renderer/shared/lib/live-animations.ts`（`STEP_MS = 100`、`astravia-live-spin` 8 步 / `astravia-live-orbit` 24 步 / `astravia-live-pulse` / `astravia-live-ping`）；`packages/theme-ui/src/styles.css` 删除 `@keyframes context-ring-spin`，新增 `.astravia-live-spin` 八辐 mask（保持现有 `astravia-live-*` 命名，不采用外部前缀）；theme-ui 的 chat/project/sidebar/activity 共 17 个组件改走步进指示器；测试 `apps/desktop/src/renderer/shared/lib/live-animations.test.ts`、`packages/theme-ui/src/live-indicators.test.ts`。跨 worker 6 处调用点已补齐：`activity_shell` 改 `useBackgroundTasksTabPanelModel.ts` 2 行、`background-task-items.ts` 1 行；`session_history` 改 `BashTerminalCard.tsx`、`CodemodeEntryCard.tsx`、`SubagentReplyCard.tsx`。 |
| `566223354` perf(theme) | 明暗切换圆形揭示：等揭示播完再翻转 nativeTheme；`circle()` 改圆角矩形 `inset(... round ...)` 减少整窗遮罩光栅化 | ✅ 已实现（无需改动） | 已在 `8d3a6486e9`（随 v0.6.76/77 发布）落地：`apps/desktop/src/renderer/shared/theme/apply.ts`（`whenThemeRevealed`、`circleClip`）、`apps/desktop/src/renderer/shared/hooks/useTheme.ts`（`await whenThemeRevealed()`）、`apply.test.ts` 断言 `inset(... round ...)`。本轮未重跑其测试。 |
| `a35d8c48a` perf(command-menu) | 首次打开启动器只按路径读取「最近打开」的几个会话，不再列整个会话目录；新增可选 `describeSession`、worktree 会话归属、删除文件略过 | ✅ 已由 `session_history` 落地 | `apps/desktop/src/main/conversations/session-search-sources.ts` 新增 `narrowSessionSearchSources` 按会话头 cwd 分配 watched 路径（worktree 归项目、batch 保留、删文件/坏头略过）；`session-search-service.ts` 新增 `sessionPaths` 与 `describeSession` 旁路且不写目录缓存；`session-search-worker-runtime.ts` / `desktop-session-search.ts` / `session-paths.ts` 接通；`packages/runtime-core/src/runtime-host/session-services.ts`、`packages/runtime-desktop/src/session-catalog.ts`、`packages/coding-agent/src/sessions/legacy/catalog.ts`、`packages/runtime-node/src/conversation/file-conversation-session-services.ts` 新增 `describeSession`。`session_history` 报告 4 文件 41 项 + runtime-node 17 项 + coding-agent 5 项通过。基准版本实测 CPU 约 1.4s→0.35s 仍未在本机复测，不宣称已达成。 |
| `ff5e136dd` fix(plugin-git) | 未跟踪文件超过 1000 个或命令输出超限时退回 `--untracked-files=normal` 按目录折叠，避免面板卡死 | ✅ 已实现（无需改动） | 已在 `8d3a6486e9` 落地：`packages/plugins/presets/git/src/git/run.ts`（`MAX_UNTRACKED_FILES = 1000`、`exceedsUntrackedLimit`、`statusWithUntrackedMode`）、`packages/plugins/presets/git/test/statusPorcelain.test.ts` 已存在。本轮未重跑其测试。 |

基准版本 `docs/performance/layout-animation.md` 对照：

- 文档要求「面板外层占位一次到位、内层表面只过渡 transform/opacity、重内容等过渡结束再挂载、窄窗口走独立抽屉」。本仓库已有等价实现且被既有清单 #10/#11/#12/#28/#29 覆盖：`packages/theme-ui/src/layout/SidebarDock.tsx`、`packages/theme-ui/src/layout/resize-pin.ts`、`apps/desktop/src/renderer/domains/activity-panel/hooks/useDockedContentReady.ts`、`ActivityPanelView.tsx`（含 `ActivityPanelView.resize.test.tsx`）。本仓库没有 `docs/performance/layout-animation.md` 文件；本轮只把它作为对照输入，未新增/修改布局代码（`packages/theme-ui/src/layout/**` 归 `activity_shell`）。
- 该文档举证的 `ActivityPanelDesktop` / `ActivityPanelSurface` 为纯外层占位 + 内层滑动设计；本仓库对应实现需由 `activity_shell` 在独立模式收尾时确认（见其任务 C），本轮未实机测量布局帧耗时。

同批 122 个提交中核对到的其他基准版本已修缺陷/优化点（非性能提交）：

| 基准提交 | 内容 | 本仓库状态 |
|---|---|---|
| `0a45d5d1a` | Markdown 表头/代码块在任意底色上有层次（改用前景色叠色、`data-md-inline-code`） | ✅ 已在 `8d3a6486e9` 落地（`MarkdownTable.tsx`、`CodeBlock.tsx`、`MarkdownContent.tsx`、`renderer/styles.css`） |
| `552552132` | Git 面板点「最近提交」直接打开该提交详情 | ✅ 已在 `8d3a6486e9` 落地（`GitPanel.tsx` `openHash`、`GraphView.tsx` `initialHash`、`CleanState.tsx`） |
| `b4ea42a9b` | 主题/舞台选择器点卡片间空白可关闭 | ✅ 已在 `8d3a6486e9` / 基线阶段落地（`StageDialogContent.tsx` `data-stage-backdrop`） |
| `ab2a254b6` | open-in-app 去掉未使用宿主 UI 依赖（包体） | ✅ 本仓库 `packages/plugins/presets/open-in-app/package.json` 已无该依赖 |
| `58443ce7c` | ui-design 画布面板滚轮滚动 | ➖ 本仓库插件命名与目录结构不同（对应实现为 `packages/plugins/presets/astravia-ui-design`） |
| `74b569fe3` / `3830d14f8` / `d05a45eba` / `659ed1102` / `d42b335b7` 等 | 独立模式布局、标签拖拽/全屏/统一打开入口、独立模式对话、重启保持布局 | ➖ 属功能变更，归 `activity_shell` 任务 C / 其他 worker；本轮性能视角仅记录，未改代码 |
| `e4f179468` / `f8d9b2615` / `daa7e43da` 等 | 能力页社区插件排序/加载更多、版本号解析、赞助商下线清理 | ➖ 功能/缺陷修复，不在性能范围与本人文件范围 |
| `18758b13c` / `f6f3bc034` / `c95894f2d` / `9df6963ae` | plugin-vite 样式隔离、插件停用保存最后状态、独立模式按钮常驻、Plugin API 2.27.0 | ➖ 插件平台/独立模式，非本轮性能项 |

### 9.1 本轮验证记录（2026-12-31）

- `packages/theme-ui` 定向测试：`live-indicators.test.ts`、`chat/CompactionStepView.test.tsx`、`chat/ContextRingView.test.tsx`、`chat/ProgressGroupView.test.tsx`、`project/DefaultSessionRowView.test.tsx`、`project/ProjectDetailPageView.test.tsx`、`project/SessionRowView.test.tsx`、`sidebar/SidebarTopBar.test.tsx`、`activity/BackgroundTasksTabPanelView.test.tsx` 共 9 文件 49 项通过。
- `apps/desktop` 定向测试：`live-animations.test.ts`（6 项，含新增「所有指示器统一 100ms 步长、八辐转圈 8 步」）、`DefaultSessionRowView.test.tsx`（29 项）、`CompactionStepView.scroll.test.tsx`（2 项）、`ThinkingBlock.test.tsx`（3 项）通过，合计 40 项；`ContextRing.test.ts` 因本地工作副本无独立 `node_modules`、临时借用 D 盘依赖后 Vite `server.fs` 拒绝 D 盘图标路径而未完成（环境限制，非断言失败，未修改代码前同一测试路径可被影响）。
- `bun run check:quick -- <本轮 22 个改动文件>` 通过（Biome 检查 3 个可检查文件、冲突标记/私钥/包边界/会话墓碑/主题导出等守卫全部 ok）。
- **未运行**：基准版本新增的 `running-sessions.bench.mjs` 压测脚本（本仓库没有该脚本，且未获 UI/真实桌面验证授权），因此「后台有会话运行时每秒出帧 61→10、渲染/GPU 占用减半」是历史基线记录，**本仓库尚未实测**；同样未重跑 `566223354`/`ff5e136dd` 既有测试与任何 Electron 实机验证。

## 10. 2026-12-31 审查修复与跨 worker 落地汇总

### 10.1 review_ui 在本人范围的缺陷修复

| 项 | 缺陷 | 修复 | 验证 |
|---|---|---|---|
| M5 | `UpdateCheckerView` 独立组合漏传 `progress`（下载进度恒 0%）；`phase="ready"` 且无 `onRestart` 时按钮消失 | `packages/theme-ui/src/overlays/UpdateCheckerView.tsx`：`UpdateCheckerView` 透传 `progress` 并把 `onPrimary` 作为 `onRestart` 回退；`UpdateCheckerAction` 在 `ready` 无 `onRestart` 时回退 `onCheck` | `UpdateCheckerView.test.tsx` 新增 2 项（downloading 42% 文本、ready 无 onRestart 仍有按钮）；10 项通过 |
| L1 | `GitPanel.handleInit` 重复 `await load(); await load();` | 删除重复调用（`packages/plugins/presets/git/src/components/GitPanel.tsx`） | 新增 `packages/plugins/presets/git/test/gitPanelInit.test.tsx`，断言初始化后 `status` 只读 1 次；与 `noGit.test.tsx` 共 3 项通过 |
| L2 | Shiki 空闲 dispose 定时器在新 `highlight` 入队/等待语法加载时未被取消，可能释放使用中的高亮器 | `packages/theme-ui/src/shared/shiki-highlighter.ts` 新增 `clearIdleDispose()`，`highlight` 入队即清、执行开头再清；`dispose` 复用该 helper | `shiki-highlighter.test.ts` 新增 fake-timer 用例（等待语法加载期间跨过空闲窗口不 dispose，完成后按新窗口回收）；5 项通过 |
| L5 | ANSI SGR 解析不支持冒号子参数（`38:2::r:g:b`、`38:2:r:g:b`、`38:5:n`、`48:...`、`4:3`），真彩色/彩色输出退化 | `packages/theme-ui/src/chat/ansi.tsx` 的 `parseParams` 按冒号组归一为扁平 SGR 码，RGB 取最后三个字段（兼容带颜色空间与旧式写法），`4:0` 还原为关闭下划线，未知冒号组忽略 | `ansi.test.tsx` 新增 colon sub-params 用例；6 项通过 |

- 探索 `check:quick -- <8 个改动文件>` 通过；theme-ui 三个测试文件 21 项通过；git 包测试通过（使用临时配置放宽 Vite `server.fs.allow` 到共享依赖目录，临时配置已删除）。
- review_core 通知的两个 `runtime-mcp` 缺陷（`supervisor.ts` 惰性启动竞态、`lazy-client.ts` `listTools` 置 `called`）不在本人拥有范围；coordinator 已另派 `core_fixes` 处理，本轮未改其文件。

### 10.2 其他 worker 已汇报且与性能相关的落地结果

- `session_history`（任务 B）：修复大历史截断预览游标竞争、小会话有损尾片段、查看页增量映射丢工具结果、跨会话历史泄漏，`setTimeout` 时间分片替代后台会节流的 rAF，并在 attach 后种子历史游标使首次回合终态同步走增量；报告 8 文件 90 项 + runtime-node 26 项通过。该部分不改变主进程冷解析成本（仍为 3.28s 级别），真实桌面仍需复测。
- `session_history`（后续）：完成 `a35d8c48a` command-menu 按路径读取优化并在 `BashTerminalCard` / `CodemodeEntryCard` / `SubagentReplyCard` 对齐 `astravia-live-spin/dot`。
- `activity_shell`（任务 C）：修复隐藏超过 10 分钟后 renderer 被回收、恢复时非 macOS 直接显示空窗的黑屏问题（所有平台首帧前透明隐藏 + 2 秒兜底），重载失败增加一次重试与终态错误日志，独立模式圆角/标题栏清理，`activityPanelPreviewAvailableAtom` 支持独立模式 `file` 标签；报告受影响 6 文件 37 项 + H1/L3 4 文件 19 项通过。本仓库没有实测 Electron 窗口恢复。
- `file_tree`（任务 D）：文件树显示设置按钮补回、刷新强制重载已展开目录并丢弃晚到旧读取、独立模式文件预览流程；报告 file-explorer 全量 28 文件 142 项通过。
- `core_fixes`（审查修复）：修复惰性/空闲回收 MCP server 首次调用竞态（`ensureStarted` 等待 `startPromise`），并让 `listTools` / `listResources` / `readResource` / `listPrompts` 不再把 `called` 置真，使 #50/#51 的空闲 stdio MCP 回收在工具目录刷新后仍实际生效（其报告 `runtime-mcp` 20 项通过）。其余压缩包/路径/校验类修复属安全与正确性，不新增性能项；该报告为静态与定向测试结论，未做真实后台占用测量。
- `swarm_fix`（任务 A）：修复蜂群重启舞台轮询循环与状态清理、独立模式蜂群面板与落地记录；属功能正确性修复，未测到性能收益。`ui_fixes` 的 Farsight 面板订阅刷新与消息流切换滚动修复同样未做性能基准。

### 10.3 验证记录补充（2026-12-31）

- 本轮审查修复：theme-ui 定向 3 文件 21 项通过、git 定向 2 文件 3 项通过、`check:quick -- <8 文件>` 通过。
- 仍未运行真实 Electron UI/手动验证、`verify:ui:*`、全量 `bun run check` 或性能压测；#28 的渲染进程回收恢复路径、独立模式内容黑屏、文件预览流程仅有组件/单元级与 worker 报告证据。

## 11. 2027-01-01 本轮性能核对与优化

详细记录（含开发机进程内存/CPU 单次观测基线、逐项核查表、验证命令与未验证风险）见 [performance-optimization-round-2027-01-01.md](./performance-optimization-round-2027-01-01.md)。

### 11.1 本轮新落地优化

| # | 优化点 | 状态 | 当前实现证据 / 测试 |
|---|---|---|---|
| 56 | 流式 `live` 代码块跳过全文预算扫描与内容哈希（长代码流式输出不再每个 token 全量遍历） | ✅ | `packages/theme-ui/src/shared/SyntaxHighlightedCode.tsx`（`prepareHighlight`），测试 `packages/theme-ui/src/shared/SyntaxHighlightedCode.test.ts`、`SyntaxHighlightedCode.live.test.tsx` |
| 57 | 侧栏/面板/消息流共用的视口订阅改为进程内单订阅（1 套监听 + 1 个根元素 ResizeObserver），按阈值比较布尔快照 | ✅ | `apps/desktop/src/renderer/shared/hooks/useNarrowScreen.ts`，测试 `useNarrowScreen.test.tsx`（3 项，含共享观察器与释放断言） |
| 58 | 蜂群卡片窗口活跃判断改为共享订阅（1 套 focus/blur/visibilitychange 监听） | ✅ | `apps/desktop/src/renderer/shared/hooks/useWindowActive.ts`，测试 `useWindowActive.test.tsx`（1 项） |

### 11.2 核对补充

- 第 5 节列出的 `viewer-change-gate.ts` 与 `viewer-emit-coalescer.ts` 位于 `apps/desktop/src/main/conversations/`（`ipc/session.ts` 引用），清单原文只写了文件名。
- 本人拥有路径内的基准版本性能提交均已落地：`live-animations.ts` 与基准实现逐行一致（仅命名前缀不同）；`window-resize.ts`、`inactive-window-animations.ts`、`app-monitor/bounded-lru.ts` 与基准版本逐字节一致；`shiki-highlighter.ts` 与 `SyntaxHighlightedCode.tsx` 在本仓库已有更进一步的缓存/定时器修复。
- 本轮验证：桌面端 2 文件 4 项、theme-ui 3 文件 9 项通过；`check:quick` 7 个代码/测试文件通过；`docs/performance/*.md` 关键词检索无命中。临时 `node_modules` 目录链接已删除。

## 12. 2027-01-01 正式版 0.6.78 主进程卡顿修复

详细日志证据、根因与验证记录见 [official-app-main-loop-lag-2027-01-01.md](./official-app-main-loop-lag-2027-01-01.md)。

| # | 优化点 | 状态 | 当前实现证据 / 测试 |
|---|---|---|---|
| 59 | 开放能力市场已验证活动目录缓存 + 并发读取合并且随状态失效 | ✅ | `apps/desktop/src/main/abilities/open-marketplace/open-marketplace-service.ts`（`activeMarketplaceCache`、`activeMarketplaceInFlight`，键含状态与快照目录）；`open-marketplace-service.test.ts` 覆盖缓存复用与状态变化失效 |
| 60 | 打包版系统插件首次缓存后不再扫描/读取系统目录，开发版保留目录指纹刷新 | ✅ | `apps/desktop/src/main/plugins/plugin-system-catalog.ts`；`plugin-system-catalog.test.ts`（打包版不增加目录访问、开发版可见目录变化） |
| 61 | 技能列表复用按 cwd/条件/技能路径键控的运行时，后续走 `refreshSkillsIfChanged` 快路径并支持失效与 LRU 淘汰 | ✅ | `apps/desktop/src/main/skills/skill-service.ts`；`skill-service.test.ts`（重复 list 不重复全量加载、文件/插件路径/启停变化可见、cwd 隔离） |
| 62 | 蜂群会话推送改为单 IPC 监听器 + `subscriptionId` 分发，消除 MaxListeners 警告 | ✅ | `apps/desktop/src/preload/apis/agent-swarm.ts`（`SwarmSessionDispatcher`）；`agent-swarm.test.ts`（多订阅共享 1 个监听器、释放清理） |
| 63 | 插件注册表进程内缓存，写入与变更广播时失效 | ✅ | `apps/desktop/src/main/plugins/plugin-catalog.ts`（`pluginRegistryCache`、`readPluginRegistry`/`writePluginRegistry`）；插件安装/重载/系统目录测试通过 |

### 12.1 本轮验证记录（2027-01-01）

- 定向测试：开放能力市场服务 38 项、系统插件目录 6 项、插件安装/重载 12 项、技能服务缓存 3 项、preload 蜂群订阅 2 项、渲染端 `useLiveSwarmSessions` 5 项通过（工作副本临时借用依赖目录与临时 Vitest 配置，验证后已删除）。
- `bun run check:quick -- <本轮改动文件>` 通过；桌面端 TypeScript 检查通过。
- `docs/performance/*.md` 按约束做大小写不敏感禁用词检索，0 命中。
- 未运行真实 Electron UI/正式版实机复测或新 profile 采集；首次市场目录校验、技能指纹遍历、外部插件错误日志行为仍在剩余风险中说明。

## 13. 2027-01-02 本轮性能核对与优化

详细分析、改动与验证见 [performance-audit-and-optimization-2027-01-02.md](./performance-audit-and-optimization-2027-01-02.md)。

| # | 优化点 | 状态 | 当前实现证据 / 测试 |
|---|---|---|---|
| 64 | 渲染进程目录变更监听改共享单订阅（1 个 IPC 监听分发，释放时自动移除） | ✅ | `apps/desktop/src/renderer/shared/lib/dir-change-events.ts`，接入文件树、编辑器、预览主体、插件预览与 `plugin-host-apis.watchDirectory`；`dir-change-events.test.ts`（3 项） |
| 65 | 文件树 git 状态按工作区共享（同工作区多棵树只拉一次、单监听、500ms 合并、结果去重） | ✅ | `apps/desktop/src/renderer/domains/file-explorer/hooks/useGitStatus.ts`；`useGitStatus.test.tsx`（4 项） |
| 66 | 文件树点击/展开不再强行滚到顶部；键盘移动仅在目标行超出可见范围时滚动 | ✅ | `packages/theme-ui/src/file-explorer/FileTreeView.tsx`；`FileTreeView.test.tsx` 新增用例，18 项通过 |
| 67 | 框选后的尾随点击拦截不再跨交互残留（下次按压即清理） | ✅ | `packages/theme-ui/src/file-explorer/useFileTreeMarqueeSelection.ts` |
| 68 | 自动压缩成功结束只保留一条 `compaction.end`；渲染端对重放/双生产者重复结束按 eventId 与同 tokensBefore 去重 | ✅ | `packages/runtime-core/src/kernel/turn-pipeline.ts`（不再重复播报成功 observation）、`apps/desktop/src/renderer/domains/conversation/services/conversation-feed.ts`；`conversation-feed.compaction-idempotency.test.ts`（5 项）、`turn-pipeline.test.ts`（26 项） |
| 69 | 压缩摘要质量判定延迟序列化源消息；仅摘要短于 80 字符时才 `JSON.stringify` 源输入 | ✅ | `packages/coding-agent/src/compaction/summary-generation-recovery.ts`、`summary-quality.ts`；`summary-generation-recovery.test.ts`（5 项） |
| 70 | 自动压缩策略不再在每次模型调用全量估算消息 token 计算保留预算，改为仅压缩/预热时按需计算；流式摘要清洗与标题本地化增加廉价探子短路 | ✅ | `packages/coding-agent/src/compaction/runtime/automatic-compaction-strategy.ts`、`apps/desktop/src/renderer/domains/conversation/services/compaction-display-summary.ts` |
