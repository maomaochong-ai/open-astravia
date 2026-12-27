# ADR 0043：浮层脱离活动面板、改编输出改为剪辑器节点、项目批量删除、封面回退与画布标签关闭语义

## 背景

插件运行在宿主活动面板内，面板自身的 transform / `contain: layout paint` 会把 `position: fixed` 的弹窗限制在面板范围内并裁切；媒体灯箱、确认弹窗等工作台浮层因此错位并污染宿主标签样式。同时本轮还有几处交互与参考实现不一致：

1. 弹层被面板捕获，需要统一挂到 `document.body` 顶层。
2. 短剧改编落地生成的最终输出节点是 `output` 类型，卡片不显示成片预览，点击入口与普通剪辑器节点样式不同。
3. 项目页只能逐个删除。
4. 资产卡片封面 URL 加载失败时出现破图图标。
5. 画布标签的叉号直接进入删除画布确认，语义应为「关闭标签」，画布仍保留并可从项目列表重新打开。

## 决策

### 1. 浮层统一经插件顶层宿主导出

- `src/canvas/plugin-portal.ts` 的 `getPluginPortalTarget()` 在 `document.body` 下创建并复用 `#content-creation-portal-root`，同时带上 `data-astravia-plugin-root="content-creation"` 以保留插件的 `@scope` 样式与设计 token；查找真实插件根时排除该宿主，未挂载插件根时返回 `null`，调用方内联渲染（测试、独立预览）。
- 新增 `src/canvas/PluginPortal.tsx`，接入 `MediaLightbox`、`BranchCompareDialog`、`CanvasInfoDialogs`、`ConfirmDialog`、`RemakeModal`、`ExportModal`、`ContentCreationPanel` 内的剪辑工作台 / 3D 导演台、`StudioProjectsView` 表单弹窗、`StudioAssetsView` 预览、`StudioSkillsView` 详情弹层。

### 2. 改编输出节点使用剪辑器类型

- `src/remake/remake-project.ts` 的最终输出节点 `kind` 改为 `editor`，保留 `aspectRatio` 与 `assetId`，镜头视频连线改为 `targetHandle: "media"`；`outputNodeId` 字段名与 `-output` 节点 id 不变，下游按 id 匹配的逻辑继续有效。

### 3. 项目页多选批量删除

- `StudioProjectsView` 为每张卡片增加勾选框，选中后显示选择条：全选 / 已选数量 / 取消选择 / 删除所选；删除经统一确认弹窗后按顺序逐个调用 `deleteProject`，全部成功后从列表与选中集合移除并提示删除数量。

### 4. 资产封面失败回退

- 资产页记录加载失败的封面 id，回退到内置静帧；画布素材抽屉抽出 `AssetThumb`，图片 / 视频加载失败时显示对应类型图标占位。

### 5. 画布标签叉号改为关闭

- 新增 `src/canvas/canvas-tab-store.ts`：按工作区在 `localStorage` 记忆已关闭的画布 id（`closeCanvasTab` / `restoreCanvasTab` / `closedCanvasTabIds`），并提供 `nextCanvasTabAfterClose` 选择关闭后要切换到的标签。
- 叉号只关闭标签并从标签栏隐藏，不删除画布；关闭当前活动标签时切到下一个打开标签；最后一个打开标签不可关闭；从项目侧栏或切换画布重新打开时恢复标签。面板中原先只服务于叉号的删除画布确认弹窗与状态随之移除（画布子栏仍保留独立的删除画布入口）。

## 影响

- 所有工作台与弹窗浮层在活动面板内定位正确，不再裁切或覆盖宿主标签样式。
- 改编落地与模板导入的剪辑器节点外观与入口一致，输出节点可直接显示成片封面。
- 画布标签关闭是可逆操作，误关不会丢失画布。

## 验证

- `bunx tsc --noEmit` 通过。
- 新增 `test/canvas-tab-store.test.ts`（关闭 / 恢复 / 工作区隔离 / 下一标签选择）。
- 扩展 `test/studio-pages.dom.test.tsx`（项目多选批量删除与封面加载失败回退）。
- 更新 `test/remake-project.test.ts`（输出节点为 `editor`）、`test/plugin-portal.test.ts` 与 `test/media-lightbox.dom.test.tsx`（顶层宿主导出契约）。
- 运行相关测试：plugin-portal、media-lightbox、remake-project、canvas-document-tabs、style-contract、remake-workspace、studio-pages、featured-templates、template-new-canvas、confirm-dialog、export-modal、canvas-subbar、canvas-dock、canvas-rail、graph-workspace-interactions、node-param-dock 全部通过。
