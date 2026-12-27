# 0017 导演分支推导与底栏范围运行

- 状态：已接受
- 日期：2026-12-23
- 参考基线：`shared/canvas-graph.ts`（`getDirectorBranches`）、`web/src/components/canvas/CanvasBottomBar.tsx`、`web/src/components/canvas/nodes/NodeFrame.tsx`

## 背景

参考实现会依据导演节点 `scriptShots` 中保存的图片/视频/音频节点绑定，推导出“当前分支”与“其他分支”（如上次拆解保留的旧稿），并在画布中给对应节点标题加前缀、在底栏把主运行按钮切换为“运行当前分镜 (N)”，同时在其他分支存在时提供“运行全部”的范围菜单。插件此前缺少这套推导与范围运行，底栏只能运行全部，拆解后也无法区分当前分镜与旧稿。

## 决策

### 1. 分支推导（`src/canvas/director-branches.ts`）

- 移植参考实现 `getDirectorBranches` 语义到插件节点类型：
  - `imageNodeId` 仅当对应节点为 `image-generator` 且存在导演 → 图片节点的入边时计入当前分支；
  - `videoNodeId` 在 `video-generator` 且其入边来自当前图片节点、导演节点，或存在已绑定的 `promptNodeId` 时计入当前分支；
  - `audioNodeId` 在 `audio-generator` 且其入边来自导演节点，或同镜头绑定了当前图片/提示词节点时计入当前分支；
  - `editor` 仅当其视觉来源全部属于当前分支时计入当前分支（混合来源不会被隐式调度）；
  - `other` 为导演下游未被计入当前分支的媒体/编辑器节点。
- 插件用 `promptNodeId` 对应参考实现以图片节点承载镜头提示词的差异；`scriptShots` 绑定字段同步进入文档 Schema、持久化往返与数据差异比较。
- 无导演、或既无任何绑定且下游编辑器少于 2 个、或当前/其他分支都为空时返回 `undefined`。

### 2. 拆解生成的节点连线（`src/remake/remake-project.ts`）

- `RemakeProjectMappingOptions` 新增可选 `directorNodeId`；提供时每个镜头视频节点额外建立 `director (text) → 视频节点 (prompt)` 连线，使分支推导能发现该镜头属于导演下游。
- 上一次拆解留下的镜头节点仍保留与导演的连线，重新拆解并更新绑定后它们自然落入“其他分支”，与参考实现“其他分支包含保留旧稿”的行为一致。
- 仅导演面板的自动拆解传入该选项，模板、短剧工作台等独立建图路径不受影响。

### 3. 节点标题标签（`GraphWorkspace` / `ContentNodeCard`）

- 仅当 `other` 非空时，为当前分支节点注入 `canvas.branch.current` 前缀、其他分支节点注入 `canvas.branch.other` 前缀；卡片标题渲染为 `${branchLabel} · ${baseTitle}`，与参考实现 `NodeFrame` 一致。无其他分支时不显示标签。

### 4. 底栏范围运行（`CanvasDock` / `GraphWorkspace` / `ContentCreationPanel`）

- `CanvasDock` 新增 `directorBranches` 与 `onRunNodeIds`：
  - 有分支推导时主运行按钮显示“运行当前分镜 (N)”，点击只运行当前分支节点；当前分支为空时按钮禁用并显示 `canvas.run.noShots` 提示；
  - 当 `other` 非空时渲染下拉按钮 `director-run-options` 与菜单 `director-run-menu`，菜单说明运行全部会包含其他分支/旧稿，并提供 `director-run-all` 运行全部节点；
  - 无分支推导时保持原有“运行全部”行为与 `canvas-run-all-btn` 测试标识。
- `ContentCreationPanel.runScopedNodes` 接收范围节点：范围内若含导演则先拆解，随后仅对范围内的生成节点调用 `prepareRemakeGenerationRun`；`GraphWorkspace` 通过 `onRunNodeIds` 透传。

### 5. 分支入口与分支对比界面（`CanvasContextMenu` / `CanvasSubBar` / `BranchCompareDialog`）

- 节点右键菜单新增「A/B 分支对比」操作（`context-action-branch`，参考实现 `CanvasContextMenu` 同位置），调用现有 `node.branch` 命令生成分支节点并选中；锁定的节点仍可分支，删除保持禁用。
- 画布左上角项目菜单（`CanvasSubBar` 的更多菜单）新增「分支」分区与「A/B 分支对比」入口（`subbar-branch-compare-btn`），右侧显示 `当前 N · 其他 M` 计数；无导演分支数据时禁用。点击后打开分支对比弹窗。
- 新增 `BranchCompareDialog`（Portal 弹窗）：
  - 左右两列分别列出当前分支与其他分支节点，显示节点名称、类型、状态、素材缩略图（图片/视频取节点绑定资产预览）或提示词/输出文本摘要；
  - 顶部显示两列节点计数与标题，空分支给出空态说明（其他分支为空时提示重新拆解后旧稿会出现在这里）；
  - 每个节点提供「定位节点」按钮，关闭弹窗并选中/聚焦该节点；支持点击遮罩、关闭按钮与 Esc 退出（捕获阶段阻止底层快捷键）。

## 一致性核对

| 项目 | 修改前 | 修改后 |
| --- | --- | --- |
| 分支识别 | 无 | 按 `scriptShots` 绑定与导演下游推导当前/其他分支 |
| 节点标题 | 仅节点名 | 存在其他分支时显示“当前 · … / 其他分支 · …” |
| 主运行按钮 | 始终“运行全部” | 有分支时“运行当前分镜 (N)”，仅运行绑定分镜 |
| 范围菜单 | 无 | 其他分支存在时显示“运行全部”下拉，并提示额外费用/旧稿 |
| 空分支 | 无提示 | 禁用主运行按钮并提示重新拆解或手动选择节点 |
| 拆解连线 | 生成节点不连导演，无法推导下游 | 拆解生成的镜头视频连接导演，旧稿自动落入其他分支 |
| 右键菜单分支入口 | 仅工具条有分支按钮 | 节点右键菜单新增「A/B 分支对比」，与工具条、参考实现位置一致 |
| 项目菜单分支入口 | 无 | 左上角更多菜单新增「分支 / A/B 分支对比」并显示当前/其他计数 |
| 分支对比界面 | 无（参考实现仅有分支创建） | 新增左右分栏对比弹窗，展示当前/其他分支节点素材、状态并可定位到画布 |

## 保留差异

- 参考实现节点绑定字段固定为图片/视频/音频；插件因拆解生成独立提示词节点，额外支持 `promptNodeId` 作为镜头绑定。
- 参考实现节点标题标签由 `NodeFrame` 统一处理；插件通过适配器注入 `data.branchLabel` 后由 `ContentNodeCard` 拼接，效果一致。
- 插件底栏菜单复用现有 `.cc-popover` 绝对定位模式，未引入参考实现 Popover Portal 容器。

## 验证

- 新增 `test/director-branches.test.ts`（6 条）：当前分支、其他分支、提示词绑定、混合编辑器、无绑定/未连接边界。
- `test/canvas-dock.dom.test.tsx` 新增范围运行、空分支禁用、无其他分支隐藏菜单用例。
- `test/remake-project.test.ts` 新增导演 → 镜头视频连线用例。
- 新增 `test/branch-compare-dialog.dom.test.tsx`（2 条）：双列渲染、预览与计数、定位、空态、Esc/遮罩/关闭按钮。
- `test/canvas-context-menu.dom.test.tsx` 覆盖右键分支入口与操作；`test/canvas-subbar.dom.test.tsx` 覆盖项目菜单分支对比入口启用/禁用与计数；`test/graph-workspace-interactions.test.tsx` 覆盖右键分支派发与项目菜单打开对比弹窗。
- 插件 `tsc --noEmit` 通过；定向 Vitest 3 文件 21 条通过；后续菜单/对比界面 5 文件 76 条通过。
