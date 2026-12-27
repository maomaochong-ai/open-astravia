# 0012 节点点击后的上下浮动层：行为与位置对齐

- 状态：已接受
- 日期：2026-12-23
- 参考基线：`web/src/components/canvas/nodes/NodeActions.tsx`、`web/src/components/canvas/CanvasWorkspace.tsx`（`dockAnchor`）、`web/src/components/canvas/NodeParamDock.tsx`、`workspace-panels.css`

## 背景

节点被点击/选中后会出现两层浮动信息：卡片上方的工具条（`NodeActions` → `.cc-node-actions`）与卡片下方的参数 Dock（`.cc-param-dock-wrap`）。插件此前工具条固定在节点上方 `offset=44`，不随视口裁剪；参数 Dock 固定在画布底部居中（`left: 50%; bottom: 64px`），与选中节点无关。参考实现两者都跟随节点位置与视口：工具条在贴近视口顶边时下移并右对齐避让标题；Dock 在节点下方、空间不足时翻转到节点上方，水平居中并夹在画布边缘内。

## 差异清单

| 浮动层 | 参考实现 | 插件（修改前） | 差异 |
| --- | --- | --- | --- |
| 上方工具条显示条件 | `!activeConnect && !isMultiSelect && (hovered \|\| active)`，`active` = 单选且该节点选中 | `!connecting && (singleSelection \|\| (hovered && selectionCount === 0))` | 基本一致 |
| 工具条 hover 优先 | 选中节点工具条 `data-hovered=false`，悬停节点 `true`，CSS `:has()` 隐藏旧的 | 已输出 `data-hovered` 与 CSS | 一致 |
| 工具条偏移 `offset` | `min(28*zoom + 8, top - 44)`，节点不在视口内返回 null 不渲染 | 固定 44 | **不一致** |
| 工具条水平 `shift` | 当 `offset` 被顶边压缩（与 eyebrow 重叠）时右对齐：`left + width - 86`，并夹在 `[86, stageWidth-86]` | 无 | **不一致** |
| 工具条位置 | `NodeToolbar position=Top` + 动态 offset + `translate: shift px` | `offset=44`，无 translate | 补齐后一致 |
| 下方 Dock 位置 | 依选中节点包围盒（节点位置 × 视口 + 平移）计算：优先节点下方 gap 8；底部空间不足时翻到节点上方（`translate(-50%, -100%)`）；水平中心夹在 `[dockHalfW+16, stageW-dockHalfW-16]`；仍不够时有侧边回退 | 固定在画布底部居中（`left:50%; bottom:64px; width:min(740px,100%-32px)`） | **不一致** |
| Dock 弹出层方向/最大高度 | `popoverDirection` 按剩余空间选择 up/down；`--cc-dock-max-h`、`--cc-dock-popover-max-h` 限制高度 | 无方向、无高度变量，固定宽度 | **不一致** |
| Dock 展示条件 | 仅单选节点（含 Stage3D 统一 Dock） | 仅单选节点，canvas 视图 | 一致 |
| Dock 触发视口调整 | `panUp` / `fitBottom`：选中时自动平移/缩放画布给 Dock 腾出空间 | 无 | 未实现（见保留差异） |
| Dock 内容 | 所有节点统一 prompt 组合器 + 节点专属控件 | 各节点定制（generator composer、director、stage3d、editor） | 插件扩展（不在本 ADR 范围） |

## 决策

1. **上方工具条动态定位**（`ContentNodeCard.tsx`）：用 `@xyflow/react` 的 `useStore` 移植参考实现 `NodeActions` 的两段选择器——`toolbarOffset` 和 `toolbarShift`。`NodeToolbar` 使用 `offset={toolbarOffset ?? 44}` 与 `style={{ translate: `${toolbarShift ?? 0}px 0` }}`；当 `nodeLookup` 尚无该节点（首帧/测试环境）时回退固定 44。
2. **Dock 锚点纯函数**（`src/canvas/dock-anchor.ts`）：`computeFlowDockAnchor({ node, viewport, stage, kind })` 移植参考实现 `dockAnchor` 的核心规则：
   - 节点包围盒换算：`nodeCenterX / nodeTopY / nodeBottomY`；
   - `dockHalfW = min(370, (stageW - 32) / 2)`，`clampedLeft` 夹在画布内；
   - `bottomSafeEdge = stageH - 60`，`topClearance = round(30 * zoom) + 56`（给 eyebrow 与工具条让位）；
   - 默认 `placement: "bottom"`，`top = nodeBottomY + 8 + min(6, residual)`，`transform: translateX(-50%)`；
   - 底部空间不足且上方足够时 `placement: "top"`，`transform: translate(-50%, -100%)`；
   - 根据剩余空间选择 `popoverDirection: up | down`，写入 `--cc-dock-max-h` / `--cc-dock-popover-max-h`。
3. **GraphWorkspace 接入**：记录舞台容器尺寸（`ResizeObserver`）与视口（`onMove` 同步 `{x,y,zoom}`），对 `singleSelectedFlowNode` 计算锚点并通过 `anchorStyle / placement / popoverDirection` 传给 `NodeParamDock`。
4. **NodeParamDock 统一外壳**：通用 Dock、`EditorDock`、`Stage3DDock` 都接受 `anchorStyle / placement / popoverDirection`，渲染 `data-placement`、`data-popover-direction` 与内联定位样式（覆盖插件 CSS 的底部居中默认值）。

## 一致性核对

| 项目 | 修改前 | 修改后 | 一致 |
| --- | --- | --- | --- |
| 工具条视口裁剪 offset | 固定 44 | `min(28*zoom+8, top-44)` | 一致 |
| 工具条贴顶右对齐 shift | 无 | 与参考实现同公式 + 86px 边距 | 一致 |
| Dock 跟随选中节点 | 固定在画布底部 | 节点下方 / 上方翻转，水平居中对齐节点并夹边 | 一致 |
| Dock 上下翻转 | 无 | `placement: top/bottom` + `data-placement` | 一致 |
| Dock 弹出方向/最大高度变量 | 无 | `popoverDirection` + `--cc-dock-max-h` / `--cc-dock-popover-max-h` | 一致 |
| Stage3D / Editor Dock | 固定底部 | 同一锚点逻辑 | 一致 |

## 保留差异

- 未实现参考实现的 `panUp` / `fitBottom`：选中节点或缩放时自动平移/重新 fit 视口为 Dock 腾空间。插件的 Dock 只翻转/夹边/侧边回退，不移动视口。
- 侧边回退：2026-12-23 已按参考实现逻辑实现——下方/上方都放不下紧凑 Dock 时，选节点更宽的一侧，贴边 `top: 16`、宽度 `min(540, stageW-24, sideSpace-36)`，`transform: none`、弹出方向 down（`dock-anchor.ts` + `test/dock-anchor.test.ts` 用例）。
- 未实现参考实现 minimap 与 Dock 的避让定位（`CanvasWorkspace.tsx:1911-1937`）。
- Dock 内部内容仍为插件各节点定制布局，未与参考实现统一 prompt 组合器逐控件对齐。
- 工具条按钮集合差异（A/B 分支缺失、锁定/图片编辑为扩展、director 运行按钮本轮已补）见 ADR 0002 / 0007。

## 验证

- `test/dock-anchor.test.ts`（4 条）：下方定位与水平夹边、随视口平移、底边翻转上方、无舞台尺寸回退。
- `test/node-param-dock.dom.test.tsx` 新增用例：通用 Dock 与 Editor Dock 应用 `anchorStyle / placement / popoverDirection`。
- `test/content-node-card-bodies.dom.test.tsx`、`test/content-node-card-performance.test.tsx` 更新 xyflow `useStore` mock 后通过。

## 2026-12-23 修订：节点拖动时跟随

- **差异**：Dock 锚点基于项目文档里的节点坐标，而拖动过程中坐标仅在 `onNodeDragStop` 后才写入项目，导致拖动时 Dock 停留在旧位置，松手后才跳到新位置；参考实现 `singleSelectedNode` 读取 React Flow store，拖动实时跟随。工具条由 `NodeToolbar` 自身实现已实时跟随。
- **落实**：`GraphWorkspace` 新增 `draggingNodePosition` 状态；`onNodeDrag` 每帧记录被拖拽节点位置，`dockAnchorProps` 优先采用该位置，`onNodeDragStop` 后清空并回到持久化坐标。Dock 拖动期间实时跟随，翻转/夹边规则同时实时生效。
- 仍保留差异：未实现 `panUp` / `fitBottom` 自动腾位、侧边回退、minimap 避让。

