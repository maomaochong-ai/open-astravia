# 0030 画布空态、节点选中、顶栏箭头与触控平移修复

- 状态：已接受
- 日期：2026-12-25

## 背景

一轮画布使用与代码审查发现五类可复现问题：

1. **新建画布后的空态不可用**：空态引导（`.otv-empty-canvas-overlay`）挂在 `.content-creation-flow` 上，居中参考的是包含左侧工具栏与抽屉的整块容器，而节点舞台按 `canvasMarginLeft` 向右让出了固定抽屉的位置。抽屉固定打开时，左侧卡片被抽屉盖住，点击命中抽屉；卡片外的 `.otv-empty-canvas-box` 又整块接收指针事件，右键落在空态区域时无法到达 React Flow pane，画布右键创建菜单不出现。
2. **点击节点内容区不选中**：节点选中依赖 React Flow 自身的 mousedown 判定，而节点内的提示词文本域、脚本编辑区、空态引导等区域带 `nodrag`，React Flow 会跳过这些区域的选中；模板导入的画布大量是提示词节点，点击其主体既不显示上方快捷工具条，也不弹出下方参数 Dock。上游节点卡片会在交互入口显式 `selectNode(id)`，移植版本没有对应补上。
3. **顶部画布选择按钮箭头位置错误**：`.otv-current-canvas` 是 140px 宽圆角按钮，但 `.otv-tab-label` 没有 `flex: 1`，短画布名下下拉箭头紧贴文字，而不是靠到容器右侧。
4. **触控左右滑动不平移**：d3-zoom 的 `defaultTouchable` 要求 `navigator.maxTouchPoints > 0` 或元素支持 `ontouchstart`；Windows Electron 外壳即使有触摸能力也可能都返回 false，导致 `zoom(selection)` 根本没有注册 `touchstart/touchmove` 监听（`renderer.__on` 只有 `wheel.zoom` 与 `mousedown.zoom`）。React Flow 没有暴露强制开启 touchable 的选项。
5. **新建画布瞬间状态不同步**：画布列表刷新有 80ms 去抖，`createCanvas` 完成后标签栏短暂仍指向旧画布，而舞台已经切到新空白画布。

## 决策

1. **空态与舞台共用左侧偏移**：`GraphWorkspace` 把现有的 `canvasMarginLeft` 传给 `GraphOverlayLayer` / `EmptyCanvasStarter`，作为空态遮罩的 `left`，使空态在可见舞台内居中；`.otv-empty-canvas-box` 改为 `pointer-events: none`，仅 `.otv-empty-card` 接收指针事件；卡片右键通过 `onContextMenu` 回调交给 `openCanvasMenu`，其余空白区域直接穿透到 pane。
2. **指针按下捕获选中节点**：`ContentNodeCard` 在最外层 `.otv-node` 的 `onPointerDownCapture` 中对未选中节点的左键按下调用新增的 `onSelectNode` 动作（跳过修饰键、右键、连接端口与缩放手柄），不再依赖 React Flow 能否看到该区域的 mousedown。`ContentNodeActions` / `ContentFlowNodeData` 增加可选 `onSelectNode`，由 `GraphWorkspace` 的 `applyNodeSelection([nodeId])` 实现。
3. **画布选择按钮标签占满剩余宽度**：`.otv-current-canvas .otv-tab-label` 增加 `flex: 1 1 auto; text-align: left`，下拉箭头固定在容器右侧内边距处。
4. **自建单指触控平移**：新增 `src/canvas/touch-pan.ts`，直接监听容器上的 Pointer Events（仅 `pointerType === "touch"` 且主指针），超过 6px 阈值后按 `startViewport + 位移` 经 `requestAnimationFrame` 合并调用 `ReactFlowInstance.setViewport`；跳过按钮、输入框、抽屉、Dock、端口与小地图等交互区域；平移结束后吞掉紧随其后的合成 click 以免误清选区。`setPointerCapture` 失败时（合成或已取消指针）保持平移可用。
5. **面板乐观写入新画布状态**：`ContentCreationPanel.createCanvas` 在 `workspace.createCanvas` 成功后立即把返回的 canvas 合并进 `canvasState` 并设为 `activeCanvasId`，不等 80ms 去抖刷新；后续去抖刷新仍按签名去重。

## 备选方案

- **让空态遮罩脱离抽屉/工具栏并保留完整点击**：会把空态做成悬浮层，与上游「在可见舞台居中」的布局不一致；偏移 + 穿透的做法保留了视觉与事件都在舞台范围内。
- **依赖 React Flow 的 `onSelectionChange` 处理文本域点击**：React Flow 对 `.nodrag` 区域有意不触发选中，改上游 `nodesConnectable`/重写 `isSelectable` 会影响拖拽与文本编辑；在卡片根捕获指针更窄且覆盖全部节点类型。
- **替换/包装 d3-zoom 或修改 `navigator.maxTouchPoints`**：前者要碰 React Flow 内部实例且随版本易碎，后者是靠环境欺骗影响全局行为；控制器只用公开的 `getViewport`/`setViewport` 接口。

## 后果

- 新建画布的空态在固定抽屉打开时仍正确居中，卡片可点、空白区域可右键打开创建菜单；`canvasOffsetLeft` 后续新增浮层时需遵守同一偏移。
- 点击节点任意非交互遮罩区域（包括模板里的提示词文本域）都会选中节点，上方快捷工具条与下方参数 Dock 立即出现；修饰键多选与连接端口行为保持不变。
- 触控设备在 Electron 缺少 Touch Events 支持时也能单指平移画布，平移后不会误触发画布空白点击取消选择；双指缩放仍由 React Flow/宿主原生逻辑决定。
- 画布选择按钮在短名称下箭头贴右侧，与圆角容器对齐。
- 新建画布后标签栏立即切到新画布，不再出现旧标签高亮 + 新空画布内容的瞬时错位。
