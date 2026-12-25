# 上游「节点视觉 + 参数 Dock」事实包（ADR-0007 前置调研）

只读调研，不修改源码。上游参照快照：`D:\open-source-projects\opentv` 提交 `3f9b254a`。
配套 ADR 计划：`docs/adr/README.md` 0006（节点与参数 Dock，ADR-0006 改为前序限制补齐后顺延为 0007）。

## 1. 上游节点视觉结构（`web/src/components/canvas/nodes/NodeFrame.tsx`）

| 行号 | 事实 |
| --- | --- |
| 120-124 | 状态判定：`isActive = status==='running'`、`isQueued`、`isError = status==='error'` |
| 342-352 | 根节点类名：`otv-node` + 条件类 `otv-node-frameless` / `wide` / `selected` / `running` / `queued` / `error` / `stale` / `preflight-error`；`data-connect-target`、`data-connect-side` 用于连接目标高亮 |
| 360-398 | 浮在卡片外的头部 `.otv-node-eyebrow`：左 `.otv-node-eyebrow-left`（`.otv-node-eyebrow-icon` 12px 图标/加载旋转、`.otv-node-eyebrow-title`），右 `.otv-node-eyebrow-right`（`stale` 时 `.otv-node-stale-pill`、`.otv-node-eyebrow-meta`） |
| 400-409 | 悬停/激活时显示 `NodeActions`（`hovered || active`），连接拖拽或多选时隐藏 |
| 411-449 | 输入控制柄带 `.otv-handle-zone`（左侧磁吸热区）+ `.otv-handle.otv-handle-left.otv-handle-port`，端口内为 `+` 与 `.otv-handle-tooltip` |
| 452-458 | 主表面 `.otv-node-surface`（`frameless` 变体、`RecoverableMedia` 包裹媒体） |
| 460-470 | 生成中 `NodeGenerationOverlay`；上传中 `.otv-node-uploading-badge` |

`nodes/NodeActions.tsx`：

- 59-73：按钮顺序为「放大预览（有预览时）→ 运行此节点 → A/B 分支对比 → 复制节点 → 删除节点」；运行按钮按 `busy || queued || runDisabledReason` 禁用。
- 76-86：`NodeToolbar` 类名 `.otv-node-actions nodrag nopan`，`role="group"`。

`nodes/` 目录其余节点：`TextNode`、`ScriptNode`、`ImageNode`、`VideoNode`、`AudioNode`、`EditorNode`、`DirectorNode`、`Stage3DNode`（+ `Stage3DNode.css` 7.1KB）、`RecoverableMedia`、`NodeFrame`。

### 节点 CSS 位置（`web/src/components/canvas/workspace-panels.css`）

| 行号 | 规则 |
| --- | --- |
| 538 / 546 | `.otv-node` 根布局 / `.otv-node.wide` |
| 551 / 565 / 573 | `.otv-node-eyebrow` 浮头 / `-left` / `-icon` |
| 581-597 | `.otv-node.selected`、`:hover` 时浮头图标与标题着色 |
| 601 | `.otv-node-eyebrow-meta` |
| 621 / 637 | `.otv-node-actions` 工具条 / 末按钮 hover |
| 650 / 664 | `.otv-node-surface` / `.frameless` |
| 670 / 674 / 681 / 686 / 692 / 697 | hover / selected / running / queued / selected+queued / error 的表面边框与阴影 |
| 710-750 | 媒体舞台 `.otv-media-stage`、视频 HUD 显隐 |
| 826-885 | `.otv-node-clean-textarea`、`.otv-node-output-note`、`.otv-node-entity-tag`、`.otv-node-footer-actions`、`.otv-node-subtle-btn` |
| 978-1002 | `.otv-node-error-strip` / `-summary` |
| 1026-1070 | `.otv-handle` 悬停/选中显示与左右端口 |
| 1086 / 1096 | `.otv-param-dock-wrap` / `.otv-param-dock`（参数 Dock 起点） |

`web/src/components/canvas/canvas-enhancements.css`：

- 64-184：`.otv-node .otv-handle-port.react-flow__handle` 端口光标、按通道类型着色（`otv-port-ch-text|image|video|audio`）、兼容/不兼容/待处理状态。
- 206-218：端口磁吸 `[data-magnetic='true']`。
- 300-384：`.otv-node-surface` 增强样式、`[data-connect-target='true']` 连接目标高亮、`.otv-node.stale`。
- 438-462：`.otv-node-eyebrow-right`、`.otv-node-stale-pill`、`.otv-node-error-icon`。
- 471：`.otv-param-dock-wrap .otv-dock-run-btn` 主生成按钮。
- 477-491：`.otv-dock-prompt-shell` / `.otv-dock-prompt-rich` / `.otv-dock-prompt-paragraph`。

## 2. 上游参数 Dock 结构（`NodeParamDock.tsx`，176.6KB）

| 行号 | 事实 |
| --- | --- |
| 468 | `getModalityForNode(type)`：按节点类型决定模型页签（text / image / video / audio） |
| 680-697 | 文本类节点 Dock：`.otv-param-dock-wrap nowheel` → `.otv-param-dock.otv-param-dock-slim` → `.otv-dock-body`（699 `.otv-dock-textarea`） |
| 731-806 | `.otv-dock-footer-bar`：`.otv-dock-footer-controls`（预设/上传/画布参考/预设提示词按钮 `.otv-dock-inline-btn`，分隔线 `.otv-dock-sep`，展开提示词 `.otv-dock-ghost-pill` `data-testid="dock-expand-prompt-btn"`）与 `.otv-dock-footer-right` |
| 833-834 | 展开提示词遮罩 `.otv-dock-expanded-backdrop`（`data-testid="dock-expanded-backdrop"`） |
| 924 | `modelTab` 初始值由 `getModalityForNode` 决定 |
| 1180 | 节点输入校验 `validateCanvasNodeInputs` |
| 2336-2396 | 3D 场景 Dock：`.otv-dock-workbench-header` / `.otv-dock-workbench-badges` / `.otv-dock-workbench-actions`（优化提示词 `dock-optimize-prompt-btn`、打开 3D `dock-open-director-3d-btn`） |
| 2448-2488 | 剪辑器节点 Dock：`dock-run-btn`、`dock-open-video-editor-btn` |
| 2504 | 输出类节点 Dock 分支 |
| `dock-semantics.css` | 类集合：`.otv-dock-popover`、`.otv-dock-popover-presets`、`.otv-dock-preset-item-body`、`.otv-dock-presets-footer`、`.otv-dock-preset-tab-dot/-count`、`.otv-dock-visual-strip/-card/-value`、`.otv-dock-audio-tabs/-tag/-audio-tab-inner`、`.otv-model-row*`（模型列表行）、`.otv-empty-stage-*`（空状态） |

上游 Dock 截图基线：`docs/assets/node-param-dock.png`（含模型搜索浮层、生成按钮与预估成本）、`docs/assets/node-cost-details.png`（成本明细浮层）、`docs/assets/canvas-workspace.png`（Dock 在画布底部居中的完整形态）。

## 3. 插件现状

| 插件文件 | 行号 | 现状 |
| --- | --- | --- |
| `src/node/ContentNodeCard.tsx` | 302-320 | `ContentNodeCard` 为 React Flow 自定义节点；`showQuickToolbar = singleSelection || (hovered && selectionCount===0)` |
| 同上 | 414-430 | 根节点为 Tailwind `group relative h-full w-full overflow-visible`，头部使用 `ContentNodeHeader`，无 `.otv-node` / eyebrow / surface 结构 |
| 同上 | 438-458 | `NodeToolbar` 内为 Tailwind 圆角按钮条，按钮顺序：运行 → 图片编辑 → 锁定 → 复制 → 删除（与上游顺序/项不同） |
| 同上 | 108-300 | `Stage3DCardBody`、`EditorCardBody` 为节点专用卡片内容（内部 Tailwind） |
| `src/node/ContentNodeHeader.tsx` | 53-54 | 只有锁定/身份头部，无浮头 eyebrow |
| `src/node/NodeEditorPanel.tsx` | 22 | 选中节点的编辑面板以浮层容器承载（不是上游 `NodeParamDock` 结构） |
| `src/node/ContentNodeEditor.tsx` | 63 | 节点编辑表单入口；`SimpleContentNodeEditor` 115 |
| `src/node/ContentGeneratorComposer.tsx` | 70 | 生成器节点编辑主体（提示词/参考/模型参数），639 行 |
| `src/canvas/GraphWorkspace.tsx` | 78 | `nodeTypes = { contentNode: ContentNodeCard }` |
| 同上 | 1060-1152 | 工作区渲染：CanvasSubBar → 可平移容器 → ReactFlow（`nodeTypes`、`CanvasZoomControls`、`SelectionToolbar`、`AlignmentGuidesLayer`）→ GraphOverlayLayer；没有全局唯一的 `NodeParamDock` 渲染 |
| `src/canvas/selection-state.ts` / `ContentCanvasSelectionContext.tsx` | — | 当前多选状态由 React 上下文提供（`useContentCanvasSelectionCount`），可作为 Dock 仅单选的判断依据 |

结论：插件节点仍是「卡片内嵌编辑 + 悬浮小工具条」，与上游「浮头 eyebrow + 卡片表面 + 5 按钮 NodeActions + 画布底部统一的 NodeParamDock」结构不同。

## 4. 建议的 ADR 拆分（同步给 ADR-0007）

1. **节点视觉壳**：在 `ContentNodeCard` 套用 `.otv-node` / `.otv-node-eyebrow` / `.otv-node-surface` 与状态类；把 `ContentNodeHeader` 内容迁到 eyebrow 结构；工具条补 `放大预览 / 运行 / 分支（如无对应能力可省略并记录）/ 复制 / 删除` 的上游顺序与 `.otv-node-actions` 类；移植 `workspace-panels.css` 538-1070 与 `canvas-enhancements.css` 64-462 中与节点相关的规则到 `src/node/node-frame.css`（作用域限定在 `.content-creation-flow`）。
2. **参数 Dock**：新增 `src/canvas/NodeParamDock.tsx` + `node-param-dock.css`，在 `GraphWorkspace` 的画布底部居中渲染（仅单选且存在可编辑属性时显示）；复用现有 `ContentGeneratorComposer` / `ContentPromptEditor` / `ContentNodeEditor` 的数据回调（项目 `dispatch`、`onRunNode`、现有模型列表 `models`），外壳与布局按 `.otv-param-dock-wrap` / `.otv-param-dock` / `.otv-dock-body` / `.otv-dock-footer-bar` 对齐；Dock 样式移植 `workspace-panels.css` 1086 起与 `canvas-enhancements.css` 471-491、`dock-semantics.css` 中用得到的类。
3. **成本与校验显示**：生成按钮旁显示活动模型与预估成本（若无可靠成本数据，不伪造数字，按上游结构留出占位或隐藏并在 ADR 记录数据源缺口）。
4. **验收基线**：`node-idle.png`、`node-hover.png`、`node-light.png`、`node-status-example.png`、`node-cost-details.png`、`node-param-dock.png`、`canvas-workspace.png`。
5. **排除项**：A/B 分支对比、`ModelPicker` 中的账号/云端模型来源、Agent 提示词优化与发送给 Agent 的入口属于上游 AI/账号能力，不移植；如现有插件有等价宿主能力可按宿主接口接入。

## 5. 风险

- `NodeParamDock` 上游 176KB，包含模型可用性/账号/Agent/3D 场景等大量分支；直接整文件移植不可行，必须按插件现有数据模型重写外壳，复用本地生成器控件。
- 节点卡片当前被 `ContentNodeCard.tsx`（596 行）和多个卡片 Body 内联 Tailwind 样式控制；套 `otv-node` 时需避免 Tailwind 与 `.otv-node*` 规则相互覆盖，建议节点壳只负责外框/浮头/工具条，卡片内部保留现有 Tailwind 与业务组件。
- 现有测试 `test/content-node-card-performance.test.tsx`、`test/graph-workspace-interactions.test.tsx` 对节点 DOM/回调有断言，改动前需先运行确认基线。
