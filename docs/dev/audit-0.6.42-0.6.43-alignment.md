# 0.6.42 / 0.6.43 对齐审计（审计员复核）

> 复核对象：当前 `dev` 工作区未提交改动（82 个修改文件 + 31 个新增文件）。
> 结论：**未达到「完全对齐」，需返工**。通过项与阻塞项分列，附证据。

## 一、已验证通过（Observed）

- `check:quick`（新核心文件）通过；Biome + 8 项守卫全绿。
- 定向测试全绿：tool-disclosure(9)、model-call-frame(13)、mcp-runtime-tool(19，含新增隐式对象 null 用例)、
  session-info-index(5)、compaction-hook-limit(3)、unlisted-tools(4)、StageChoiceCard/Dialog、
  ComposerPluginButton、git fsSnapshot(13)/turnReviewSnapshot(7)、mcp-tool-input-flow(4)。
- 桌面渲染层用 `test:impact`（正确 project config）复跑：31/31 通过。裸 vitest runner 的失败是别名/cleanup
  未加载导致的误报，非代码缺陷。
- 类型检查：根 `tsgo --noEmit` 通过；`apps/docs-site` 通过；清掉 `node_modules/.desktop-check.tsbuildinfo`
  后全量 `tsc -p apps/desktop` 退出码 0。**首次 `check:types` 报的 image-budget.ts 两处 TS2322 是
  stale 增量缓存误报**，非真实缺陷；建议 CI 前置清缓存或改用非增量校验。

## 二、阻塞项（按严重度）

### P0-1　v0.6.43 两项能力未实现，却已落 ADR 当成「决策已定」
- `docs/adr/0209-read-pdf-text-image-ocr-fallback.md`：状态「已接受（决策于 2026-12-07）。实现分三段，
  **第一段尚未开工**」。全仓无 PDF 解析依赖，`read` 工具无 PDF 分支。
- `docs/adr/0210-mcp-lazy-server-start.md`：同样「第一段尚未开工」。`supervisor.reconcileToEffectiveConfig`
  仍对每个非 disabled 服务器无条件 `startServer` 并等待握手，开会话/重载仍等 stdio 冷启动。
- 影响：用户要求「完全对齐上游功能」+「token 优化不要遗漏」。这两项是 0.6.43 的核心能力，属缺失。

### P0-2　按需加载工具只是薄近似，未对齐上游
- `packages/coding-agent/src/tool-policy/tool-disclosure.ts` 仅按 `mcp_` / `plugin_` 前缀延后；
  内置扩展工具全部始终下发。上游按来源白名单（`always-loaded-tools.ts`）只常驻少数核心工具。
- 缺上游四项：激活账本随会话持久化（`d4012f37c`）、调用未加载工具自动加载并提示重试（`af98f9165`）、
  `invoke_skill` 自动加载其插件工具（`ce655fa07`）、`tool_search` 真正加载工具。
- 当前 `readLoadedToolNames`（`session-initialization/transaction.ts`）只读 MCP 激活名，插件延后工具永远
  升不回完整 schema：模型能按名调用但看不到参数。属正确性/体验缺口。

### P0-3　0.6.44 卡顿根因未解决
用户导出包（`0.6.44版本卡顿`）证据：
- `startup.json`：`content-frame-visible` sincePrevious **2422ms**，标记 slow。
- `ring-buffer.ndjson` / 主日志：`main loop blocked` 反复出现，**maxMs 400–1288ms**，多数 `phases: unlabeled`；
  storm 触发的 CPU profile 直指主线程同步/CPU 工作：
  - `spawnSync ← runPathLookup`（路径探测）
  - `JSON.parse parseAny / _parseJSON2`（team-ownership-backfill，2624ms 窗口占 18%）
  - `statSync / existsSync` 风暴（`snapshotDirectory`、`readAgentSettingsDocument`）
  - `buildContextCompositionReport` + `estimateModelMessageRequestBytes`（O(消息数)，每次模型调用重算）
  - `viewer-open-tail-read` 同步读文件尾部
- 现有改动（session-info-index、idle route prefetch、file-preview atoms、image-budget O(n)）只治
  重启重读/面板/图片预算，**不覆盖打字延迟、流式卡顿、窗口无响应**。需：主线程去同步 fs / 去 spawnSync /
  缓存上下文明细 / 会话文件解析移出主线程。

### P1　版本与发布说明错位（已修复）
新说明写在 `.github/release-notes/v0.6.45.md`，但 `apps/desktop/package.json` 仍 `0.6.44`，且 `v0.6.44`
已 tag/发布。`release-notes --check` 只看当前版本号，故「假绿」。版本号与 `bun.lock` 已推进到 `0.6.45`。

### P2（已修复）
`omitNullOptionalProperties` 只在 `schema.type === "object"` / `"array"` 时递归，隐式对象（省略 type）
与隐式数组的 null 可选参数漏剔。已改为按 `properties` / `items` 存在与否判断，并补回归测试
`隐式对象的可选 null 参数同样被去掉`（mcp-runtime-tool.test.ts，19 项通过）。

## 三、残余风险 / 未覆盖
- 非 Git 目录的轮次审阅已改为影子仓库（ADR-0211）：超大文件、嵌套仓库、目录被停用、重启与
  存储清理后的重建都有集成测试；未验证的是权限拒绝（读不了的目录）与取样期间的外部并发写入。
- 按需加载默认关闭（`experimental.deferredTools`），升级后行为不变；但插件工具延后后无激活来源的问题
  需在补齐 P0-2 时一并解决。
- 未运行 `verify:ui:*`（用户未授权实机验证）；未启动开发壳（由主控/开发员执行）。
