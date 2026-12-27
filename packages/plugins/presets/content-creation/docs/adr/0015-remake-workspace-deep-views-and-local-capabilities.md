# 短剧改编工作区深层界面、本地自研能力与节点修复

> 编号说明：本记录最初以 `0002` 拟名，但 `0002` 已被 `0002-shared-node-shell-and-ports-alignment.md` 占用，顺延为 `0013-remake-workspace-residual-diff-and-model-settings.md`；随后并行改动又写入了 `0013-node-flow-effects.md`，本轮按 `docs/adr/README.md`「取当前最大编号 +1」规则再顺延为 `0015-remake-workspace-deep-views-and-local-capabilities.md`。
>
> 本文已精简为「当前有效结论 + 逐轮修订索引」。工作台三栏分栏、胶片条网格、闭合容器线条、浮动 Dock、统一输入框与过期工作流节点过滤等可长期复用的界面/交互决策见 [`0028-remake-workbench-panes-and-visual-language.md`](0028-remake-workbench-panes-and-visual-language.md)；本文只保留深层能力、本地自研实现、节点链路与「仍未对齐/不渲染」的结论。历次修订的逐条差异、实测数据与审计返修不再逐段保留，索引表给出各轮主题与去向。

## 状态

accepted（2026-12-23 起草；2026-12-24 精简，十六轮修订的界面与布局决策收敛到 0028）

## 背景

本记录承接 `0001-remake-recent-session-workspace.md`（工作区三步骤与参考实现 `AdaptStudio` 对齐）。目标始终是：把参考实现的深层界面从「不渲染」推进到**可对齐则对齐、不能对齐则本地自研实现**，每个入口点击后必须有真实可观察结果或明确失败提示，不得留假控件；确无承载的维度写明真实原因。

## 当前有效结论

### 1. 本地自研的深层能力（仍按此实现）

| 能力 | 结论 |
| --- | --- |
| 步骤 2 Dock 模型与画面设置 | `StoredRemakeSettings` 存 `imageModel / videoModel / shotSource`；**区块级定妆模型优先于角色级**（`settings.imageModel ?? character.imageModel`），定妆 / 重拍前通过 `node.update` 写角色节点 `providerId/modelId` 再 `runNode`；`shotSource: "text-to-video"` 写入 `modeId: "text-to-video"` 且不建角色/场景参考图边。`settingsToModels` 在 `src/remake/remake-settings.ts`，studio 页与工作台共用 |
| 总时长上限护栏 | `MAX_REMAKE_EPISODE_SEC` 超限时 `role="alert"` 告警并禁用「确认并开拍」；步骤 1 分镜数推导 `targetDurationSec`（自动 = 60，指定镜数 = 镜数 × 5，封顶上限） |
| 定妆失败处理 | 批量遇失败即暂停，失败块记录模型名 `model` 与剩余未提交角色数 `remaining`，动作行给出「换模型重试」下拉；`castErrors` 值为 `CastFailure { message, model?, modelKey?, remaining? }` |
| 本地角色库 | `src/remake/remake-library.ts` 用 `readPluginJson / writePluginJson` 持久化 `remake-character-library.json`（`{ version: 1, items }`，上限 60，按 `imageUrl` 去重，读取做 shape 校验）；定妆/上传成功 best-effort 入库 |
| 打开分镜 | `runtime.requestCanvasViewMode("storyboard")` + 订阅信号切 `StoryboardView`，不提升 `GraphWorkspace` 状态 |
| 导演调整这一镜 | `runtime.completeRemakeText`（`ctx.ai.complete`）生成 `{ visualPrompt, motionPrompt }` 重画建议 → 对比 → 采用并重拍：先更新 plan，再 `node.update` 写 prompt 节点 `prompt`，再重跑视频节点；任一步失败回滚 plan 与原 prompt。不可用 / 非 JSON 明确报错 |
| 取消排队 | 批量执行采用**协作式跳过**：排队中节点轮到时跳过，不试图中止正在运行的 `runNode`（无取消信号合同） |
| 自动审片 | 本地为**文本/AI 审片**（基于剧本与提示词输出问题数组），不是参考实现的视频理解审片，界面明确注明；问题可「查看这一镜」「带入导演调整」（suggestion + reason 合并 ≤300 字）；支持可选 `atSec` 时间码，`src/remake/film-review.ts` 提供 `seekFilm` / `filmClock` |
| 资产预览回显 | `RemakeProductionStage` 加载项目后调用 `runtime.assetPreviewResolver.resolveAll(cwd, assets)`，`previewForNode` 在资产缺 `previewUrl` 时回退解析结果（持久化资产只有 filePath/blobId）；`loadProject` 用 `loadSeqRef` 丢弃陈旧响应 |
| 过期工作流节点 | `src/remake/remake-applied-nodes.ts` 的 `existingAppliedNodeIds(runtime, cwd, nodeIds)`：生成前只把仍在当前画布的节点交给 `prepareRemakeGenerationRun`；部分缺失提示 `remake.error.skippedNodes`（`{{count}}`），全部缺失提示 `remake.error.staleWorkflow` 并引导重新「落地到项目图谱」；无 `workspace.load` 或读取失败时原样透传 |
| 工作流与版本（run） | `workflow` 写入存储记录与当前 run（`status: "ready"`）；每次应用使用唯一前缀 `remake-<planId>-<token>` 避免 `node already exists`；工作台 `updatePlan` 同步当前 run 的 `plan/adaptedTitle/logline`，`withAppliedWorkflow` 写 `story.plan`，应用传 `models` 与 `shotSource`；工作台 `onUpdatePlan` 回写导演调整 |
| 会话与异步安全 | `RemakeStudioPage.enqueuePersist` 串行队列（`persistRecord` / `markWorkflowApplied`）；切 run 重置步骤 1/2 临时状态与对话草稿；`runKeyRef` 丢弃旧 run 的定妆结果/错误/进度；`<RemakeProductionStage key={runKey}>` 随 run 重挂载 |

### 2. 步骤、标签与编辑器行为

- **落点规则**：由 `workflow.appliedAt` **变化且非空**驱动 `setActiveStep(3)`；挂载不触发，保住「多版本 → 步骤 1」。
- **步骤标签**：`role="tablist"` + roving tabindex + `ArrowLeft/ArrowRight/Home/End`（跳过锁定步骤 3）；pill-sm 尺寸（高 `--od-control-sm`、水平内边距 `--od-space-10`、字号 `--od-text-sm`，未选中 400 / 选中 500）；序号对读屏可见。
- **步骤 2 再开拍**：已有工作流时同时保留 ghost「回到出片台」与 primary「按当前剧本重新开拍」（仍走 `onApply`）；克隆新 run 属于步骤 2 的 `remake-ws-duplicate-run`。
- **步骤 3 再改一版**：`remake-ws-adapt-again` 回到步骤 1（不克隆 run）；文案「用这部原片再改一版」。
- **ShotEditor**：`canRemove` 按最小镜头数（工作区 > 2、工作台 > 1）决定是否渲染删除按钮；全部尺寸沿用 `.adp-shot` / `.adp-shot-meta-row` / `.adp-shot-fields` / `.adp-line-row` 容器查询，不含视口断点类。
- **样式守卫**：aspect-ratio 容器必须带 `width: 100%`（`.rmk-stage-shot-media` / `.rmk-stage-film-placeholder` / `.rmk-ws-cast-frame`）；i18n 占位符必须 `{{name}}`（`test/remake-locale.test.ts`）；死类由 `style-contract.test.ts` 的 `deadClasses` 拦截；界面与布局约定统一见 **0028**。

### 3. 仍未对齐 / 保持不渲染（原因仍成立）

- **声音模式 / 画面字幕 / 成片审片 / 自动补拍 / 切换直出**：本地没有对应生成参数与后端合同，不渲染假控件。
- **「换 X 重拍」「去画布调整内容」「先画这一镜首帧」**：无云端订单、模型能力标记与首帧节点，不伪造。
- **逐镜首帧图回退**：本地每镜只有 prompt 节点与 video-generator 节点，没有首帧图像节点。
- **停止生成**：`runNode` 没有取消信号合同，只有协作式取消排队。
- **参考实现视频理解审片 / 连续性观测（continuity / 结尾回看）**：本地以文本/AI 审片替代并在界面注明。
- **证据区**为本地派生文案（参考实现来自服务端拆解）。
- **本地保留的扩展**：Dock 设置入口仍为折叠面板（参考实现 popover）；logline 可编辑（参考实现只读）；步骤 3 底部 4 按钮（生成全部就绪节点 / 应用到画布 / 准备生成 / 刷新状态）与「制作进度」标题、添加镜头与更多镜头设置、步骤 1 的 chip 形态选择器均属本地自研；阶段 active 标记因无阶段级实时进度信号，运行中所有未完成阶段同时转圈。
- 若未来接入上述语义，在 `StoredRemakeSettings`、`RemakeProjectMappingOptions` 与阶段/审片数据模型上扩展即可，不改变现有节点映射契约。

### 4. 关键文件

- 页面与工作区：`src/studio/RemakeStudioPage.tsx`、`src/studio/RemakeWorkspace.tsx`、`src/studio/remake-shell.css`
- 工作台与出片台：`src/remake/RemakeWorkbench.tsx`、`src/remake/RemakeProductionStage.tsx`、`src/remake/RemakeShotFilmstrip.tsx`
- 领域模块：`src/remake/remake-plan.ts`、`remake-project.ts`、`remake-settings.ts`、`remake-applied-nodes.ts`、`remake-library.ts`、`remake-plan-store.ts`、`film-review.ts`、`adaptation.ts`
- 契约测试：`test/remake-launchpad.dom.test.tsx`、`test/remake-workspace.dom.test.tsx`、`test/remake-workbench.dom.test.tsx`、`test/remake-locale.test.ts`、`test/style-contract.test.ts`、`test/remake-project.test.ts`、`test/remake-plan.test.ts`、`test/remake-adaptation.test.ts`、`test/remake-batch-run.test.ts`

## 历史记录（逐轮修订索引）

| 轮次 | 日期 | 主题 | 结论去向 |
| --- | --- | --- | --- |
| 初版 | 2026-12-23 | 步骤 2/3 深层界面本地自研（角色库、定妆模型、画面来源、打开分镜、导演调整、取消排队、自动审片）与节点链路修复（文生视频不建参考图边、prompt 节点同步、模型字段写回、浅合并核对、预览解析） | 本文「当前有效结论」§1 |
| 二次 | 2026-12-23 | 步骤 1 面板边框接缝、底部 Dock 一行排布、分镜数上限文案与 `targetDurationSec` 推导 | 结构与线条已由 0028 统一；行为结论保留于 §1/§2 |
| 三次 | 2026-12-23 | 按钮/控件与视觉对齐：SegmentTabs、后置箭头、角色卡/逐镜卡去框、逐镜网格 4/3/2/1 断点、审片时间码 `seekFilm`、建议卡 hover | 审片时间码保留于 §1；布局与控件细节见 0028 |
| 四次 | 2026-12-23 | 步骤 2 kicker、区块级定妆模型、角色卡动作行合并、定妆失败块、分镜卡间距、Dock 按钮图标、文生视频提示 | §1（模型优先级、kicker 推导见代码与测试） |
| 五次 | 2026-12-23 | 定妆失败带模型名、换模型重试下拉、批量失败即暂停并记录剩余条数 | §1「定妆失败处理」 |
| 六次 | 2026-12-23 | 步骤 3 阶段条序号/勾/转圈、进度条仅 busy 显示、失败汇总条与一键重试、区块头、逐镜角标与动作层级、审片 3 列、成片整宽与下载按钮、工具栏文案 | §1/§2；阶段条闭合容器见 0028 |
| 七次 | 2026-12-23 | 三步样式审查：死类清理、容器查询取代视口断点、阶段去框、重复工作台入口、adaptModel 文案、`key={runKey}`、死规则清理 | §2；容器与布局约定见 0028 |
| 八次 | 2026-12-23 | ShotEditor 容器查询布局、lead 卡片、复选 pill、工作台头部按钮类与右栏容器上下文 | §2；视觉见 0028 |
| 九次 | 2026-12-23 | i18n 双花括号占位符、aspect-ratio 容器宽度、阶段按钮令牌化 secondary 胶囊 | §2 守卫；样式细节见 0028 |
| 十次 | 2026-12-24 | 步骤落点（`appliedAt` 变化）、标签键盘导航、最小镜头数隐藏删除、步骤 3 再改一版回步骤 1、切 run 重置与异步丢弃、`enqueuePersist` 串行保存 | §2（落点/标签/再开拍/异步安全） |
| 十一次 | 2026-12-24 | 步骤标签 pill-sm 尺寸/字重、序号读屏可见、步骤 2 已有工作流时保留重新开拍 | §2 |
| 十二次 | 2026-12-24 | 工作台容器布局与字段网格、应用持久化 workflow、重复应用唯一前缀、定妆照展示、导演调整回写、`settingsToModels` 抽共享 | §1（工作流与版本） |
| 十三次 | 2026-12-24 | 工作台单列块流防塌陷、胶片卡表面与图标、角色卡等高、生产阶段卡片化、移除过期容器查询 | 页面布局与卡片规范见 0028 |
| 十四次 | 2026-12-24 | 资产预览解析回退（`assetPreviewResolver`）、提示词分块排版与折叠节点提示词、选择块独立类 `.adp-select-chip`、面板标题/说明层级、`aria-pressed`、`loadSeqRef` 陈旧响应守卫 | §1「资产预览回显」「会话与异步安全」；样式见 0028 |
| 十五次 | 2026-12-24 | 工作台三栏独立分栏、胶片条自适应网格与卡片内布局、制作进度线条闭合、过期工作流节点过滤（`existingAppliedNodeIds` + `skippedNodes`/`staleWorkflow`） | 分栏/胶片条/线条 → 0028；过期节点 → §1「过期工作流节点」 |
| 十六次 | 2026-12-24 | 胶片缩略图 16:10 与添加卡等高、逐镜卡不拉伸、阶段/公式条闭合容器、移除开放细线（Dock 浮动卡）、输入框常态可见边框 | 全部为界面/布局决策，见 **0028** |
