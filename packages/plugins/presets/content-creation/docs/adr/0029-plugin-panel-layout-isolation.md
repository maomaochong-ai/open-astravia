# 0029 画布面板布局隔离与宿主活动栏稳定性

- 状态：已接受
- 日期：2026-12-25

## 背景

使用内容创作插件后，刷新画布、拖动画布，或切换画布里的侧栏、工具条和其他选项时，宿主活动栏的
标签栏会抖动，对话输入框会先消失再出现。

根因在插件侧，由两件事叠加：

1. **画布列表刷新过频**：`ContentCreationPanel` 订阅 `workspace.subscribe(cwd)` 后，每次回调都重新
   调用 `workspace.listCanvases(cwd)`，并把结果直接 `setCanvasState(next)`。节点拖动、画布平移缩放、
   保存状态变化都会触发这条订阅；`listCanvases` 返回新对象，于是整块面板（画布标签栏、工作区、底部
   输入栏）被高频重渲染，布局在相邻帧之间来回变化。
2. **插件根容器没有布局边界**：`.otv-canvas-root` 只有 `h-full`，没有 `width/height` 约束、
   `overflow: hidden` 与 CSS containment。画布内部工具条、侧栏抽屉、底部栏展开收起时，插件内容的
   固有尺寸会反馈给宿主活动栏的 flex 布局，宿主标签栏和相邻的对话输入区随之重排。

## 决策

1. 插件面板根容器（`.otv-canvas-root`）成为自洽的布局边界：
   - `position: relative; width: 100%; height: 100%; min-width: 0; min-height: 0;`
   - `overflow: hidden; overscroll-behavior: contain;`
   - `contain: layout paint;`
   面板内部任何尺寸变化只在自身盒内生效，不再向宿主活动栏或对话区传递。
2. 画布列表刷新收敛为一条受控路径：`workspace.subscribe` 的回调只调度 80ms 去抖刷新；
   刷新结果先用 `activeCanvasId + 画布 id/name` 的签名比较，签名不变就不 `setCanvasState`。
   节点拖动、平移缩放等非画布列表变化因此不会产生状态更新与重渲染。

## 备选方案

- **只在宿主侧加大 clamp 或隐藏滚动条**：症状会变形而不是消失，插件内部布局变化仍会持续打穿宿主
  布局，其他插件也会遇到同样问题。
- **让插件暴露更细粒度的订阅通道（画布列表专用事件）**：长期方向，但改动跨仓库存储层与面板订阅
  协议；签名去抖已能让现有订阅不再打穿渲染，后续有第二个消费者时再引入专用事件。
- **在画布操作时不触发 workspace 通知**：会破坏保存状态与历史栈的一致性，不可取。

## 后果

- 插件面板的布局变化不再影响宿主活动栏标签栏与对话输入区；切换画布侧栏/选项时不再出现输入框闪现。
- 画布拖动期间的磁盘 `listCanvases` 调用从「每次状态变化一次」降为「每 80ms 最多一次，且列表未变
  时不再更新状态」。
- 新增插件 UI 必须挂在 `.otv-canvas-root` 之内并遵守该容器的尺寸约束；不要把内容 portal 到
  `document.body`（见 `plugin-portal.ts`）。
