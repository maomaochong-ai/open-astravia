# 0026 画布交互修复：资产页签上传、过期尺寸命令、错误横幅、小地图避让与互动影游入口

- 状态：已接受
- 日期：2026-12-24
- 相关：0014 画布底栏与小地图、0024 画布剩余差距闭环、0025 画布渲染预算

## 背景

用户反馈五个问题：

1. 资产库抽屉里「上传素材」页签被换行且下方多出一个橙色上传按钮，与其它三个页签样式不一致。
2. 画布报错 `node not found: <id>`，顶部横幅显示「无法保存内容创作项目」。
3. 顶部错误横幅没有关闭入口，出现后无法消失。
4. 小地图交互与参考实现仍有差异。
5. 互动影游 Dock 入口没有进入上一次打开的互动影游。

## 根因

1. 资产页签 4 个 chip 在窄抽屉中换行；下面额外渲染了 `.cc-asset-upload-btn` 主按钮。
2. 报错来自 `commands.ts` 的 `node.resize` 分支：节点删除后，之前调度的自动测高/自然尺寸回调仍持有旧 `project` 闭包，`onAutoResize` 用旧项目查到节点并派发 `node.resize`，工作区当前项目已无该节点，抛出 `node not found`，被面板统一归类为 `error.save`。
3. 错误横幅只渲染文本，没有 `setError(null)` 入口。
4. 参考实现小地图在选中节点且舞台 < 640×600 时收缩为 112×84，并在参数 Dock 可能遮挡小地图时把 minimap 移到左侧或上方；插件缺少这两条行为，且底部避让未包含 `--agent-launcher-space`。
5. `GraphWorkspace` 中使用 `onOpenInteractiveLast?.() ?? onOpenStudioPage?.("interactive") ?? ...`：`onOpenInteractiveLast` 设置 `restoreInteractiveLast=true` 后返回 `undefined`，`??` 立即执行回退分支 `onOpenStudioPage("interactive")`，后者把 `restoreInteractiveLast` 重置为 `false`，因此永远进入 Hub。此外 `InteractiveStoryWorkbench` 在 StrictMode 双调用 effect 时，第一次 effect 立即把 `restoredRef.current` 置 true，清理后第二次 effect 直接跳过，导致异步结果落地前恢复逻辑被取消。

## 决策

1. 移除资产抽屉的独立上传按钮；4 个页签放进 `.cc-asset-tabs` 单行 chip 轨道，统一圆角/字体；点击「上传素材」页签同时选中并打开文件选择器；空态里的上传动作保留。
2. `GraphWorkspace` 使用 `latestProjectRef` 校验 `node.resize` 回调目标仍存在；`ContentCreationPanel.dispatch` 通过 `isStaleContentCommandError` 忽略已删除节点的迟到命令，不再显示保存失败横幅。
3. 顶部错误横幅增加关闭按钮（`canvas-error-close`），点击清除错误。
4. 小地图补齐参考实现行为：选中节点且舞台较小时 112×84；选中节点的 Dock 会遮挡小地图时，按左侧是否有空位移动到左侧底部或右上；CSS 底部避让加入 `--agent-launcher-space`。
5. `GraphWorkspace` 两个互动影游入口改为显式分支：有 `onOpenInteractiveLast` 时只调用它，否则再回退到 `onOpenStudioPage("interactive")` / `onOpenWorkspaceTool("interactive")`；`InteractiveStoryWorkbench` 只在故事列表加载成功并真正切到 studio 后才把 `restoredRef.current` 置 true，确保 StrictMode 下第二次 effect 能完成恢复。

## 验证

- `test/canvas-rail.dom.test.tsx`：资产页签为 4 个 `.cc-chip`、无 `.cc-asset-upload-btn`、点击上传页签触发文件输入。
- `test/graph-workspace-interactions.test.tsx`：Dock 互动影游入口调用 `onOpenInteractiveLast` 且不调用 `onOpenStudioPage`；节点移除后迟到的自动尺寸回调不派发命令。
- `test/dispatch-errors.test.ts`：`node not found:` 归类为过期命令。
- `test/interactive-hub.dom.test.tsx`：新增 StrictMode 双 effect 下恢复上次故事的用例；`test/style-contract.test.ts` 通过；`bunx tsc --noEmit` 通过。

## 2026-12-26 修订：小地图保持右侧锚定

- **问题**：用户反馈「小地图展开后没有在右下角」。原实现遇到参数 Dock 遮挡时会把小地图移到左侧底部或右上角，离开右下角。
- **修订**：新增纯函数 `src/canvas/minimap-placement.ts`（`computeMinimapInset`）：默认不覆盖小地图时返回空串走样式表右下角定位；被 Dock 遮挡时保持 `right: 16px`，仅把 `bottom` 抬到 Dock 上方 `8px`（并在顶部留 12px 安全边），不再跳转左侧或右上角。`GraphWorkspace` 的避让 effect 先清除内联 `inset` 读取样式表基准 `bottom` 再计算，避免二次计算叠加。
- **验证**：`test/minimap-placement.test.ts` 覆盖无遮挡、右下角被 Dock 遮挡、Dock 占满整行、仅左侧遮挡四种情况；`bunx tsc --noEmit` 通过。
