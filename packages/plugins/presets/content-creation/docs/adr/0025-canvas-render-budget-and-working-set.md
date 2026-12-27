# 0025 画布性能：视口状态隔离、资产工作集与按帧渲染预算

- 状态：已接受
- 日期：2026-12-24
- 相关：0012 节点浮动层定位、0014 画布底栏、0024 画布剩余差距闭环

## 背景

用户反馈打开整个画布后非常卡顿。对画布页做性能采样与代码核对后确认：

1. **节点卡片在平移/缩放时全部重渲染**：`ContentNodeCard` 的两个 `useStore` 选择器（工具条纵向偏移与横向夹取）每次视口变换都会返回新数值，即使工具条只在单选或悬停时可见，也导致所有 50+ 节点在每一帧平移/缩放时重渲染。
2. **自动测高没有依赖边界**：卡片自动测高 `useEffect` 没有依赖数组，每次渲染（悬停、选中、无关数据刷新）都会调度 rAF 并强制读取布局（`getComputedStyle` + `offsetHeight`）。
3. **平移与拖动直接驱动整个工作区重渲染**：`onMove` 每个指针事件都更新 `flowViewport`，`onNodeDrag` 每个事件都更新 `draggingNodePosition`；即使没有选中节点、Dock 根本不存在时也一样。
4. **画布打开时解析了全部项目资产**：预览解析对所有 `project.assets` 读取文件转 base64，哪怕多数资产不属于当前画布节点图；且每当项目对象变化（如任务进度）都会重新触发解析流程。
5. **画布可见性轮询**：每 400ms 调用一次 `getClientRects()` 强制布局来判断画布是否重新可见。
6. **浮层与 React Flow 子元素重复计算**：抽屉关闭时仍对节点/资产列表做筛选；`Background`/`MiniMap` 元素在每次工作区渲染时重建。

## 决策

1. **视口状态只在有消费者时进入 React**：工具条选择器在 `showQuickToolbar` 为假时直接返回 `null`，保持稳定值；`onMove` 经 rAF 合并，只有在存在单选节点（Dock 需要定位）时才更新 `flowViewport`，缩放百分比变化仍按需更新；选中节点开始时主动从实例读取一次视口作为基准。
2. **拖动状态与对齐参考线共用一帧**：拖动事件只写入引用并调度既有对齐帧，帧内一次性更新 `draggingNodePosition` 与参考线，每个动画帧最多一次状态提交。
3. **自动测高按内容签名触发**：卡片以内容签名（类型、提示词、输出、镜头、实体、空态标记等）作为 effect 依赖，回调经 ref 读取，避免因回调闭包或悬停/选中渲染重复触发布局测量。
4. **画布资产工作集**：新增 `collectCanvasAssets(project)` 与 `canvasAssetScopeKey(cwd, assets)`；面板只为当前画布节点图引用的资产解析预览，并用作用集签名作为 effect 依赖，任务进度等无关项目更新不再重新解析预览。
5. **用 IntersectionObserver 替代轮询**：画布可见性变化由 `IntersectionObserver` 与窗口焦点事件驱动，移除 400ms 定时器。
6. **浮层与子元素稳定化**：抽屉关闭时节点/资产筛选直接返回原集合；`Background` 提升为模块级元素，`MiniMap` 通过 `useMemo` 与稳定点击回调复用。
7. **合成层与布局隔离**：视口增加 `will-change: transform`，节点根增加 `contain: layout style`，让平移/缩放停留在合成层并减少单节点样式/布局重算的波及范围。（视口的强制 `will-change: transform` 会在 47+ 节点的大画布上固定整层重光栅，已由 [0033](0033-canvas-flicker-template-references-and-cancel.md) 撤销；节点 `contain: layout style` 保留。）

## 领域模型

对应 `GLOSSARY.md` 新增术语：

- **Canvas Viewport State（画布视口状态）**：浏览会话状态，不是项目数据；只有 Dock 等定位消费者需要实时订阅。
- **Canvas Asset Working Set（画布资产工作集）**：当前画布节点图直接引用的资产；画布打开只准备该集合的预览。
- **Canvas Render Budget（画布渲染预算）**：平移/缩放/拖动/测高各自的重渲染与布局上限。

不变量：

- 视口平移与缩放不得触发未显示工具条的节点卡片重渲染；没有选中节点时不得写入 `flowViewport` 状态。
- 自动测高只在内容几何相关字段变化时测量，回调更新不重置 `manualSize`。
- 画布只依赖工作集内资产的预览地址；工作集外的资产变化不触发画布预览状态更新。
- 拖动过程中每个动画帧最多提交一次对齐参考线与 Dock 位置。
- 画布渲染预算优化不改变节点内容、选中、锁定、运行等可观察行为。

## 备选方案

- **把节点渲染全部虚拟化**：改动大且会破坏端口/连线测量与自动测高，本轮先用局部状态隔离与工作集解决主要热路径。
- **降级 dev 宿主 React**：不属于插件范围，且无法解决用户实际运行时的大画布重渲染。
- **在插件内改用原生 DOM 更新 Dock 位置**：会绕过 React 状态边界、增加双事实源，暂不采用；rAF 节流已足够。

## 验证

- 新增 `test/canvas-asset-scope.test.ts`（2 条）：工作集只包含节点引用资产，作用集签名只在被引用预览源变化时改变。
- `test/graph-workspace-interactions.test.tsx`（37 条）覆盖对齐参考线与拖动按帧合并、可见性重适配、小地图等行为保持。
- `test/content-node-card-performance.test.tsx`（4 条）、`test/content-node-card-bodies.dom.test.tsx`（24 条）、`test/content-node-surface.test.tsx`（19 条）、`test/graph-flow-adapters.test.ts`（10 条）、`test/canvas-rail.dom.test.tsx`（20 条）、`test/asset-preview-resolver.test.ts`（7 条）、`test/style-contract.test.ts`（10 条）通过。
- `bunx tsc --noEmit` 通过。
- 插件 0.1.57 构建并 stage；开发桌面壳中复核节点渲染与打开后的帧率。
- 未运行 `verify:ui:*`：使用开发桌面壳调试端口做 DOM/帧耗时复核。
