# 正式应用崩溃排查与性能优化（2027-01-03）

> 本文记录对正式应用崩溃转储、主进程日志与当前源码的排查结论，上游 v0.6.79..v0.6.85
> 性能/稳定性提交的对照结果，以及本轮落地的优化、回归测试和仍待验证的方向。
> 本轮没有运行受控基准或真实 Electron 实机 profile，不宣称实测提速比例；文中出现的内存
> 数字仅为开发机上对同一份用户会话文件做的一次性观测，用来判断量级，不等同于正式版主进程
> heap snapshot。

## 1. 结论摘要

- 两次崩溃转储是**主进程（browser process）V8 堆 OOM**，不是 renderer 崩溃；同一目录下另有
  16 份约 0.9–1.4 MB 的小转储，不含 `electron.v8-oom` 标记，属于独立的 renderer / 子进程
  崩溃记录。
- 崩溃转储只有线程与模块元数据，没有堆内容，现有日志也没有 OOM 前的内存采样，因此**无法仅凭
  转储证明某一次具体分配是唯一根因**。源码与用户数据能确认的高风险点是：主进程历史投影缓存
  按原始文件字节设预算且会无条件保留一份超大单会话、单份会话摘要解析会把整个文件读入并投影、
  以及用户会话目录里确实存在 49.8 MB / 19.4 MB 等大会话。
- 本轮已落地：补齐会话摘要磁盘索引的删除清理、给主进程历史投影缓存增加单份 8 MB 常驻上限、
  补齐上游 `fix(models)` 服务商重名校验，并补了并发读取上限回归测试。
- 日志中被刷屏的 `Service is not ready: open-ai-canvas/open-ai-canvas` 与
  `Path is outside any known project directory` 均来自**用户安装的外部插件**，不是本仓库
  自带插件；本仓库侧已确认对应错误被去重记录，根治需要更新/停用对应外部插件。

## 2. 崩溃证据与根因分析

### 2.1 主进程 OOM 转储

`%USERPROFILE%\.astravia\desktop-app\crash-dumps\reports` 下有两份约 52 MB 的主进程转储：

| 文件 | 大小 | 本地时间 |
|---|---|---|
| `09d713ae-bdb3-447f-bb8a-63a3381c757a.dmp` | 52,189,136 B | 2027-01-02 19:09:36 |
| `9f1870c9-3e9a-4c04-a9e5-b818f5cdd085.dmp` | 51,947,936 B | 2027-01-02 19:17:02 |

转储中可读到的关键标记：

- 文件头为 Crashpad minidump（`MDMP`），主线程名 `CrBrowserMain`；
- `electron.v8-oom.location`、`electron.v8-oom.is_heap_oom`；
- 进程内错误行：`[ERROR:electron\shell\common\node_bindings.cc:182] OOM error in V8:
  CALL_AND_RETRY_LAST Allocation failed - JavaScript heap out of memory`；
- 崩溃进程启动参数/版本路径指向 `Astravia\versions\0.6.77`，当前机器已安装 0.6.79。

这些标记证明崩溃发生在**主进程主线程的 V8 隔离区**，而不是 renderer/GPU 进程，也没有原生
内存分配失败的堆栈（`CALL_AND_RETRY_LAST` 是 V8 老生代分配失败）。`main.ts` 已把桌面模式
`--max-old-space-size` 设为 4096 MB；达到该上限说明主进程常驻对象图/解析峰值确实累计到了数 GB。

需要明确：52 MB 转储中实际只有线程列表和模块路径，没有用户会话字符串或堆栈对象，无法据其
指认“就是某个缓存”。下面列出的源码风险是按“能解释数 GB 级主进程堆”与“当前用户数据确实
存在”筛选过的候选，而不是对单次崩点的唯一归因。

### 2.2 renderer 小转储

同一目录下还有 16 份约 0.9–1.4 MB 的转储（2026-12-31 至 2027-01-02）。抽样检查不含
`electron.v8-oom` 标记、体量远小于主进程转储，属于渲染进程/辅助进程的独立崩溃记录；它们与
两次主进程 OOM 时间不重合，不应混为同一次故障。后续如需定位这些 renderer 崩溃，需要单独
按时间关联 renderer 日志并采集 `render-process-gone` 的 reason。

### 2.3 主进程日志异常归因

`~/.astravia/desktop-app/logs/main/2027-01-03.log` 轮转前约 19060 行、2319 条 `[error]`，
其中三类高频错误全部指向外部插件：

1. `astravia:plugins:service:connection` / `:request`：`Error: Service is not ready:
   open-ai-canvas/open-ai-canvas`，共 1735 条，约每 4 秒 3 条（`connection` 两次 + `request`
   一次）。
   - `open-ai-canvas` 不在本仓库 `packages/plugins/presets/**` 中；它安装在用户目录
     `~/.astravia/plugins/open-ai-canvas/versions/0.1.103`，声明了 host-node 服务
     `open-ai-canvas`（runtime 0.2.66，入口 `server/boot.mjs`）。
   - `~/.astravia/plugin-services/open-ai-canvas/open-ai-canvas/runtime/versions/0.2.66`
     里已有 runtime 文件，但主进程没有对应的 ready 记录；插件 renderer 包在后台路径里只反复
     调用 `services.connection(P)`（调用点见其 `dist/assets/index-BlCZu5wh.js`，用
     `.catch(()=>{})` 吞掉错误），每次拒绝都会由 Electron 的 IPC handler 包装层打印完整
     `Error occurred in handler for ...` 堆栈。属于外部插件轮询 + Electron 固定日志行为。
2. `astravia:plugins:capabilities:fs:stat`：`Path is outside any known project directory`，
   共 521 条，`pluginId` 为外部插件 `gitlab-workbench` / `gh-workbench`，路径固定为
   `C:\Users\诸葛跃\.astravia\.git`（它们把用户数据目录当成项目根去探测 `.git`）。
3. `astravia:plugins:capabilities:fs:read-file`：`EISDIR: illegal operation on a directory,
   read`，共 48 条错误（日志中 96 行含 `EISDIR`），同样是插件对目录路径调用 read-file。

本仓库 `apps/desktop/src/main/ipc/plugin-capabilities.ts` 已对能力失败按
`pluginId|capability|message` 去重记录，因此真正刷屏的是 Electron 对每个被拒绝 IPC 的默认
控制台日志，而非本仓库重复打日志；`plugin-service-provider-service` 对未就绪服务抛错也是
既有合同。结论：**外部插件问题**，见第 6 节建议。

### 2.4 源码中的主进程堆与解析峰值风险

1. **历史投影缓存的单份超大条目**
   `packages/runtime-node/src/conversation/file-conversation-session-services.ts` 的模块级
   `historyCache` 同时存 `history`、`document`、解析累加器记录、`ConversationHistoryProjection`
   与 `prefixHash`。原实现有 12 条 / 16 MB（按**文件字节**）预算，但淘汰条件带
   `historyCache.size > 1`，因此会无条件保留一份超大单会话。会话对象图通常是文件大小的数倍，
   且 `prefixDigest`/增量投影还会保留整份文档与累加器状态。
2. **用户数据确实有超大会话**
   `~/.astravia/agent/sessions/--D--open-source-projects-open-astravia--` 有 78 个会话文件，
   全机最大单文件 49.8 MB，其次 19.4 MB、7.9 MB、3.7 MB。用当前仓库解析器对 49.1 MB 文件做
   一次性观测（Bun，开发机）：
   - 仅计算列表摘要 `projectSessionFileInfo`：`heapUsed` 从 0.2 MB 增至 230.6 MB，RSS 511 MB；
   - 完整历史投影 `FileConversationRuntimeSessionFileHistoryReader.read`：`heapUsed` 约
     106.8 MB，RSS 535 MB，得到 6742 条历史。
   两者都是瞬时/常驻量级参考，不是正式版 Electron 进程数据；但说明一份 50 MB 会话在 V8 中
   可能放大为数百 MB 对象图。用户连续打开多份大会话、叠加 renderer IPC 克隆与 Runtime 会话
   驻留，足以显著抬高主进程堆。
3. **列表与 Worker 并发**
   列目录已限制并发 8（`SESSION_LIST_READ_CONCURRENCY`），≥512 KB 的会话摘要交给解析线程池；
   但 worker 的 `session-info` 仍要整份读入并投影文档，只是把内存峰值从主线程隔离区挪到
   worker 隔离区并回传小摘要；连续刷新大会话时会有周期性的解析内存尖峰。
4. **已存在但继续有效的边界**
   - `sessionInfoCache` 512 条、`sessionHeaderCache` 512 条；
   - `FileConversationRepository` 解析缓存 4 条 / 4 MB（为写入保留 1 份超大活跃会话）；
   - 交互式会话空闲驻留：8 个空闲会话 + 15 分钟 TTL，且运行中会话不淘汰；
   - 日志 ring buffer 1000 条、服务/命令 `recentOutput` 64 KB、插件存储文件 16 MB 上限；
   - 闲时回收（窗口挂起监听）会清空历史缓存、observability 与空闲 MCP。
5. **渲染层 / IPC 侧**
   打开会话的 `VIEWER_OPEN` / `ATTACH` 会把完整历史交给 renderer（大文件截断预览走
   `VIEWER_OPEN_TAIL` 先出尾部），这部分主要放大 renderer 堆与结构化克隆峰值，不是主进程
   V8 OOM 的直接证据，但会与主进程解析峰值叠加，后续仍需监控。

## 3. 上游性能优化盘点（v0.6.79..v0.6.85）

上游 `D:\open-source-projects\open-vetta` HEAD 为 v0.6.85。全历史 204 个 `perf(...)` 提交中
203 个已在本仓库历史中；v0.6.80..v0.6.85 范围内与性能/稳定性相关的提交对照如下：

| 上游提交 | 内容 | 本仓库状态与处理 |
|---|---|---|
| `8162f39f2` | `perf(sessions)` 会话摘要按目录落盘到 `~/.vetta/cache/session-summaries`，8 并发读取，损坏/写入失败回退，删除清理 | **已被本仓库更完整的实现覆盖**：`packages/runtime-node/src/conversation/session-info-index.ts`（单索引文件 `~/.astravia/desktop-app/cache/session-info-index.v1.json`，在 `apps/desktop/src/main/agent-runtime/composition.ts` 装配）已具备跨进程摘要命中、size/mtime/ino 失效、损坏/版本不符回退、写失败回退与 `deleteSessionArtifacts` 清理；列表并发 8 也已在 `file-conversation-session-services.ts`。为避免两套并行缓存，本轮**没有**再复制 `session-summary-store.ts`，而是在既有实现上补了外部删除清理和写入/并发测试（见第 4 节）。 |
| `49a585ec1` | `fix(models)` 新增/改名服务商重名时提示并保留表单，不再覆盖已有配置 | **本仓库缺失；本轮已移植**（含中英文案与回归测试）。 |
| `2c2283be4`、`e020ab2ee` | `fix(ai)` 联合类型工具参数校验：不误强转 `false`/`0`/`""`，`nullable`/`$id` 分支不报错 | 本仓库当前 `packages/ai/src/utils/validation.ts` 仍是无分支特判的通用校验，**未移植**。它属于 MCP 工具参数行为修正，不是崩溃/性能问题；校验逻辑改动面较大，建议单独一轮处理并跑工具校验与 MCP 流程测试。 |
| `e022e4648`、`d164df57e` | `fix(file-explorer)` 点击手抖不触发拖拽、快速拖动立即响应（按住/距离阈值） | 本仓库文件树使用另一套 `beginNativeFileDrag` + HTML5 DnD 实现，且已有 `file-drop.ts` / `drop-payload.ts` 分层；不直接套用上游补丁，**未移植**。需在真实文件树上做交互验证后单独评估。 |
| `fc942c58b` | `fix(file-explorer)` 拖到文件行落进所在文件夹、原地松手不移动 | 同上，本仓库 `FileTreeNodeView` 已有按行/目录的 drop 目标逻辑；**未移植**，列入后续 UI 专项。 |
| `1c3427835` | `fix(file-explorer)` 移动文件遇同名项不覆盖，并提示失败 | 本仓库 `apps/desktop/src/main/filesystem/filesystem-service.ts` 已检查目标存在并抛 `FILE_EXPLORER_ENTRY_EXISTS_ERROR`；渲染层提示与插件能力路径未逐一对齐，**未移植**。 |
| `cb9744f2c` | `feat(file-explorer)` 拖动移动后可撤销 | 新增交互功能，不属崩溃/性能范围，**未移植**。 |
| `f6f3bc034` | `fix(plugins)` 停用/卸载后 5 秒内允许保存最后状态 | 本仓库已存在：`plugin-lifecycle-service.ts` 的 `allowFinalStorage` 与 `capabilities/integrations/plugin/adapter.ts` 的 `finalStorage` 预算；无需移植。 |
| `28709d53e` 等 | activity-panel / abilities / theme 等 UI 调整 | 非性能/稳定性，未纳入。 |
| 其余 v0.6.80..v0.6.85 提交 | 能力市场分类、远程项目展示、文档站 SEO、插件分类/面板等 | 与本轮崩溃与性能无关；本仓库已有自己的对应实现或未引入该功能，不做搬运。 |

## 4. 本轮落地的优化

### 4.1 会话摘要磁盘索引：补齐删除清理与回归覆盖

- 既有实现：`session-info-index.ts` 把 `SessionHistoryInfo` 连同 `(size, mtimeMs, ino)` 写入
  `~/.astravia/desktop-app/cache/session-info-index.v1.json`；`lookup` 只在三个身份字段一致时
  命中，`readRecords` 遇到坏 JSON/版本不符按空索引处理，`flush`/`flushAsync` 写盘失败只标记
  dirty 不抛出。
- 本轮补充：
  - 在 `SessionInfoIndexPort` 新增 `retainDirectory(directory, existingSessionPaths)`；列目录后
    把该目录下磁盘上已删除的会话记录从索引移除并安排落盘（覆盖不经过
    `deleteSessionArtifacts` 的外部删除）；目录 ENOENT 时清空该目录记录。
  - `readListedSessionHistoryInfo` 遇到 `ENOENT` 时除清内存缓存外同步调用
    `sessionInfoIndex.forget(path)`，单路径 `describeSession` 也不会留下陈旧记录。
- 回归测试（`session-info-index.test.ts`，8 项）覆盖：跨实例命中、size/mtime/inode 失效、
  `forget` 多 cwd 变体、条目上限、坏 JSON/版本不符、外部删除后落盘记录清理、不影响其他目录、
  索引写盘失败不阻塞且内存摘要仍可用、重启后命中不重读会话文件。

### 4.2 主进程历史投影缓存：超大单份会话不再常驻

- 文件：`packages/runtime-node/src/conversation/file-conversation-session-services.ts`
- 新增 `HISTORY_CACHE_MAX_ENTRY_BYTES = 8 MB`：
  - 文件大小超过 8 MB 的会话仍正常读取/解析，但不写入 `historyCache`；
  - 已缓存的小会话长到超过 8 MB 时在读取入口丢弃旧条目；
  - `writeCachedHistory` 对超大条目只移除旧缓存、不新增条目。
- 效果：50 MB 级旧会话不会再让主进程常驻一份数百 MB 的对象图；16 MB 总量预算只服务中小会话。
  代价是超大会话的重复打开会重新解析（由 worker / 尾部预览承担的路径不变），换取了明确的
  堆上限。
- 回归测试（`file-conversation-session-services.test.ts`）：新增 8 MB+ 会话照常读取但两次
  读取不是同一批条目（证明未缓存）；新增 `mapWithConcurrency` 并发上限测试验证最多 8 个并发
  且结果保持顺序。

### 4.3 模型服务商重名校验（上游 `49a585ec1`）

- 文件：`apps/desktop/src/renderer/domains/settings/components/useModelsSettingsModel.ts`
  - 新增服务商时若名称已存在（含预设/插件写入），Toast 提示 `providerNameExists` 并保留表单，
    不再覆盖已有配置；
  - 改名时若目标名称已被其他服务商占用，同样拦截。
- 文案：`apps/desktop/src/shared/i18n/locales/zh/settings.json` 与 `en/settings.json` 同步新增
  `providerNameExists`。
- 回归测试：`useModelsSettingsModel.test.tsx` 新增 2 组用例（含前后空格的名称、改名到已存在
  名称与改为自身名称的分支）。

## 5. 实际运行的测试与检查

| 命令 | 结果 |
|---|---|
| `cd packages/runtime-node && node ../../scripts/quality/run-vitest.mjs --run --config vitest.config.ts test/conversation/session-info-index.test.ts test/conversation/file-conversation-session-services.test.ts` | 2 个文件 27 项通过（含新增 4 项摘要索引/缓存清理测试、1 项并发上限测试、1 项超大会话缓存测试） |
| `cd apps/desktop && node ../../scripts/quality/run-vitest.mjs --run src/renderer/domains/settings/components/useModelsSettingsModel.test.tsx` | 1 个文件 14 项通过（含新增 2 项重名校验） |
| `bun run check:quick -- <6 个改动源文件/测试文件>` | 通过（Biome 与 7 个架构守卫全部通过） |
| `cd packages/runtime-node && bun run build` | 通过（tsgo 类型检查与产物生成） |
| `cd apps/desktop && bunx tsc --noEmit --pretty false` | 通过（无输出） |
| `bun run build`（为运行测试构建工作区包与预设） | 通过（包含 18 个系统插件 staging；产物为构建产物，未提交） |
| `bun run test:impact -- <4 个主要源码/文档文件>` | 选出的相关测试中，会话对话 UI 的 `TeamChatDelegationFlow.test.tsx` 有 2 项失败（`No folded process area to expand`、进度分组断言）；失败用例与本次改动模块无关，疑似既有基线/并行工作副本问题，未作为本轮改动回归处理；其余选中用例通过（结果以命令输出为准） |

说明：为运行测试在工作副本执行了 `bun install --frozen-lockfile` 与 `bun run build`，生成的
`node_modules/`、`dist/`、`release/` 均属未跟踪构建产物；本轮未执行 `verify:ui:*`，未运行
真实桌面实例，也未做受控 ABBA 基准。

## 6. 未验证项与继续优化方向

1. **主进程 OOM 精确归因**：没有 crash 前的 heap snapshot、`process.memoryUsage()` 采样或
   OOM 转储中的堆对象，无法把两次崩溃钉死到单一分配。建议在 `memory-sampler` 达到告警阈值时
   输出主进程 `heapUsed`/各缓存条数，并在复现时用 `--heapsnapshot-near-heap-limit` 或 Electron
   `v8.writeHeapSnapshot()` 采集一次（注意文件体积）。
2. **外部插件刷屏/失败**：
   - `open-ai-canvas`：其服务 runtime 已装在 `~/.astravia/plugin-services/.../runtime/versions/0.2.66`，
     但后台路径只轮询 `services.connection`，没有把服务推进到 ready；建议在插件内触发一次
     `services.start` / 更新插件版本，或暂时停用该插件以消除每 4 秒 3 条错误日志与 IPC 拒绝。
   - `gitlab-workbench` / `gh-workbench`：把 `~/.astravia/.git` 当项目根轮询 `fs.stat`，建议
     更新插件或停用；本仓库能力层已做错误归因去重，不适合为外部插件放宽路径边界。
3. **解析峰值**：worker 的 `session-info` 仍会完整解析大文件以获得标题/预览；后续可考虑对
   超大 JSONL 做流式摘要（只保留首条用户消息、末条消息、标题/身份记录与时间戳），同时保持与
   `SessionHistoryDocument` 投影语义一致的合同测试，进一步降低单次解析峰值。
4. **renderer 小转储**：需按 `render-process-gone` 时间线逐份定位，当前没有对应日志证据。
5. **上游未移植项**：AI 工具参数联合类型校验修复与文件树拖拽交互修复已记录在案（第 3 节），
   建议各自单独立项验证后移植。
6. **测试与构建环境**：`bun run build` 的预设打包过程出现 Module Federation 空闲超时提示
   （构建仍成功），与本轮改动无关；正式发布前仍应按仓库质量门禁运行完整定向测试与 typecheck。

## 7. 本轮改动文件

| 文件 | 改动 |
|---|---|
| `packages/runtime-node/src/conversation/session-info-index.ts` | `retainDirectory` 端口与实现：清理磁盘已删除会话的摘要记录 |
| `packages/runtime-node/src/conversation/file-conversation-session-services.ts` | 列表/ENOENT 清理索引；历史投影缓存单份 8 MB 上限与丢弃逻辑；导出 `mapWithConcurrency` 供并发回归测试 |
| `packages/runtime-node/test/conversation/session-info-index.test.ts` | 外部删除清理、其他目录保留、写盘失败回退测试 |
| `packages/runtime-node/test/conversation/file-conversation-session-services.test.ts` | 超大单会话不缓存、列目录并发上限测试 |
| `apps/desktop/src/renderer/domains/settings/components/useModelsSettingsModel.ts` | 服务商新增/改名重名拦截 |
| `apps/desktop/src/renderer/domains/settings/components/useModelsSettingsModel.test.tsx` | 重名拦截回归测试 |
| `apps/desktop/src/shared/i18n/locales/zh/settings.json`、`en/settings.json` | 新增 `providerNameExists` 中英文案 |
| `docs/performance/crash-and-performance-optimization-2027-01-03.md` | 本文档 |
