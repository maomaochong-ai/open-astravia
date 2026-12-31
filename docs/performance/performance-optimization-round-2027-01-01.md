# 桌面端性能优化轮次记录（2027-01-01）

> 本文记录 2027-01-01 这一轮对照基准版本 v0.6.82 的核对结论、已落地优化、验证结果与未闭合风险。
> 所有内存/CPU 数字均来自开发机上对 `Astravia.exe` 进程的单次观测，不是受控基准，不可直接外推到用户环境或其他机器。

## 1. 本轮性能基线（开发机单次观测）

观测方式：在开发机上查询 `Astravia.exe` 进程的 `WorkingSet64` 与累计 `CPU` 秒数；同一时间开发机还运行着构建/测试等无关进程，以下只统计 `Astravia.exe`。

| 观测时刻 | 进程构成 | 合计工作集 | 备注 |
|---|---|---|---|
| 会话开始（约 22:31 启动） | 5 个进程：main、renderer(1)、gpu-process、utility、crashpad-handler | 约 **463.7 MB** | 对应本轮任务背景中「约 4 个渲染/GPU/network 主进程合计约 460 MB」的量级 |
| 2027-01-01 02:2x（长时间运行后） | 6 个进程：main 214.7 MB、renderer 135.9 MB、renderer 94.8 MB、gpu-process 165.4 MB、utility 59.1 MB、crashpad-handler 40.7 MB | **710.6 MB** | 出现第二个 renderer 窗口；main 进程累计 CPU 约 976.2 s，gpu-process 约 52.6 s |

单次观测说明与解读：

- 本轮没有运行受控的 ABBA 性能基准，以上数字仅用于判断优化方向，不用于宣称提速比例。
- 早期观测中 main 进程工作集约 110.8 MB，长时间运行后增长到 214.7 MB；gpu-process 约 165 MB、第二个 renderer 约 136 MB 是当前内存占用的主要部分。main 进程长期运行的内存增长值得后续用 heap snapshot 定位（`apps/desktop/src/main/**` 不在本轮改动范围，已写在留言板）。
- 第二个 renderer 的出现与独立模式/多窗口使用有关；渲染进程的 JS 堆与缩放/隐藏窗口的回收策略（清单 #28/#29）仍需在真实桌面复测。

## 2. 对照基准版本 v0.6.82 的核查结论

对基准版本 v0.6.82 的性能相关提交与 `docs/performance/layout-animation.md` 逐项核对了本仓库当前源码（本轮拥有路径内）：

| 基准性能提交/机制 | 本仓库当前状态 | 核查证据 |
|---|---|---|
| `95e625544` 会话运行指示器改 100ms 步进、不再整窗满帧重绘 | ✅ 已落地 | `apps/desktop/src/renderer/shared/lib/live-animations.ts` 与基准实现逐行一致（仅 `astravia-*` 命名不同）；本仓库另有 `inactive-window-animations.ts` 失焦冻结 |
| `960b315c8` 窗口拖动缩放降载 | ✅ 已落地且文件内容一致 | `apps/desktop/src/renderer/shared/lib/window-resize.ts` 与基准版本逐字节一致 |
| 失焦暂停无限动画 | ✅ 已落地且文件内容一致 | `apps/desktop/src/renderer/shared/lib/inactive-window-animations.ts` 与基准版本逐字节一致 |
| `566223354` 明暗切换揭示动画 | ✅ 已落地 | `apps/desktop/src/renderer/shared/theme/apply.ts`、`hooks/useTheme.ts`、`apply.test.ts` |
| `ff1fc9947` 蜂群推送结构共享 | ✅ 已落地 | `apps/desktop/src/renderer/shared/lib/share-structure.ts`，被 `agent-swarm/swarm-hooks.ts`、`useLiveSwarmSessions.ts` 使用 |
| `077153085` Shiki 语言缓存上限与空闲释放 | ✅ 已落地，且本仓库额外修复了等待语法加载期间空闲定时器误释放、补充 `unref` | `packages/theme-ui/src/shared/shiki-highlighter.ts`（`MAX_LANGUAGES = 8`、空闲 60s dispose、`clearIdleDispose`）、`SyntaxHighlightedCode.tsx`（HTML 结果 LRU 缓存） |
| `cf8362cb0` 闲时内存收敛与主进程按需加载 | ✅ 相关 `app-monitor/bounded-lru.ts` 与基准版本逐字节一致；主进程其余拆分已在既有清单 #31 落地 | `apps/desktop/src/main/app-monitor/bounded-lru.ts` |
| `030785777` 通用 `ScrollArea` + 滚动条 presence | ➖ 属于交互组件重构，不是性能缺口 | 本仓库已用 `apps/desktop/src/renderer/shared/components/message-feed/scrollbar-presence.ts` 实现等价行为；通用化不在性能范围 |
| `6a257f269` 窗口前台/元素可见性公共钩子 | ✅ 已有等价实现 | `packages/theme-ui/src/shared/useWindowActive.ts` 使用 `useSyncExternalStore` 共享订阅；本轮把 `apps/desktop/src/renderer/shared/hooks/useWindowActive.ts` 也改为共享订阅 |

结论：在本人拥有路径（`apps/desktop/src/renderer/shared/**`、`packages/theme-ui/src/shared/**`、`apps/desktop/src/main/app-monitor/**`）中未发现基准版本已落地而本仓库缺失的性能提交；发现的可继续优化点集中在「高频订阅/重复监听」与「流式期间重复全量计算」，已在第 4 节落地。

## 3. 文档整理

- `docs/performance/desktop-performance-optimization-checklist.md` 与 `docs/performance/session-loading-lag-optimization-2026-12-30.md`：
  - 清理全部外部产品名与对比口径，统一改为「基准版本」「历史基线」「现有实现」；对约定的禁用关键词做大小写不敏感检索，两份文档均无命中。
  - 核对清单证据路径：抽查全部关键实现路径均存在于当前源码；`viewer-change-gate.ts` 与 `viewer-emit-coalescer.ts` 实际位于 `apps/desktop/src/main/conversations/`，已在主清单第 11 节补充说明。
  - 未修改任何基准历史实测数字，保留其「历史记录、非本次新跑」的口径。
- 主清单新增第 11 节，汇总本轮优化与核对结果。

## 4. 本轮已落地优化（2–4 项）

### 4.1 流式 `live` 代码块跳过全文预算扫描与内容哈希

- 文件：`packages/theme-ui/src/shared/SyntaxHighlightedCode.tsx`
- 问题：`live` 为 true 的流式尾块只渲染等宽纯文本、不调用 Shiki，但每次 token 变化仍执行 `withinHighlightBudget(code, language)`（逐字符扫描，最多 30K 字符）与 `hashCodeContent(code)`（逐字符双哈希）来生成缓存键。长代码块流式输出时，每个 token 都要 O(长度) 遍历整段代码，是渲染进程的持续 CPU 开销，而且结果在 `live` 期间完全不会被使用。
- 方案：抽出 `prepareHighlight(code, language, theme, live)` 纯函数；`live` 为 true 时直接返回未命中缓存的结果（`{ eligible: false, cacheKey: "" }`），流式结束后再一次性计算预算与缓存键。渲染行为保持不变：`live` 期间显示纯文本，结束后首次渲染直接读取缓存或按原路径高亮。
- 测试：
  - `packages/theme-ui/src/shared/SyntaxHighlightedCode.test.ts`（3 项）：`live` 短路、结算后缓存键按主题/语言/内容区分、超预算代码保持不缓存。
  - `packages/theme-ui/src/shared/SyntaxHighlightedCode.live.test.tsx`（1 项）：`live` 期间不调用 Shiki，结束后高亮一次并写入缓存，重新挂载命中缓存不再调用 Shiki。

### 4.2 `useNarrowScreen` / `useWindowWidth` 共享视口订阅

- 文件：`apps/desktop/src/renderer/shared/hooks/useNarrowScreen.ts`
- 问题：每个 hook 实例各自创建一套 `resize` / `orientationchange` 监听器，并在 `document.documentElement` 上创建一个 `ResizeObserver`。该 hook 被侧栏、活动面板、设置页、文件树、消息流 Markdown 模型（经 `useOpenFilePreview`）等 14 处使用，消息列表内每个 Markdown 模型都可能各自持有一份观察器；窗口拖动时所有观察器分别回调并触发 React 更新检查，同时每个实例长期占用一份观察器内存。
- 方案：改为模块级共享订阅源 + `useSyncExternalStore`：
  - 第一个订阅者挂载时安装唯一一套 window 监听与根元素 `ResizeObserver`；最后一个订阅者卸载时立即全部释放；
  - `useNarrowScreen` 的 `getSnapshot` 返回布尔值，宽度变化但未跨过阈值时 React 不重渲染组件；
  - `useWindowWidth` 的 `getSnapshot` 返回当前 `window.innerWidth`。
- 行为保持：根元素尺寸变化仍会更新（Windows Snap / DPI 场景），`useWindowWidth` 仍随 window resize 更新，SSR 快照为 `false` / `0`。
- 测试：`apps/desktop/src/renderer/shared/hooks/useNarrowScreen.test.tsx`（3 项）：根元素 ResizeObserver 更新、window resize 更新宽度、多个 hook 实例共享 1 个观察器并在全部卸载后释放（`resizeCallbacks` 长度 1 → 0）。

### 4.3 `useWindowActive` 共享窗口活跃订阅

- 文件：`apps/desktop/src/renderer/shared/hooks/useWindowActive.ts`
- 问题：每个实例在 `useEffect` 中各自注册 `focus` / `blur` / `visibilitychange` 并维护一份 state；蜂群动效卡片等组件同时挂载时会重复监听、重复 setState。
- 方案：改为模块级共享订阅源 + `useSyncExternalStore`，只有第一个订阅者安装监听、最后一个卸载时移除；`getSnapshot` 返回 `document.visibilityState !== "hidden" && document.hasFocus()` 布尔值。
- 测试：`apps/desktop/src/renderer/shared/hooks/useWindowActive.test.tsx`（1 项）：两个实例只注册 1 次 `focus` 监听，失焦时同时更新，全部卸载后移除监听。

## 5. 测试与检查（真实执行结果）

- `node scripts/quality/run-vitest.mjs run --config apps/desktop/vitest.config.ts apps/desktop/src/renderer/shared/hooks/useNarrowScreen.test.tsx apps/desktop/src/renderer/shared/hooks/useWindowActive.test.tsx --maxWorkers=1`
  - 结果：2 个测试文件、4 项全部通过。
- `node scripts/quality/run-vitest.mjs run --config packages/theme-ui/vitest.config.ts packages/theme-ui/src/shared/SyntaxHighlightedCode.test.ts packages/theme-ui/src/shared/SyntaxHighlightedCode.live.test.tsx packages/theme-ui/src/shared/shiki-highlighter.test.ts --maxWorkers=1`
  - 结果：3 个测试文件、9 项全部通过。
- `bun run check:quick -- <上述 7 个代码/测试文件>`
  - 结果：Biome 检查 3 个可检查文件通过；私有密钥、冲突标记、包边界、会话事件墓碑、会话消息架构、theme-ui 子路径导出守卫全部通过。
- `bunx tsgo --noEmit`：在本工作副本因缺少各子包独立 `node_modules` 依赖报出 570 条环境性错误（如找不到 `@sinclair/typebox`、`@langfuse/otel` 等）；对本轮 3 个源码文件路径过滤后无命中，未作为代码错误处理。
- 文档关键词检索：`docs/performance/*.md` 对约定的禁用关键词做大小写不敏感检索无命中。
- 运行测试时使用了指向主仓 `node_modules` 的临时目录链接（`node_modules`、`apps/desktop/node_modules`、`packages/theme-ui/node_modules`），验证结束后已删除。

## 6. 未验证项与剩余风险

1. **未做真实桌面 UI / 帧率验证**：本轮没有获得 `verify:ui:*` 或 Electron 实机验证授权，三项优化只有单元/组件测试与静态检查证据；`useNarrowScreen` 共享订阅在真实窗口拖动中的渲染次数收益、`live` 跳过扫描在长代码块流式输出中的 CPU 下降比例均未实测。
2. **任务管理器基线是单次观测**：同一台开发机同时运行构建/测试进程，且两个时刻的窗口数量不同（5 个进程 463.7 MB → 6 个进程 710.6 MB），不能作为严谨的前后对比；需要同机同日、固定操作序列的受控测量。
3. **main 进程长时间运行内存增长**：从约 110.8 MB 增长到 214.7 MB（单次观测），原因未定位；需要 heap snapshot / allocation timeline，且 `main/**` 不在本人可改范围，已交 coordinator/对应 worker。
4. **既有清单中的历史实测数字仍未在本机复测**：包括 #28 最小化/隐藏 10 分钟回收渲染进程、#29 唤起不重载、#31 主进程按需拆分、#33–#36 压测脚本、基准版本记录的 command-menu / live-indicators CPU 数字等；这些仍属于「仅有源码或历史记录、本机未实测」状态。
5. **`SyntaxHighlightedCode` 既有会话页测试未在本轮改动路径内**：原测试位于 `apps/desktop/src/renderer/domains/conversation/components/blocks/SyntaxHighlightedCode.test.tsx`（其他 worker 负责目录），本轮未修改该文件；新增的 `packages/theme-ui/src/shared/*.test.*` 覆盖了 `live` 状态切换、缓存复用与超预算分支，但整套会话页测试仍建议由对应 worker 在其目录内复跑。
6. **发布说明**：本轮为纯内部性能优化，未产生可感知的用户行为变化；按本 worker 的修改边界未改动 `.github/release-notes/`，如发布流程需要可在对应版本说明「其他」中补一句。
