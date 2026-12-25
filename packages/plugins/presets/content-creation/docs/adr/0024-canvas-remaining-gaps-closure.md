# 0024 画布剩余差距闭环：Stage3D Agent 建模、任务队列取消、保存重试与生成版本

- 状态：已接受
- 日期：2026-12-24
- 相关：0009 Stage3D 节点、0014 画布底栏、0016 节点专属 Dock 控件、0023 画布交互与侧栏审查修复

## 背景

上一轮审查确认但仍未处理的差距：

1. Stage3D Dock 的「打开 3D」按钮复用了「双击打开 3D 导演台」提示作为按钮文案，且「AI 建模」按钮永久禁用（`node.stage3d.aiUnavailable`），没有接通宿主 Agent。
2. 底栏任务队列只有计数徽标，点击仅定位活动节点，没有任务列表，也没有取消能力；生成服务使用单一全局 `AbortController`，无法按任务取消。
3. 画布保存失败只弹通知，没有保存状态提示，也没有重试入口；`dispatch` 写入失败时会丢弃内存中的修改。
4. 媒体预览缺少上游 `.otv-original-preview` 容器类与规则；生成节点没有上游 `.otv-node-takes` 的生成版本切换。
5. 附带发现：水合项目时无条件写入 `timeline.subtitleTrackHidden = false`，序列化忽略空值，导致持久化截图与重新加载后的快照不一致，历史记录无法恢复。

## 决策

1. **Stage3D Agent 建模**：`plugin.json` 声明 `agent.session.write`；runtime 新增 `askAgentBuild3D(cwd, brief)`，通过 `ctx.conversation.sendPrompt` 发送本地化建模指令，无活动会话时先 `createSession(cwd)`；`onStage3DAIBuild` 经面板 → GraphWorkspace → 适配器 → 节点数据传入 Dock，按钮在输入为空时禁用、发送中显示 spinner，Enter 同样触发；「打开 3D」按钮文案改为 `studio.d3d.openEditor`，title 保留 `studio.d3d.openHint`。
2. **任务队列与取消**：新增 `job.cancel` 命令（活动任务置为 `cancelled`、节点回到 `idle`，并阻止后续迟到的 `attach/update/succeed/fail` 覆盖）；生成服务改为每任务一个 `AbortController`；`cancelJob(cwd, jobId)` 中止对应任务并派发 `job.cancel`，`runNode` 识别用户取消后正常收敛而不是标记失败；宿主媒体任务在用户取消时同步 `jobs.cancel`（runtime dispose 仍保持不取消宿主任务）；底栏任务徽标改为打开任务弹层，列出活动与最近 8 个已结束任务（节点名、状态、进度、错误），可定位节点并取消活动任务。
3. **保存状态与重试**：工作区记录 `saveState`（`saved | saving | error`）并提供 `getSaveState / subscribeSave / retrySave`；`dispatch` 写入失败时保留内存修改并标记 `error`，`retrySave` 重写最新项目；面板订阅状态传入底栏，显示同步 pill（已同步 / 同步中 / 保存失败 · 重试）。
4. **上游类补齐**：新增 `.otv-original-preview` 规则（相对定位、`inert` 隐藏原媒体、状态居中原样保留），应用到图片与视频预览容器；适配器从成功任务推导媒体节点的生成版本（`generationTakes`），Dock 用 `.otv-node-takes` 渲染版本切换并写回 `assetId`。
5. **水合修复**：`hydrate-project` 仅在 `subtitleTrackHidden` 已存在时归一化布尔值，不再凭空写入 `false`，恢复历史快照一致性。

## 与上游一致性

| 项目 | 修改前 | 修改后 | 上游一致 |
| --- | --- | --- | --- |
| Stage3D Dock 打开按钮 | 文案为「双击打开 3D 导演台」 | 「打开 3D 导演台」，title 保留提示 | 一致 |
| Stage3D AI 建模 | 永久禁用 | 发送建模需求到宿主 Agent，含空输入校验与发送态 | 一致（行为） |
| 任务队列 | 仅计数/定位 | 弹层列表 + 定位 + 取消活动任务 | 一致（功能对齐） |
| 取消语义 | 无 | 按任务取消，节点回 idle，迟到的成败事件被忽略 | 本地实现 |
| 保存失败 | 仅通知 | 状态 pill + 失败保留修改 + 重试保存 | 一致（行为） |
| `.otv-original-preview` | 缺失 | 规则与预览容器类补齐 | 一致 |
| 生成版本 `.otv-node-takes` | 仅样式无入口 | Dock 列出成功生成版本并可切换 | 本地实现（对齐上游展示入口） |

## 验证

- 定向 Vitest 12 文件 140 条通过：`canvas-subbar.dom`（任务弹层、取消、同步 pill）、`node-param-dock.dom`（AI 建模、takes 切换、按钮文案）、`commands`（job.cancel 与迟到事件防护）、`generation-service`（按任务取消且不误报失败）、`workspace`（保存失败保留修改与重试）、`graph-flow-adapters`（生成版本推导）、`host-media-provider`（dispose 不取消宿主任务）、`content-node-surface` / `content-video-preview`、`project-migration`、`style-contract`、`remake-locale`。
- `bunx tsc --noEmit` 通过。
- 插件重新构建并 stage 到 `apps/desktop/.artifacts/system-plugins/content-creation`。
- 未运行 `verify:ui:*`：使用开发桌面壳调试端口做 DOM/计算样式复核。
