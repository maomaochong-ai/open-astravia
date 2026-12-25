# 0029 画布面板布局隔离与宿主活动栏稳定性

- **状态**：已接受（2026-12-25 修订：补充刷新竞态、Portal 边界与 CSS 单一规则）
- **决策日期**：2026-12-25
- **决策者**：内容创作插件维护者
- **关联**：[0011 节点 CSS 合同](0011-node-css-contract.md)

## 背景

使用内容创作插件后，刷新画布、拖动画布，或切换画布里的侧栏、工具条和其他选项时，宿主活动栏的
标签栏会抖动，对话输入框会先消失再出现。

根因在插件侧，由几件事叠加：

1. **画布列表刷新过频**：`ContentCreationPanel` 订阅 `workspace.subscribe(cwd)` 后，每次回调都重新
   调用 `workspace.listCanvases(cwd)`，并把结果直接 `setCanvasState(next)`。节点拖动、画布平移缩放、
   保存状态变化都会触发这条订阅；`listCanvases` 返回新对象，于是整块面板（画布标签栏、工作区、底部
   输入栏）被高频重渲染，布局在相邻帧之间来回变化。
2. **刷新没有请求序号**：加去抖后，快速连续切换/增删画布时早发起的 `listCanvases` 仍可能后返回，
   覆盖较新的画布列表。
3. **插件根容器没有布局边界**：`.otv-canvas-root` 只有 `h-full`，没有 `width/height` 约束、
   `overflow: hidden` 与 CSS containment。画布内部工具条、侧栏抽屉、底部栏展开收起时，插件内容的
   固有尺寸会反馈给宿主活动栏的 flex 布局，宿主标签栏和相邻的对话输入区随之重排。
4. **Portal 兜底逃逸**：`plugin-portal.ts` 在找不到插件根节点时退回 `document.body`，插件 scoped
   CSS 失效，还会把未受控浮层挂到宿主 DOM 上。
5. **CSS 规则重复**：`.otv-canvas-bottom-bar` 在 `styles/global-base.css` 的排版分组与
   `canvas/canvas-workspace.css` 的布局规则各有一份顶层定义，违反 0011 的单一规则合同。

## 决策

1. **面板根容器是自洽的布局边界**：`.otv-canvas-root` 固定 `position: relative; width/height: 100%;
   min-width/min-height: 0; overflow: hidden; overscroll-behavior: contain; contain: layout paint;`。
   面板内部任何尺寸变化只在自身盒内生效，不再向宿主活动栏或对话区传递。
2. **画布列表刷新收敛为一条受控路径**：`workspace.subscribe` 回调只调度 80ms 去抖刷新；每次请求
   递增 generation 序号，只有最新一次响应可以 `setCanvasState`；写入前再按
   `activeCanvasId + 画布 id/name` 签名比较，签名不变不写状态。节点拖动与平移缩放因此不再产生
   状态更新。
3. **Portal 只落在插件根节点内**：`getPluginPortalTarget()` 返回插件根节点或 `null`；调用方
   （分支对比、画布信息弹窗、媒体灯箱）在没有根节点时改为内联渲染，不再退回 `document.body`。
4. **同一顶层 CSS 规则只定义一次**：删除 `global-base.css` 中重复的 `.otv-canvas-bottom-bar`
   排版分组入口，排版由 `canvas-workspace.css` 的单一定义负责，与 0011 对齐。
5. **节点摆放测试跟随几何常量**：prompt 节点宽度调整为 292 后，语义操作位置契约改为
   `10 + 292 + 80 = 382`，并在测试中注明来源。

## 备选方案

- **只在宿主侧加大 clamp 或隐藏滚动条**：症状会变形而不是消失，插件内部布局变化仍会持续打穿宿主
  布局，其他插件也会遇到同样问题。
- **让插件暴露更细粒度的订阅通道（画布列表专用事件）**：长期方向，但改动跨存储层与面板订阅协议；
  签名去抖 + generation 序号已能消除重渲染与竞态，后续有第二个消费者时再引入专用事件。
- **在画布操作时不触发 workspace 通知**：会破坏保存状态与历史栈的一致性，不可取。
- **保留 Portal 的 `document.body` 兜底**：在宿主重组装或测试环境里会让浮层丢样式并污染宿主 DOM，
  内联降级更安全。

## 后果

- 插件面板的布局变化不再影响宿主活动栏标签栏与对话输入区；切换画布侧栏/选项时不再出现输入框闪现。
- 画布拖动期间 `listCanvases` 从「每次状态变化一次」降为「每 80ms 最多一次，且列表未变不更新状态」，
  旧响应不会覆盖新状态。
- 新增插件 UI 必须挂在 `.otv-canvas-root` 之内并遵守该容器尺寸约束；浮层统一走 `plugin-portal.ts`
  且接受根节点缺失时的内联降级。不要再把内容 portal 到 `document.body`。
- 仍待处理（不阻塞本决策）：`RemakeWorkspace.tsx` 等超大组件按职责拆分，以及随用户自定义
  OpenAI 兼容端点而保留的 `network.allowedHosts: ["*"]` 权限评估。

## 参考

- 源码：`src/styles/global-base.css`、`src/panel/ContentCreationPanel.tsx`、`src/canvas/plugin-portal.ts`
- 测试：`test/canvas-alignment-contract.test.tsx`、`test/media-lightbox.dom.test.tsx`、
  `test/agent-operations.test.ts`
