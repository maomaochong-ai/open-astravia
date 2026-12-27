# 模板新开画布标签、剪辑节点声音与画布流畅度

- 状态：已接受
- 日期：2026-12-25
- 关联：ADR 0025、ADR 0027

## 背景

用户反馈三个问题（Observed）：

1. 从模板库点击「使用模板」后没有新开画布标签，模板节点直接追加到上一个正在编辑的画布，覆盖/污染了当前工作流；画布顶部的文档标签没有关闭按钮，只能进切换菜单删除。
2. 导入模板后，剪辑工作台节点（`editor` 节点的成片预览）播放视频没有声音。
3. 打开画布后整体很卡顿（大模板 47–141 个节点时尤其明显）。

参考实现对照：参考实现模板应用会创建新项目（新画布），剪辑/成片节点播放视频不静音；参考实现用 React Flow 的 `onlyRenderVisibleElements` 并让视频缩略图由 `IntersectionObserver` 懒加载。

实测（CDP，开发壳）：此前 `onlyRenderVisibleElements={nodes.length > 24}` 在每次平移/缩放时都会卸载并重新挂载进入/离开视口的节点；一次滚轮缩放采样中 `getBoundingClientRect`、`querySelector`、`removeChild`、`appendChild`、`jsxDEV` 占满主要耗时——每个节点卡片较重（媒体、控件、自动测高），反复挂载代价极高。同时，大模板有 20–30 个远端视频节点，都会在挂载时立即创建 `<video preload="metadata">` 并请求远端媒体。

## 决策

### 1. 模板应用新开画布标签 + 标签关闭按钮

- `ContentStudioHub.handleUseTemplate`：应用带图模板时先调用 `workspace.createCanvas(cwd, 唯一名称)`（名称取模板标题，重名时追加 ` 2/3…`），在返回的新画布项目上准备命令并 `dispatch`，保持当前画布不再被改写。运行时没有 `createCanvas` 时退回原行为（测试桩/单画布存储）。
- 新增 `src/canvas/CanvasDocumentTabs.tsx`：从面板内联逻辑抽出画布文档标签；页面存在多张画布时每个标签带关闭按钮（`canvas-doc-tab-close-<id>`），点击不触发切换，而是打开确认对话框（复用 `ConfirmDialog` 与现有删除文案/节点数影响说明），确认后调用 `deleteCanvas`；同时支持 Enter/Space 切换。`canvas-doc-tab-*`、`role="tab"`、`aria-selected` 保持不变。

### 2. 剪辑节点成片预览恢复声音

- `EditorCardBody` 的预览 `<video>` 去掉写死的 `muted`，与参考实现 `EditorNode` 一致：点击播放时带音频播放（视频节点预览与剪辑工作台监听器原本就默认非静音，本次只修复编辑器节点卡片）。

### 3. 画布流畅度

- **移除 React Flow 元素虚拟化**：去掉 `onlyRenderVisibleElements`，节点保持挂载，平移/缩放只改变视口 transform，不再反复卸载/重挂节点卡片。存在性检查改为测试断言“未启用”。
- **媒体按视口懒加载**：新增 `src/node/use-near-viewport.ts`（`IntersectionObserver` + `rootMargin: 240px`，命中一次后保持；无 `IntersectionObserver` 的环境立即为真）。`ContentNodeSurface` 的图片/视频区域与 `EditorCardBody` 的成片预览在接近视口前不渲染 `<img>`/`<video>`，从而不请求远端视频元数据/图片；节点滚入视口后立即挂载并照常上报自然尺寸、自动调整节点尺寸。音频播放器与空态不受影响。
- 备选方案 `content-visibility: auto` 被否决：实测它会让被跳过的子树中的 `IntersectionObserver` 目标无法命中，导致媒体永不加载；且与 React Flow 的节点测量叠加后打开面板出现长时间阻塞。

## 后果

- 模板应用不再改写当前画布；每次应用会新增一个以模板标题命名的画布标签。画布标签可以直接关闭（带确认与节点数提示）。
- 剪辑工作台节点播放成片时带声音（需用户点击播放，符合浏览器自动播放策略）。
- 大模板打开时媒体创建与远端请求按可视区域延迟；平移/缩放不再触发节点卸载重挂。141 节点画布打开长任务从约 2.3s+1.6s 降到 <1s 级（开发构建观测）。
- 节点保持常驻后，内存占用随节点数线性增长；超大画布（数百节点）的进一步优化（节点级结构共享、只更新变更节点）留作后续。

## 验证

- 单测：`test/canvas-document-tabs.dom.test.tsx`（关闭按钮/确认回调/键盘切换/最后一张隐藏关闭）；`test/content-node-surface.test.tsx` 新增 IntersectionObserver 未命中时不创建 `<video>`、命中后挂载；`test/content-node-card-bodies.dom.test.tsx` 断言编辑器预览 `muted` 为 false；`test/featured-templates.dom.test.tsx` 新增模板应用到新画布（含重名去重）用例；`test/graph-workspace-interactions.test.tsx` 更新 React Flow 调优断言；`test/style-contract.test.ts` 覆盖 `.cc-tab-close`。
- 实机：0.1.70/0.1.71 重载后确认画布标签出现关闭按钮，点击弹出删除确认并显示节点数；`content-visibility` 移除后媒体懒加载正常登记；141 节点画布打开长任务记录见上。
