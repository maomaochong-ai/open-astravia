# 0.6.43 对齐缺口与 0.6.44 卡顿取证（研究结论）

> 结论文件。全部结论标注证据来源；`Observed` 为实跑/实读所得，`Inferred` 为从证据推出，`Assumed` 为无证据假设。
> 取证对象：本地 `D:\open-source-projects\open-astravia`（HEAD `138ba2e89`，版本 0.6.44）、上游 `D:\open-source-projects\open-vetta`（`v0.6.42` / `v0.6.43`）、
> 用户提供的诊断包 `C:\Users\诸葛跃\Desktop\0.6.44版本卡顿`（`ring-buffer.ndjson` 1000 条、`main loop profile` 34 条、`memory.json` 64 个采样、`startup.json`）。

---

## 一、事实基线

| 事实 | 证据 |
| --- | --- |
| 本地版本 0.6.44，HEAD 已包含「对齐上游」类提交（`69bdf22f5` 等） | `apps/desktop/package.json` `version: 0.6.44`（Observed） |
| 上游 0.6.42→0.6.43 共 144 个提交、约 402 个文件（含文档） | `git log --oneline v0.6.41..v0.6.43`（Observed） |
| 两仓库**不共享 git 历史**（对象互不可见），只能按文件树与源码语义比对 | `git cat-file -t 138ba2e89` 在上游报 `Not a valid object name`（Observed） |
| 工作区已有另一会话的 82 个改动文件 + 约 30 个未跟踪文件（ADR-0204~0210、ComposerPluginButton、tool-disclosure、prompt-optimize、git 审阅快照等） | `git status --short`（Observed） |
| 这些改动的定向测试是绿的 | `bun run test:impact -- packages/coding-agent/src/tool-policy/tool-disclosure.ts packages/runtime-mcp/src/tools/mcp-runtime-tool.ts` → 30 文件/141 测试、6 文件/44 测试全通过（Observed） |

---

## 二、0.6.43 能力对齐矩阵

上游发布说明列出的能力逐项核对本地源码（Observed，除标注外）：

| # | 上游能力 | 本地状态 | 证据 |
| --- | --- | --- | --- |
| 1 | 按需加载工具（只带核心工具 + 一行索引） | **部分** | 已有 `packages/coding-agent/src/tool-policy/tool-disclosure.ts`、`model-call-frame-composer.ts:277` 接入、设置开关 `settings.json` `agentSettings.deferredTools` |
| 2 | 已加载工具随会话持久化 | **缺失** | `capability-session-assembly.ts:297` 只接 `mcpController.readActivatedToolNames()`，非 MCP 工具无持久化集合 |
| 3 | 调用未加载工具时自动加载并提示重试 | **缺失** | 全仓无 `loadedTools` / `markToolLoaded` 类实现 |
| 4 | 调用技能时自动加载其插件工具 | **缺失** | `tool-disclosure.ts` 只有 78 行，无技能激活分支 |
| 5 | 工具检索卡片显示加载了哪些工具 | **缺失** | 桌面端 `blocks/` 下无 `tool_search` 卡片解析 |
| 6 | read 直接读 PDF（文本层 / 扫描页按图 / 拒图回退 OCR） | **缺失** | 无 `packages/runtime-node/src/coding/tools/read/pdf-read.ts`；`read-tool.ts` 无 pdf 分支 |
| 7 | 下线四个旧文档工具与 Office→PDF | **未下线** | `extract-text-from-pdf-tool.ts`、`render-pdf-page-tool.ts`、`doc-to-pdf-tool.ts` 仍在，且仍在工具声明中 |
| 8 | 开会话不等 MCP：stdio 首次调用才启动 | **缺失** | `packages/runtime-mcp/src` 无 `catalog-cache.ts` / idle 状态 / 惰性 client |
| 9 | 团队名册只列工具名（省 ~92%） | **缺失** | `apps/desktop/src/main/agent-teams/team-turn-coordinator.ts:762` 仍传 `summary: tool.description` |
| 10 | 团队任务工具只回决策字段（省 ~61%） | **缺失** | `packages/agent-team/src/task-runtime-tools.ts:80/121` 仍 `JSON.stringify(task)` 全量序列化 |
| 11 | 团队选模型菜单与普通会话同款 | **缺失** | `TeamModelSelector.tsx` 仍用 `InlineModelPicker` + `ModelConfigurationPopover`；上游已改 `ModelSelectorView` |
| 12 | 沙箱权限收进菜单底栏 | 已有 | `ModelMenuFooterContext` 已存在并被团队输入栏消费 |
| 13 | 输入框插件按钮（含团队会话） | 已实现（未提交） | 未跟踪 `ComposerPluginButton.tsx`、`ComposerPluginActions.tsx`、`pluginComposerButtonsAtom` |
| 14 | 上下文构成 / Token 用量 / 问答批注改为全窗舞台 | **缺失** | 三个组件内无 `StageDialogContent`；上游 v0.6.43 同名文件均使用 `StageDialogContent` |
| 15 | 悬停提示统一气泡 + 指针可移入 + `PopoverBubbleContent` 转发给插件 | **缺失** | 全仓无 `PopoverBubbleContent`；`plugin-protocol.ts` 未转发 |
| 16 | 图表渲染移出内置插件，改能力市场分发 | **未下线** | `packages/plugins/presets/chart-renderer` 仍为内置预设 |
| 17 | 下线插件工作台 + 输入栏「制作插件」开关 | **未下线** | `packages/plugins/presets/plugin-workbench` 仍在 |
| 18 | 新增内置技能 `plugin-dev`，install-ability 指向它 | **缺失** | `packages/skill-presets` 只有 create-skill / install-ability / publish-ability / test |
| 19 | 优化提示词默认参考当前对话 | 已实现 | `packages/plugins/presets/prompt-optimize`（未跟踪） |
| 20 | MCP 工具参数保真（description / default / null / required） | 已实现（未提交） | `mcp-runtime-tool.ts` 的 `MCP_ANNOTATION_KEYWORDS`（+131 行改动） |
| 21 | 非 Git 项目的本轮审阅快照 | 已实现（未跟踪） | `packages/plugins/presets/git/src/review/{collect-snapshot,fs-snapshot}.ts` |
| 22 | 自动压缩改为后台生成 + 复用提示词缓存前缀 | **缺失** | `compaction.ts` 无 `createInConversationSummaryRequest` / `sideRequest`；`automatic-compaction-strategy.ts` 无旁路请求 |
| 23 | 压缩后默认只保留最近一步原文 | **缺失** | 全仓无对应默认值/分支 |
| 24 | PreCompact/PostCompact 钩子 60s 限时 | 已实现（未跟踪） | `packages/coding-agent/src/compaction/runtime/compaction-hook-limit.ts` |

结论：0.6.43 的**基础设施类**改动（插件按钮、舞台基础件 `StageChoiceCard`、MCP 保真、Git 快照、prompt-optimize、钩子限时）已在工作区落地；
**模型成本类**（1~5、9、10、22、23）与**产品下线类**（7、16、17、18）几乎全缺；**舞台化改版**（14、15）全缺。

---

## 三、token 优化专项（用户明确要求不遗漏）

上游给出的实测数字与本地的实际缺口（Observed 源码 + 上游提交说明）：

| 项 | 上游收益 | 本地缺口的具体代码 |
| --- | --- | --- |
| 名册只列工具名 | 四人团队 leader 查名册省 ~92% | `team-turn-coordinator.ts:762` 传 `summary: tool.description`，每个成员每个工具都带完整 description |
| 任务工具只回决策字段 | 委派一次省 ~89%，轮询回放省 ~61% | `task-runtime-tools.ts:80/121` 直接 `JSON.stringify(task/result)`，含 participant uuid、时间戳、三次重复的长 taskId、回显 objective |
| 非核心工具按需加载 | 带子代理会话每请求省 ~2k token | 只有「切开 + 索引」这一半；缺持久化、缺自动加载、缺技能联动，实际节省会被「模型看不到工具→反复 tool_search」抵消 |
| 压缩摘要复用前缀缓存 | 长对话每次压缩重新处理十几万 token → 复用已缓存前缀 | `compaction.ts` 仍走「整段历史序列化成新提示」；本地只有 `prefire.ts`（提前预热），不复用前缀 |
| 压缩后只保留最近一步原文 | 压缩后上下文更小 | 无对应实现 |

> 注：本地 `docs/dev/version-0.6.42-alignment-review.md` 第 153/155 行已把「按需加载工具」「懒启动 MCP」标为部分/缺失，本文件用源码复核确认这两项至今未补齐（Observed）。

---

## 四、0.6.44 卡顿证据链（诊断包实测）

### 4.1 主进程被同步工作按住

`ring-buffer.ndjson` 的 `main loop blocked` 聚合记录（10s 窗口）共 **159 条**：

- 单窗口最大阻塞：平均 **905 ms**，中位段集中 400–700 ms，**最坏 9923 ms**（`2026-12-08T00:22:33.904+08:00`）
- 全部窗口的最大阻塞之和：**143.8 s**（同一小时会话内）

阶段分布（计数）：`unlabeled 400`、`viewer-open-tail-read 24`、`ipc:list-sessions 19`、`session-get-history-since 6`、`ipc:list-running-cwds 1`。

即 **~89% 的阻塞没有标签**，只能靠 CPU 采样定位——`main loop profile` 34 条正好给出了热点（见 4.3）。

### 4.2 启动与首屏

`startup.json`：`boot-frame-visible 1721ms` → `content-frame-visible 4143ms`，**内容帧比启动帧晚 2422 ms**（标记 `slow: true`）。
对应「切换会话 / 打开预览要等好几秒才有内容」。

### 4.3 CPU 采样热点（`main loop profile`，1ms 采样）

```
702ms/3s 窗口：buildContextCompositionReport ← prepared ← (anonymous)
              estimateModelMessageRequestBytes ← applyImageRequestWatermarks ← applyImageBudget ← finalize
              whichSync ← statSync            ← spawn
603ms/3s 窗口：statSync ← statSync ← (sync main)
              readAgentSettingsDocument ← existsSync
              runPluginCommand ← ChildProcess.spawn
```

### 4.4 内存

`memory.json`（64 个采样，间隔 30s）：总工作集 **4304–6021 MB，平均 5239 MB，峰值 7437 MB**；主进程 heap 262–508 MB。
其中一个 **Tab 渲染进程长期占 2681 MB**（峰值 2700 MB），另有 Tab 峰值 1762 MB。
对应「Windows 弹出『Astravia 无响应』、窗口变灰拖不动」：主进程在 5 GB 总占用下做同步 JSON/stat，事件循环被反复按死。

### 4.5 插件层放大项（实际日志）

- **628 条** `CapabilityError: EISDIR`，全部来自 `astravia:plugins:capabilities:fs:read-file`，分布在整个 56 分钟（高频段 4 次/秒）。某个插件把目录当文件反复读，每次都要过一遍主进程能力注册表。（Observed）
- **插件钩子超时 3s**：`mahua-writing-team` 的 `PreToolUse` / `PostToolUse`、`astravia-ui-design` 的 `UserPromptSubmit` 多次 `Plugin Hook timed out after 3000ms`，默认值见 `apps/desktop/src/main/plugins/coding-agent-hook-adapter.ts:20`（`DEFAULT_TIMEOUT_MS = 3_000`）。`UserPromptSubmit` 超时直接推迟「追问后开始出字」。（Observed）
- `glab (ENOENT)` 命令启动失败 6 次——`runPluginCommand` 每次 `spawn` 都进采样热点。（Observed）

---

## 五、同步热点定位（按修复收益排序）

| # | 位置 | 问题 | 证据 |
| --- | --- | --- | --- |
| P1 | `packages/runtime-core/src/kernel/context-composition-lifecycle.ts:44-60` + `section-inputs.ts:47` `stableJsonStringify` | 每次模型调用前，把**全部历史消息**逐个 `sortJsonValue`（递归重建对象 + `localeCompare` 排序）+ `JSON.stringify`，构建上下文构成报告；`findCurrentInputIndex`（同文件 184-191）再对每条消息做一次全量序列化比对 | `main loop profile` 首位热点 |
| P2 | `packages/coding-agent/src/model-context/image-budget.ts:44-70` | `estimateModelMessageRequestBytes` 对整个消息数组做序列化估算，且删图循环里**每删一张重算一次**（O(n²)） | `main loop profile` 第二热点 |
| P3 | `apps/desktop/src/main/ipc/session.ts:1294-1298` | `GET_HISTORY_SINCE` 先 `runtime.getFullHistory(sessionId)` 再做 delta；流式输出期间被高频轮询 | 阶段 `session-get-history-since` ×6，采样含 `readSessionState` |
| P4 | `apps/desktop/src/main/ipc/session.ts:1076-1080` | `LIST_SESSIONS` 每次都 `listSessionHistory(cwd)`；20 MB 会话全量投影约 2 s | 阶段 ×19；另一会话已加 `session-info-index.ts` 跨进程缓存（未提交） |
| P5 | `apps/desktop/src/main/ipc/session.ts:1938-1942` | 预览首屏同步 `readSessionHistoryTail` | 阶段 `viewer-open-tail-read` ×24 |
| P6 | `apps/desktop/src/main/plugins/coding-agent-hook-adapter.ts:20/107` | 钩子默认 3s，串行 await，无并发上限；插件卡住即拖住整轮 | 日志钩子超时 |
| P7 | 插件 `fs:read-file` EISDIR | 无失败缓存，目录被反复读取，628 次错误全量进主进程注册表 | 日志 |

> 说明：P1/P2 是「追问后很久才开始出字」「已显示内容被重新排版」的直接解释——它们都发生在**请求发出之前**的主进程，占满事件循环后，渲染进程的 IPC（含流式增量、输入回显）排队。（Inferred，链路见 4.3 采样栈）

---

## 六、其他会话改动的体检

- 已跑定向测试的五个点全绿（见第一节）。
- 发现的一处**产品语义变化需确认**：`file-preview-atoms.ts` 把「打开预览拉宽面板」从写全局 `activityPanelWidthAtom` 改为按标签的临时宽度 `setActivityTabTransientWidthAtom`。这修掉了「点一下文件就把用户拖出的宽度覆盖」的 bug，但 `openActivityTab` 走插件路径时是否仍按 `max` 拉宽，需要接口侧确认（Inferred，未跑 UI）。
- `useActivityPanelModel.ts` 删了 40 行，需确认删掉的是已废弃的宽度逻辑而非仍有调用方的分支（未验证，建议 `test:impact` 覆盖）。
- `docs/dev/version-0.6.42-alignment-review.md` 里「已对齐」的两条（团队名册、任务字段）与源码不符——该文件写于名册/任务精简之前，需要随本次改动修正，否则后续会话会据此误判（Observed）。

---

## 七、建议顺序与反证条件

1. **P1/P2 主进程同步热点**（改动集中、收益可测）。反证：改后同一会话 `main loop blocked` 单窗口最大阻塞中位数应显著下降；若不变，说明阻塞来自渲染进程，需转向 renderer longtask 采样。
2. **token 优化四项**（名册、任务字段、按需加载闭环、压缩前缀复用）。反证：名册改后 `team_list_members` 单次输出字符数应下降 ≥80%；若下降但会话成本不变，说明另有更大来源。
3. **P3~P5 会话读写路径**。
4. **0.6.43 产品下线类**（文档工具、图表插件、插件工作台、plugin-dev）——影响用户在售功能，需要产品口径确认。
5. **舞台化与 Tooltip/Popover 转发**——纯 UI，最后做，风险最低但工作量最大。

未验证项：桌面真实运行下的渲染层 longtask（诊断包不含 renderer 性能条目）、UI 视觉结果、`ActivityPanel` 宽度改动的插件路径行为。
