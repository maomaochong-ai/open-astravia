# 桌面端运行期性能审计与优化（2027-01-01）

> 本文记录本轮对桌面开发壳启动卡顿、渲染进程无响应与基准版本性能项的再次核对，
> 以及落实的优化、验证结果和剩余风险。文中「基准版本」指用于对照的性能基线实现，
> 不涉及外部产品名称。

## 1. 结论

本轮共定位并修复 4 类会直接拖慢启动或造成界面短暂无响应的问题：

1. 开发壳在渲染首屏尚未绘制时并发启动整租户的插件开发服务器（默认 18 个插件，
   每批 4 个，单个就绪超时 15s），Vite 转换与渲染层首次加载争抢 CPU，同时多个插件
   因冷启动超过 15s 被误判失败，失败后的清理与状态广播继续放大开销。
2. 渲染层静态导入 Sentry 与 PostHog SDK；即使没有配置遥测，也会在启动时下载、解析
   并执行两个大型模块。
3. 代码高亮入口静态导入 Shiki，即使首屏没有代码块也会把整套语法引擎带进启动依赖图。
4. 下载请求添加了 `request.setTimeout` 后又手动监听 `timeout`，同一个超时会触发两次
   `destroy`。

这四项都不改变用户可见功能，但直接减少了开发壳启动期的 CPU 抢占、渲染层模块解析量和
主进程重复回调。

## 2. 开发壳无响应的根因与处理

### 2.1 日志与实测

- 启动后主进程日志中，18 个插件开发服务器在 15s 后批量报
  `plugin dev server did not become ready within 15s`，只有 3 个插件成功就绪，
  其余在超时后被终止。
- 单独运行一个插件的开发服务器（`farsight`）在空闲机器上实测需要约 10–16s 才能完成
  模块图预热并发出 `ready`；4 个并发时更容易超过 15s。
- 渲染层在首屏加载期间同时出现 1.7s、2.3s 的长任务；通过调试端口连续读取页面状态时
  首次响应约 5s，DOM 节点仍在随启动阶段增长。

### 2.2 已实施改动

- `apps/desktop/src/main/main.ts`
  - 插件开发监视不再在 `appLifecycle.markReady()` 之后立即启动，改为在
    `rendererContentPaintPromise` 完成、首屏内容帧可见后再延迟 2s 启动，避免与渲染层
    首次加载抢占 CPU。
- `apps/desktop/src/main/plugins/plugin-dev-bootstrap.ts`
  - 启动批次并发从 4 降为 2，减少同时运行的 Vite 实例数量。
- `apps/desktop/src/main/plugins/plugin-dev-watch.ts`
  - 首次就绪超时从 15s 放宽到 45s，避免冷启动转换较慢时误判失败并反复清理/重启。
- 插件开发服务器模块图预热仍保持串行（曾尝试并行转换，实测会触发 Vite 依赖解析竞态，
  导致测试夹具中 `react/jsx-dev-runtime` 解析失败，已回退）。

### 2.3 效果与剩余风险

- 开发壳首屏加载期间不再同时启动插件 Vite 服务器，窗口可以先完成首屏绘制。
- 首屏完成后仍会启动当前租户的插件开发服务器；若本机核心数较少，后台转换仍会占用
  一定 CPU。需要安静环境时可按 `apps/desktop/README.md` 的说明把 `ASTRAVIA_PLUGIN_DEV`
  设为空字符串，仅使用已暂存的构建产物。

## 3. 渲染层启动依赖收敛

### 3.1 遥测 SDK 按需加载

- 文件：`apps/desktop/src/renderer/telemetry/error-monitoring.ts`
- 原来静态 `import * as Sentry from "@sentry/electron/renderer"`，即使
  `ASTRAVIA_SENTRY_ENABLED` 未开启也会解析整个 SDK。
- 现在只在启用 Sentry 时动态 `import()`；加载完成前的遥测上下文与最多 5 条 React
  错误会暂存，初始化完成后回放；未启用时模块完全不会进入初始加载链。
- 文件：`apps/desktop/src/renderer/telemetry/product-analytics.ts`
- 原来静态导入 `posthog-js`；现在仅在配置了 `ASTRAVIA_POSTHOG_KEY` 时动态加载，
  功能开关与会话 ID 查询在客户端尚未加载时返回缺省值。

### 3.2 Shiki 高亮器按需加载

- 文件：`packages/theme-ui/src/shared/shiki-highlighter.ts`
- 原来静态导入 `createHighlighter`，只要模块被引用就加载 Shiki。
- 现在在首次真正需要高亮时动态导入 `shiki`，保留原有的语言数量上限、空闲释放与
  并发队列行为；已有测试使用注入的 `create` 或 mock，行为不变。

## 4. 代码审查顺手修复

- `apps/desktop/src/main/downloads/download-service.ts`
  - 去掉手动 `request.on("timeout")` 与 `request.setTimeout(30000, ...)` 的重复监听，
    只保留一个超时销毁路径，避免同一请求重复 `destroy`。
- 审查其余本轮变更时核对了以下风险点，未发现需要改动的合同破坏：
  - 会话历史分页按回合边界切分，分页 prepend 去重且保留持久条目身份；
  - 独立模式活动标签 host 按 token/scope 登记，旧页面重渲或卸载不会抢占当前 host；
  - 文件预览标签的挂载计数与恢复逻辑放在按 store 隔离的 atom 中；
  - 插件注册表/系统插件目录/技能运行时缓存均在写入或插件变更时失效；
  - 插件的路径导入与媒体预览 URL 都经过既有文件系统授权边界和路径白名单检查。

## 5. 基准版本性能项盘点

对照既有性能清单与基准版本近期性能提交，逐项确认当前实现状态：

| 性能项 | 当前状态 | 核查位置 |
|---|---|---|
| 运行中指示器改为 100ms 步进动画，不再整窗满帧重绘 | 已落地 | `apps/desktop/src/renderer/shared/lib/live-animations.ts` |
| 窗口拖动/缩放期间降载与实心顶栏 | 已落地 | `window-resize.ts`、`styles.css` |
| 明暗主题切换过渡 | 已落地 | `shared/theme/apply.ts` |
| 蜂群推送结构共享 | 已落地 | `shared/lib/share-structure.ts`、`useLiveSwarmSessions.ts` |
| Shiki 语言缓存上限与空闲释放 | 已落地，本轮再补按需导入 | `shiki-highlighter.ts` |
| 活动面板标签 meta 不变不重渲 | 已落地 | `ActivityTabMetaHost.tsx` |
| 启动器首次打开只读最近会话，不扫整目录 | 已落地 | `desktop-session-search.ts`、`session-search-sources.ts`、`runtime-desktop` `describeSession` |
| Git 面板未跟踪文件超限回退目录折叠 | 已落地 | `packages/plugins/presets/git/src/git/run.ts` |
| 空闲内存回收、隐藏窗口释放、主进程按需加载 | 已落地 | `docs/performance/official-app-main-loop-lag-2027-01-01.md` 记录的五项修复 |
| 布局动画占位一次到位、面板独立滑动 | 已落地 | `packages/theme-ui/src/layout/resize-pin.ts`、`ActivityPanelView.tsx` |
| 隐藏/失焦窗口冻结无限动画 | 已落地 | `inactive-window-animations.ts` |
| 长上下文消息对象记忆化与工具参数校验缓存 | 已落地 | `message-memo.ts`、`utils/validation.ts` |

## 6. 验证记录

- `packages/theme-ui/src/shared/shiki-highlighter.test.ts`：5 项通过。
- `apps/desktop/src/main/plugins/plugin-dev-watch-lifecycle.test.ts`（含新增 45s 冷启动超时用例）、
  `plugin-dev-bootstrap.test.ts`、`error-monitoring.test.ts` 共 13 项通过。
- 主进程/预加载层变更测试（蜂群、技能缓存、系统插件目录、HuggingFace 源解析等）
  10 个文件 95 项通过。
- 渲染层核心变更测试（独立模式活动面板、标签切换、文件预览、文件树恢复、蜂群实时订阅、
  历史增量、浏览器/文件 atom）12 个文件 95 项通过。
- `bunx tsgo --noEmit -p apps/desktop/tsconfig.json` 通过。
- 变更文件 `bun run check:quick` 通过。
- 开发壳检查：确认 `astravia-dev` 数据目录（`~/.astravia-dev`）下页面加载了已有项目
  与会话列表；页面稳定后通过调试端口连续求值约 18–37ms，未复现持续无响应。
  当前开发机同时运行了其他并行窗口/构建任务，因此没有做受控的前后对比基准。

## 7. 后续建议

1. 主进程长时间运行后的内存增长仍建议用 heap snapshot 单独定位；
2. 插件开发服务器每个工程各起一份 Vite，长期可考虑共享依赖缓存或按需启动单个插件；
3. 渲染层首次加载仍受开发态模块数量影响，继续优先把非首屏重型依赖改为动态导入；
4. 超大旧会话的 Markdown 预览与历史映射建议在真实大文件数据上补一组可重复的启动基准。
