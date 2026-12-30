# 桌面端性能优化清单（v0.6.77 基线 vs 当前实现）

> 数据时间：2026-12-29。基准版本 v0.6.77，当前分支 0.6.74 + 本轮性能优化改动。
> 本文档为静态源码对照与仓库内已有实测数字汇总；除特别注明外，百分比是**静态覆盖度**而非实测提速比。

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
| 2 | 进行中指示器改 WAAPI `steps(16)`，不再为一行文字满帧重绘 | ✅ | `apps/desktop/src/renderer/shared/lib/live-animations.ts`（`astravia-live-*`） |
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
| 15 | 侧栏运行中旋转图标平滑转动 | ✅ | `packages/theme-ui/src/sidebar/SessionStatusIcon.tsx`、`project/DefaultSessionRowView.tsx` 用 CSS `animate-spin motion-reduce:animate-none`；非焦点窗口由 `inactive-window-animations.ts` 统一冻结 |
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
| 26 | 后台任务结束后回收常驻会话 | ✅ | `apps/desktop/src/main/conversations/background-session-release.ts`（`batch-task-executor.ts`、`scheduler/task-executor.ts` 接入） |
| 27 | 回收空闲会话时不中断后台命令/子代理 | ✅ | `apps/desktop/src/main/conversations/idle-session-residency.ts` 后台工作判定（+ 测试） |
| 28 | 最小化/隐藏 10 分钟后回收闲置隐藏窗口渲染进程释放内存 | ✅ | `apps/desktop/src/main/renderer-suspension.ts`、`renderer-ready-gate.ts`、`window-manager.ts` 联动（+ 测试） |
| 29 | 唤起窗口不再无故重载/空白玻璃 | ✅ | `renderer-ready-gate.ts` 与 `wakeSuspendedMainWindowRenderer`（`window-manager.ts`、`main.ts`） |
| 30 | 空闲会话回收后手机端仍可继续 | ✅ | `background-session-release.ts` + 会话重建路径（+ 测试） |
| 31 | 收敛闲时内存 + 主进程按需拆分加载 | ✅ | `app-monitor/bounded-lru.ts`、`cli/detect-cli-mode.ts`、`protocol-privileges.ts`、`main.ts` 动态导入 CLI/协议/cloud/闲时回收；`mermaid-service.ts` 缓存清理、`speech-input-service.ts` 空闲回收、`ipc/index.ts` `reclaimIdleSessions`/`reclaimIdleSpeechInput`；终端后台释放 WebGL（`TerminalSurface.tsx`） |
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
| 42 | 延迟加载工具不改动请求前缀（缓存稳定） | ✅ | `packages/coding-agent/src/tool-policy/tool-disclosure.ts`、`model-context/model-call-frame-composer.ts`、`features/tool-disclosure/activation-ledger.ts`：加载后工具仍留在 `unlistedTools`，`tools` 与索引不随加载变化，完整定义经替身结果回传，后续按真名直接执行（+ 3 项缓存契约测试、6 项组合测试） |
| 43 | openai-completions 按会话带 `prompt_cache_key` | ✅ | 已有实现 |
| 44 | 被动后台命令超时上限 + 拦截宽泛递归 grep | ✅ | `DEFAULT_AUTO_PROMOTED_TIMEOUT_SEC = 300`、`packages/runtime-node/src/coding/shared/command-search-guard.ts` |
| 45 | 降低 Agent bash 子进程调度优先级 | ✅ | `packages/runtime-node/src/coding/host/process-tree.ts` `PRIORITY_BELOW_NORMAL` |

### D. 内存 / 懒加载 / 插件 / 查看器资源

| # | 优化点 | 状态 | 当前实现证据 |
|---|---|---|---|
| 46 | 收敛代码高亮缓存 + 重型插件面板延迟加载 | ✅ | `packages/theme-ui/src/shared/shiki-highlighter.ts`；content-creation 与 git 插件入口改 `lazy`/`Suspense`（`presets/content-creation/src/index.tsx`、`presets/git/src/index.tsx`） |
| 47 | 限制 Shiki 语言缓存并在空闲时释放 | ✅ | `packages/theme-ui/src/shared/shiki-highlighter.ts`（最多 8 种语言、空闲 60s dispose，+ 测试） |
| 48 | 文件预览专用插件延迟到首次预览激活 | ✅ | `apps/desktop/src/renderer/domains/plugins/runtime/plugin-file-preview-activation.ts`（`usePreviewBodyModel.tsx`、`PluginGlobalSlotHost.tsx` 接入，+ 测试） |
| 49 | 首次打开纹理/聊天背景/装饰件舞台不卡顿（StageWarmup） | ✅ | `apps/desktop/src/renderer/domains/settings/components/StageWarmup.tsx`（`DecorPicker.tsx` 接入，+ 测试） |
| 50 | 空闲 stdio MCP 自动回收 + 限制历史读缓存 | ✅ | `packages/runtime-mcp/src/server/supervisor.ts`（`reclaimIdleStdioServers`）、`lazy-client.ts`、`apps/desktop/src/main/agent-runtime/composition.ts` `reclaimDesktopRuntimeIdleMemory`；历史读缓存上限 16MB |
| 51 | 用过的 stdio MCP 不再因空闲被关闭 | ✅ | `supervisor.ts` 仅回收从未被调用过的 stdio server（`wrapForIdle` / `unusedWaiters` 语义，+ `server-supervisor.test.ts`） |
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

## 4. 参考版本实测数字（历史记录，非本次新跑）

- 参考版本历史记录：
  - 长上下文重复计算主进程（8 子代理×40 轮，40 万字符父会话，录 profile）：p99 39.3ms→6.8ms、最大停顿 103ms→57.8ms、用户态 CPU 15.4s→6.4s、墙钟 33.9s→25.5s。
  - 渲染进程蜂巢基准：打开留言板 60.6→29.0ms；待办切蜂群 57.2→37.6ms；滚动主线程占用 20.6/17.3/14.6%→18.1/14.4/13.1%。
  - 查看器增量推送：5 个总字节 2.26MB→0.72MB；8 个 3.72MB→1.13MB；每次推送 66/71KB→20/22KB。
  - 子代理并发事件循环延迟（8 个）p99 4.9ms、最大停顿 25ms。
- Markdown 渲染基准（2026-09-23，单次观察）：长正文 1146→361.6ms，大表格 1744→490.3ms，长代码 288→57.8ms。
- 会话启动/初始化（Windows，5 次中位）：创建到模型请求 3344.7→630.2ms（-81.2%）；团队 10s MCP 夹具 10891.5→917.4ms（-91.6%）。
- 其他版本记录：v0.6.72 最小化/隐藏 10 分钟释放内存；v0.6.49 拖动侧栏/面板回到约 60fps；v0.6.47 画布平移最慢帧 2.1s→49ms、内存三成；v0.6.66 40MB/6000 条会话读取 2.6s→3ms。

## 5. 当前实现独有优化（参考实现无）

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
