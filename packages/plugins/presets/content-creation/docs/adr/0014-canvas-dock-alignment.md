# 0014 画布底部 Dock 对齐上游 CanvasBottomBar

- 状态：已接受
- 日期：2026-12-23
- 上游基准：`web/src/components/canvas/CanvasBottomBar.tsx`、`workspace-panels.css`（`.otv-canvas-bottom-bar*`）

## 背景

插件画布底栏 `CanvasDock` 对应上游 `CanvasBottomBar`。逐项对比后，主要按钮（选择/平移、视图切换、自动整理、缩放%弹层、适应画布、小地图开关、运行全部）均已存在，唯一缺失的常驻按钮是**输入设备菜单**（自动 / 触控板 / 鼠标）；上游的“运行当前分支/运行全部”拆分按钮依赖 director branches 领域，插件无此模型。

## 差异清单与落实

| 项目 | 上游 CanvasBottomBar | 插件 CanvasDock（修改前） | 修改后 |
| --- | --- | --- | --- |
| 选择 / 平移工具 | 两枚 ghost 图标按钮，`aria-pressed` | 已有 | 一致 |
| 输入设备菜单 | 常驻按钮 `canvas-input-mode-btn`，弹层列出 自动 / 触控板 / 鼠标，选中项带勾 | **缺失** | 新增同位置按钮 + 弹层（`data-testid` 对齐），三选项收敛在弹层内 |
| 输入模式行为 | 拦截 wheel 分类器决定 pan / zoom | 无 | 持久化到 `localStorage("astravia.content.inputMode")`；映射 React Flow：触控板 → `panOnScroll`、鼠标 → `zoomOnScroll`、自动 → 默认缩放；`zoomOnPinch` 在鼠标模式下关闭 |
| 视图切换 | 弹层：画布 / 故事板 / 互动影游（选中打勾） | 已有（互动影游入口按回调是否提供显示） | 一致 |
| 自动整理布局 | `canvas-auto-layout-btn` | 已有 | 一致 |
| 缩放%弹层 | 标题 + 滑块 + 预设 50/75/100/125/150 + 适应画布 + 小地图开关 | 已有 | 一致 |
| 运行全部 | 节点数 > 0 显示；运行中 spinner；禁用原因 tooltip + `role="status"` | 已有 | 一致 |
| 运行范围拆分（当前分支 / 全部） | 有 director 分支时显示下拉 | 无分支模型 | 保留差异，不显示 |
| 弹层定位/互斥 | Popover 固定在栏内、打开时 z-index 提升、同时只开一个 | 单 `openPopover` 状态 + `zIndex: 85` | 一致 |
| 埋点 | `trackUiClick(...)` | 无埋点体系 | 保留差异 |

## 决策

1. `CanvasDock` 新增 `inputMode?: "auto" | "trackpad" | "mouse"` 与 `onInputModeChange`；新增 `CanvasInputMode` 类型导出。
2. `PopoverKind` 增加 `"input"`；菜单结构对齐上游：按钮 `.otv-bar-btn.otv-bar-icon-trigger.otv-editor-toggle`，弹层 `.otv-popover.otv-canvas-dock-popover`，`role="menu"` + `menuitemradio` + `aria-checked`，选中项显示 `check` 图标；支持方向键导航与 Esc 关闭（复用已有 `onPopoverKeyDown`）。
3. `GraphWorkspace` 持有 `canvasInputMode` 状态并从 localStorage 读取/写回；将模式传给 `CanvasDock` 并映射到 React Flow 的 `zoomOnScroll / panOnScroll / zoomOnPinch`。
4. 按钮收敛策略：输入设备三选项、视图三选项、缩放滑块/预设/适应画布/小地图开关均收敛到各自触发按钮的弹层内，底栏轨道保持单行图标（+ 缩放百分比 + 运行按钮），不新增常驻按钮。

## 与上游一致性

- 常驻按钮集合与上游一致（除分支拆分/埋点）：选择、平移、输入设备、视图切换、自动整理、缩放%、运行全部。
- 各弹层内容与选中反馈对齐上游。
- 保留差异：运行范围拆分按钮（无 director branches）、埋点、上游自绘 wheel 分类器（插件用 React Flow 的 `panOnScroll/zoomOnScroll` 近似行为）。

## 2026-12-23 修复：缩放按钮弹层不可见

- **问题**：点击缩放百分比按钮后弹层看不见、滑块/预设/适应画布/小地图无法操作（用户反馈“缩放按钮无效”）。根因是 `.otv-canvas-bottom-bar-track` 的 `overflow-x: auto` 使 `overflow-y` 计算为 `auto`，裁剪了向上绝对定位的 `.otv-canvas-dock-popover`。
- **修复**：`canvas-workspace.css` 中将轨道改为 `overflow: visible`（弹层向上展开不再被裁剪）；缩放逻辑本身 `zoomTo(percent/100)` 保持不变。

## 2026-12-23 修复：小地图只能拖动不能点击定位

- **问题**：点击小地图只开始拖动、不把画布居中到点击位置。上游 `CanvasWorkspace` 给 `<MiniMap>` 绑定了 `onClick={(_event, point) => setFlowCenter(point.x, point.y, ...)}`，并传入 `ariaLabel`、`maskStrokeColor`、`maskStrokeWidth`；插件 `<MiniMap>` 只有 `pannable zoomable`，缺少点击处理及相关视觉/无障碍属性。
- **修复**：`GraphWorkspace` 的 `MiniMap` 增加 `onClick`，按点击的 flow 坐标以当前缩放调用 `flowInstanceRef.current.setCenter(point.x, point.y, { zoom: getZoom() })`；补齐 `ariaLabel`（`canvas.minimap.aria` 中英文文案）、`maskStrokeColor="var(--otv-focus)"`、`maskStrokeWidth={2}`。
- **说明**：`ReactFlow` 的 MiniMap 内部把 `onClick` 绑定在 SVG 上，拖动时由 `pannable` 接管；现在单击定位、拖动平移与滚轮缩放均可同时工作。

## 验证

- `test/canvas-dock.dom.test.tsx` 新增用例：输入设备触发器不在轨道内显示三个选项、弹层含 3 个 `menuitemradio`、`auto` 默认选中、选择 `trackpad` 触发回调并关闭弹层。
- 既有 5 条 Dock 用例（含视图/缩放/运行状态）通过。
- `test/graph-workspace-interactions.test.tsx`：小地图用例新增断言 `ariaLabel`、`maskStrokeWidth`，并在模拟初始化后触发 `onClick`，验证 `setCenter(120, 260, { zoom: 1.25 })` 被调用。
