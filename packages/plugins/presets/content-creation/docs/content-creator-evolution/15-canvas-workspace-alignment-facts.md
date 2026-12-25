# 内容创作插件画布页 × 上游 opentv 画布页对齐事实包（ADR 前置调研）

只读调研，未修改源码。上游快照：`D:\open-source-projects\opentv` 提交 `3f9b254a`。插件快照：当前工作区 `packages/plugins/presets/content-creation`（工作区存在未提交改动，本文以当前磁盘源码为事实源）。配套用例/基准：互动影游模块（ADR-0113/0116、ADR-0141 叙述的「整模块移植上游」）。

> 对齐基准的硬证据：插件 `src/interactive/interactive.css` 与上游 `web/src/components/interactive/interactive.css` **字节完全一致**（两者 SHA-256 均为 `0FF72ABCAD3AEB4BCBF6F83517AD8DD88FE705B499C1DAD8384EDC6F747B42F0`，长度均 28550），且在 `src/styles/index.css:43-45` 被直接引入；互动影游页面 TSX 使用 `.otv-ig-*` 上游类名（如 `src/interactive/InteractiveStudioView.tsx:487,494,566`）。画布页目前的 CSS/TSX 则是拆分、重写、Tailwind 混写的另一套实现。

---

## 1. 结论摘要

1. **画布壳层不是上游结构**：插件没有 `.otv-workspace` / `.otv-canvas-stage` 壳层（相关类在上游画布 CSS 中存在，在插件全源码中不存在），用 `ContentCreationPanel` 的文档标签行 + `GraphWorkspace` 的「绝对定位 rail + 内层 `margin-left`」模拟布局；与上游 flex 工作区 + 圆角画布舞台不一致。
2. **CSS 是局部改写/复制，不是上游样式合同**：对照上游 5 个画布/壳层 CSS（`workspace-panels.css`、`canvas-enhancements.css`、`dock-semantics.css`、`chrome/canvas-subbar.css`、`drawers/floating-drawers.css`）共 482 个非 Agent 相关 `.otv-*` 类，插件缺 249 个；插件自身 CSS 存在 **54 个重复选择器定义**，例如底部工具栏在 `canvas-menus.css:7` 与 `canvas-workspace.css:162` 两处定义。
3. **底栏功能集完全不同**：插件底栏 `CanvasDock` 放了撤销/重做（与顶栏 `CanvasSubBar` 重复）、快速建节点按钮、三个视图按钮、缩放 -/%/+ 和独立小地图按钮；上游 `CanvasBottomBar` 是「选择/抓手 → 输入设备 → 视图切换 Popover → 自动布局 → 缩放 Popover(滑块+预设+适应+小地图) → 运行按钮(+作用域)」。
4. **节点视觉与交互只覆盖了表面**：插件节点根类只有 `selected/running/queued/error`，无 `otv-node-frameless/wide/stale/preflight-error/data-connect-target/data-connect-side`；所有节点硬编码 `frameless`；端口无兼容/不兼容高亮、无磁吸、无点击端口快速连接、无拖到空白草稿线；工具条按钮集合与顺序也和上游 `NodeActions` 不同。
5. **Dock 是简化外壳**：插件 `NodeParamDock` 只有 prompt / asset / generator / stage3d 分支，`editor` 节点直接 `return null`；generator 控件用本插件自写 Tailwind + `DropdownMenu`；缺少上游的模型 Picker（搜索/页签/兼容性）、预设 Popover、参考槽位、视觉快捷条、成本预估、节点锚定定位与 `data-*` 状态属性。
6. **存在可复现的功能问题**（详见 §4）：抽屉固定/浮动/展开状态与画布宽度脱节（浮动抽屉也推挤画布、pin/expand 实际不改变布局、故事板模式仍保留偏移）；新建节点位置按 `nodeCount * 18` 漂移；`editor` 节点无参数 Dock；锁定节点仍可被工具条/右键/多选删除；空态 5 张卡放进 4 列网格；右键菜单按 190px 宽做边界钳制而实际 CSS 宽 228px；故事板模式隐藏 SubBar/文档标签但上游保留 SubBar。

---

## 2. 基准对照：互动影游页「对齐」意味着什么

| 事实 | 证据 |
| --- | --- |
| 互动影游样式与上游字节一致 | 插件 `src/interactive/interactive.css` 与上游 `web/src/components/interactive/interactive.css` SHA-256 相同，28550 bytes |
| 样式直接以原名进入样式总入口 | 插件 `src/styles/index.css:43-45` 直接 import `ig-ui.css` / `interactive.css` / `interactive-hub.css` |
| 页面结构沿用上游类名 | 插件 `src/interactive/InteractiveStudioView.tsx:487`（`otv-ig-studio`）、`:494`（`otv-ig-topbar`）、`:566`（`otv-ig-segmented`） |
| 上游同类页面 | `opentv/web/src/components/interactive/InteractiveStudioView.tsx:522`（`otv-ig-studio`）、`:530`（`otv-ig-topbar`） |

**推论**：画布页要「达到互动影游页面同等对齐水平」，验收标准应是「画布页的 DOM 结构与类名合同对应上游画布组件，样式以 token 化 `.otv-*` 类为主；插件差异只应出现在宿主适配层（数据/API/i18n），而不是另起一套布局与交互」。

---

## 3. 逐项差异事实与证据

### 3.1 页面壳层与布局

| 维度 | 上游（`opentv/`） | 插件（`content-creation/`） | 差异 / 问题 |
| --- | --- | --- | --- |
| 工作区壳层 | `web/src/layouts/WorkspaceLayout.tsx:505-562`：`CanvasSubBar`（非 interactive）→ `.otv-workspace` → `LeftToolRail`（非 storyboard/interactive）→ `.otv-canvas-stage` → `Outlet` | `src/panel/ContentCreationPanel.tsx:614-620` 外层 flex；`:621-669` `.otv-canvas-doc-tabs` + `.otv-row1-tabs`；`:670-676` `<main>` 内直接 `GraphWorkspace`；`:746-875` 工作台/Studio 以绝对定位覆盖层叠在画布上 | 插件无 `.otv-workspace`/`.otv-canvas-stage` 结构；画布没有上游的圆角内嵌舞台与左上 rail 的分层语义 |
| 壳层 CSS | `web/src/styles/global.css:2184-2214`：`.otv-workspace` flex 行布局、`padding: 0 8px 8px 0`；`.otv-canvas-stage` `border-radius`/`border`/`overflow: hidden`/`container-type: inline-size` | 插件无对应类定义；CSS 扫描 `.otv-workspace` 0 命中 | 画布容器圆角、边界、容器查询缺失；插件用 `canvas-flow` 容器名（`src/canvas/flow-stage.css:5-14`） |
| 顶栏显示条件 | `WorkspaceLayout.tsx:508`：`viewMode !== 'interactive' && <CanvasSubBar>`；storyboard 仍显示顶栏；左 rail 在 storyboard 隐藏（`:518`） | `GraphWorkspace.tsx:1264-1285`：`viewMode === "canvas"` 才渲染 `CanvasSubBar`；`ContentCreationPanel.tsx:621` 在 `storyboardViewActive` 时隐藏文档标签；`GraphOverlayLayer.tsx:276,287` storyboard 隐藏 rail 与抽屉 | 进入故事板后插件丢失顶栏与文档标签/画布切换入口；上游保留顶栏 |
| 文档标签行 | 上游 row1 是项目标签 `ProjectTabBar`（`RootLayout.tsx:445`）；row2 的 `CanvasSubBar` 只承载当前画布与画布切换器 | 插件自制 `.otv-canvas-doc-tabs`/`.otv-row1-tabs` 放在画布上方，把画布与互动影游故事混排（`ContentCreationPanel.tsx:621-669`）；CSS `canvas-subbar.css:566-627` | 插件复用了上游 row1 tabs 的样式名，但语义是「画布/故事文档标签」，与上游行结构不同；需在 ADR 明确这是宿主适配还是重构掉 |
| 左 rail 定位 | `.otv-rail` 是 workspace flex 子项（`workspace-panels.css:6-18`） | 插件改为绝对定位贴画布左缘（`canvas-rail.css:8-25`），并在内层 div 用 `marginLeft: sidePanelOpen ? calc(rail + drawer + 20px) : rail`（`GraphWorkspace.tsx:1295-1298`） | 布局变成「rail 绝对定位 + 画布 margin 推挤」的补偿结构，直接导致下方抽屉功能问题 |
| 抽屉固定/浮动 | `WorkspaceLayout.tsx:175-180` 判断 drawer 是否在流内；`.otv-drawer` / `.otv-drawer-floating` 由 `drawers/floating-drawers.css:6-45` 定义；`FloatingDrawerShell.tsx:96-168` 由 store 控制 pinned/expanded | `GraphOverlayLayer.tsx:165-166` 本地 state 持久化 pin/expand；`:199-201` 仅把 `sidePanel !== null` 报给上层；`canvas-rail.css:279-294` 明确写「pinned keeps the floating geometry」且仍为 `position: absolute`；`GraphWorkspace.tsx:1297` 不论 pinned/expanded 都用固定 `--otv-drawer-w` 推挤 | **功能问题**：① 浮动抽屉打开也推挤画布（应覆盖画布）；② pinned 与 floating 几何一致，pin 只改变是否自动关闭；③ expanded 到 540px 时画布仍按基础 drawer 宽推挤，抽屉覆盖画布；④ 切到 storyboard 后抽屉不再渲染但 `sidePanel` 状态仍为 true，画布仍保留左侧偏移 |
| 抽屉关闭规则 | `FloatingDrawerShell.tsx:39-78`：pinned 不监听关闭；Esc/外点排除 `.otv-od-positioner`、`.otv-modal-backdrop`、`.otv-lightbox-backdrop` | `FloatingDrawerShell.tsx:21-49`：pinned 不监听；外点排除 `.otv-popover` 等 | 基本逻辑一致，但插件额外把 `.otv-popover` 列入排除，与上游 `.otv-od-positioner` 等价 |

### 3.2 顶栏 CanvasSubBar

| 维度 | 上游（`web/src/components/chrome/CanvasSubBar.tsx`） | 插件（`src/canvas/CanvasSubBar.tsx`） | 差异 |
| --- | --- | --- | --- |
| 左侧品牌 | `:315-323` `.otv-brand-emblem` + 品牌标记 | 无品牌块 | 插件无品牌标识；宿主适配可接受，但需在 ADR 说明 |
| 当前画布/新建/切换 | `:364-512` 当前画布 `.otv-current-canvas`（`:365-368`）、新建按钮（`:370-393`）、切换 Popover（`:394-512`）；重名画布显示序号 `#n`（`:435-467`） | `:213-357` 当前画布按钮、新建按钮、切换 Popover；重名时无序号区分；重命名用行内输入（`:268-287`），上游走 Rename 对话框（`:478-483`） | 缺失重名画布编号；重命名交互不同；上游新建有 loading 状态（`:378`），插件无 |
| 右侧撤销/重做 | `:515-550` 仅在此处 | `CanvasSubBar.tsx:360-381` 与 `CanvasDock.tsx:73-78` 两处都有 | 插件重复入口；上游底栏没有撤销/重做 |
| 同步状态 | `:552-577` 同步失败可重试 `retry-canvas-save`、同步状态 pill | 无 | 缺失保存失败重试与同步状态反馈 |
| 任务队列 | `:604-870` 任务按钮打开 Popover，列出排队/运行中任务、视频订单，支持停止/取消（`:694-697,776-793,844-847`） | `:383-413` 仅显示活动任务数，点击 `onFocusNodes` 聚焦节点 | 缺失任务列表、取消/停止任务能力 |
| 导出/分享 | `:946-990` 分享包 `share-bundle-btn`、导出设置 `export-settings-btn` | `:415-427` 导出按钮；`ContentCreationPanel.tsx:1283` 实际映射到打开时间线编辑器 | 语义不一致：插件「导出」是打开编辑器，不是导出/分享 |
| 更多菜单 | `:1000-1130` 撤销/重做、任务、保存模板、分享、模型入口等 | `:428-598` 布局（适应内容/重置缩放）、任务聚焦、工作区、remake、编辑器和模板、设置 | 菜单项来源不同：插件把「布局/工作区/工具导航」塞进更多菜单，上游对应能力在底栏/左侧 rail/宿主壳层 |
| 删除确认 | `:1140-1186` 复用 `ConfirmDialog` 结构 | `:602-641` 复用 `ConfirmDialog`，并有 `delete-canvas-confirm-dialog` | 基本对齐，可保留 |

### 3.3 底栏 CanvasDock vs CanvasBottomBar

| 维度 | 上游 `web/src/components/canvas/CanvasBottomBar.tsx` | 插件 `src/canvas/CanvasDock.tsx` | 差异 / 问题 |
| --- | --- | --- | --- |
| 工具组 | `:125-152` 选择/抓手两个 `otv-editor-toggle` 按钮 | `:69-78` 选择/抓手 + 撤销/重做 + 自动布局 | 插件把撤销/重做混入底栏；自动布局顺序不同 |
| 输入设备 | `:104-108,154-221` 输入模式按钮（auto/trackpad/mouse）Popover | 无 | 完全缺失；上游有独立滚轮/触控板引擎（`CanvasWorkspace.tsx:1643-1730`） |
| 视图切换 | `:226-313` 单个视图按钮 + Popover（canvas/storyboard/interactive，带当前项勾选） | `:133-171` 三个并排按钮（canvas/storyboard/interactive） | 交互形态不一致；插件无 Popover、无 `switch-view-interactive` testid |
| 自动布局 | `:315-327` 图标按钮 `canvas-auto-layout-btn` | 在 `dockItems` 中（`CanvasDock.tsx:76`） | 位置/顺序不同 |
| 缩放 | `:331-442` Popover：25–200 滑块、50/75/100/125/150 预设、适应视图、小地图开关（`:378-440`） | `:209-243` 三个按钮 -/百分比（点击适应）/+；小地图为独立按钮 `:244-259` | 缺失滑块与预设、缺失 Popover；小地图入口位置不同 |
| 运行 | `:444-516` 底栏内运行按钮：运行全部/当前分支、运行中 spinner、禁用原因 `canvas-run-reason`、分支作用域 Popover | `GraphOverlayLayer.tsx:837-847` 独立 `.otv-run-all-btn` 浮在右下角；`ContentCreationPanel.tsx:321-335` 只在错误时 toast；无运行中/禁用原因/作用域 | 插件底栏无运行按钮；运行按钮无状态、无禁用原因；CSS 还为此在 `canvas-workspace.css:162-176,240-245` 预留 `--otv-run-all-reserve` 空间 |
| CSS 归属 | `workspace-panels.css:1584-1625` | 同类规则在 `canvas-menus.css:7-86` 与 `canvas-workspace.css:162-238` 重复定义 | 同一选择器两份规则，维护与级联顺序不可预测 |
| 快捷建节点 | 底栏没有快速建节点；节点创建来自左 rail 的 Add 抽屉与双击画布 Spawn Picker | `CanvasDock.tsx:9,65-86` 底栏放 5 个快捷建节点按钮 + 「更多」打开全部节点网格（`:112-131`） | 功能集自行发明，与上游节点创建入口（`LeftToolRail.tsx:68`、`CanvasWorkspace.tsx:2365-2473`）不一致 |

### 3.4 画布交互、菜单与连接

| 维度 | 上游事实 | 插件事实 | 差异 / 功能问题 |
| --- | --- | --- | --- |
| 双击空白创建 | `CanvasWorkspace.tsx:2113-2125` 用 320ms 双击计时 → `openSpawnPickerAt`；`:2365-2473` 可搜索 Spawn Picker，含节点列表、上传、生成历史、键盘 Enter 添加 | `GraphWorkspace.tsx:884-895` 用 `event.detail === 2` → `openCanvasMenu`；`NodeLibrary.tsx:177-234` 是静态 8 项 `CanvasCreateMenu`，无搜索/上传/历史 | 双击判定对触屏/某些指针事件不稳；创建菜单能力差距大 |
| 新建节点定位 | `CanvasWorkspace.tsx:2387-2389,2526` 直接把 flow 坐标传入 `addNode` | `GraphWorkspace.tsx:469-486` 把 `requestedCenter` 当中心，再叠加 `offset = project.graph.nodes.length * 18`；`addAssetToCanvas` 同样 `:515-516` | **功能问题**：节点越多越偏离点击位置（20 个节点时偏移 360px）；重复点击底栏快捷节点也会逐个漂移 |
| 画布右键菜单 | `CanvasWorkspace.tsx:2126-2183` 传 pane/node/edge 目标；`CanvasContextMenu.tsx:60-67` 创建项；`:142-230` Pane 创建节点/粘贴/自动布局/适应视图/运行 stale；`:233-330` 节点运行此节点/运行下游/A-B 分支/复制/创建副本/删除；`:332-347` 连线删除 | `GraphOverlayLayer.tsx:848-899` 画布右键只开创建菜单（`CanvasCreateMenu`），节点右键只有复制/锁定/删除（`CanvasContextMenu.tsx:52-98`），连线只有删除（`:107-129`） | 缺少粘贴/自动布局/适应视图/运行节点/运行下游/A-B 分支；节点菜单缺运行类操作 |
| 菜单边界钳制 | 上游按实际目标传 stage 尺寸/位置并由组件内部布局 | `GraphWorkspace.tsx:88` `CONTEXT_MENU_SIZE = { width: 190, height: 132 }`，但 `canvas-menus.css:139` 实际 `.otv-ctx-menu { width: 228px }` | **功能问题**：靠近右边缘时菜单可溢出容器约 38px |
| 多选工具条 | `MultiSelectBar.tsx:15-24,39-148`：对齐（左/顶/垂直居中/水平等距）、主按钮「批量运行」、复制、删除、取消 | `SelectionToolbar.tsx:40-136`：对齐下拉（左/水平居中/右/顶/垂直居中/底）、行/列/网格布局、锁定、复制、删除、取消 | 插件多布局/锁定但**缺「批量运行所选」**；对齐项与上游不同；样式混用 Tailwind 分割线（`:63,87,123`）与 `.otv-multiselect-bar` |
| 端口/连接 | `NodeFrame.tsx:189-235` 计算 compatible/incompatible；`:237-274` 磁吸；`:289-337` 点击端口 `onPortQuickAdd`；`:411-449,600-642` 只有有输入/输出才渲染端口；`CanvasWorkspace.tsx:2211-2233` 拖到空白草稿线 | `ContentNodeHandle.tsx:30-84` 左右端口总是渲染（`ContentNodeCard.tsx:823-846`），无磁吸/无兼容类/无点击回调；`GraphWorkspace.tsx:652-697` 只靠 `onConnectEnd` 打开创建菜单；全源码无 `data-connect-target`/`data-connecting`/`draftLine` | 缺失点击端口建节点、拖空白视觉反馈、端口兼容高亮与磁吸；无输入节点左侧仍显示 `+` 手柄 |
| 画布滚动条 | `CanvasWorkspace.tsx:2573-2579` `CanvasScrollbars`；`workspace-panels.css:345-413` Mac 风格双向覆盖滚动条 | 无 `CanvasScrollbars`；源码搜索无 `otv-canvas-sb-*` | 缺失双向滚动条 |
| 工作流校验/错误提示 | `CanvasWorkspace.tsx:2061-2090` 顶部 workflow error toast（定位节点/下一个）；`CanvasBottomBar.tsx:118-123` 运行禁用原因 | 只有 `ContentCreationPanel.tsx:616-620` 全局错误条；运行失败靠 `runtime.notify`（`:321-335`） | 无节点级工作流校验/错误定位/运行前禁用原因 |
| 缩放范围 | 上游 `CanvasWorkspace.tsx:2194-2195` minZoom 0.08 / maxZoom 3；禁用默认滚轮缩放（`:2190-2192`）并自建滚轮引擎（`:1643-1730`） | `GraphWorkspace.tsx:1331-1333` 使用 `canvas-viewport.ts:8-12` min 0.1 / max 4，未关闭 React Flow 默认 `zoomOnScroll` | 交互与范围不同；插件无输入模式，且快捷键面板声称 Wheel/Pinch 缩放（`CanvasInfoDialogs.tsx:113-115`），与上游输入引擎不一致 |

### 3.5 节点卡片（ContentNodeCard vs NodeFrame + NodeActions + 各节点）

| 维度 | 上游事实 | 插件事实 | 差异 / 问题 |
| --- | --- | --- | --- |
| 根节点类/状态 | `NodeFrame.tsx:342-354`：`otv-node` + `otv-node-frameless/wide/selected/running/queued/error/stale/preflight-error` + `data-connect-target`/`data-connect-side` | `ContentNodeCard.tsx:648-660`：`otv-node` + `selected/running/queued/error`；无 `otv-node-frameless`/`wide`/`stale`/`preflight-error`/connect data 属性 | 缺 stale（内容过期重新生成）、preflight-error（校验错误）、连接目标倾斜/流光高亮；CSS `opentv-node.css` 也无 `.stale`/`.preflight-error`/`[data-connect-target]`（全源码 0 命中） |
| 表面类 | `NodeFrame.tsx:452` `otv-node-surface`，仅 `mediaFrameless` 时加 `frameless`；各节点按需传（`ImageNode.tsx:120`、`VideoNode.tsx:261`、`EditorNode.tsx:302`、`TextNode.tsx:61,105`） | `ContentNodeCard.tsx:764` 对所有节点固定 `otv-node-surface frameless` | 所有节点都变成无内边距表面；prompt/Stage3D/editor 等按上游应有内边距/卡片内边距结构 |
| 浮动工具条 | `NodeActions.tsx:59-73` 顺序：放大预览（有预览时）→ 运行此节点 → A/B 分支对比 → 复制节点 → 删除节点；`:31-56` 根据视口位置动态 offset/shift；`NodeFrame.tsx:400-409` 在 `!activeConnect && !isMultiSelect && (hovered || active)` 时显示 | `ContentNodeCard.tsx:685-759` 顺序：预览 → 运行（仅生成器）→ 图片编辑 → 锁定 → 复制 → 删除；`:513-514` 固定 `QUICK_TOOLBAR_OFFSET = 44`；`:533-534` 显示条件 `singleSelection || (hovered && selectionCount === 0)` | 按钮顺序/集合不同：缺 A/B 分支；多「图片编辑/锁定」；连接拖拽中不隐藏；固定 offset 未避让节点 eyebrow/视口边缘 |
| 悬停/选中态 | `NodeFrame.tsx:355-356` hover 状态驱动 eyebrow/工具条；CSS `workspace-panels.css:581-597,670-698`；`canvas-enhancements.css:300-362` 连接目标态 | `opentv-node.css:46-64,121-150` 复刻了 selected/hover/running/queued/error，但缺 `data-connect-target`、`.stale`、`.preflight-error`；`ContentNodeCard.tsx:521,591-599` 120ms 悬停关闭定时器 | 基础态一致，但扩展态与连接交互态缺失；悬停工具条有 120ms 关闭延迟 |
| eyebrow 浮头 | `NodeFrame.tsx:360-398`：左图标（running/uploading 转圈、queued 时间图标）、标题含错误序号 `#n`；右 stale pill、eyebrowRight meta | `ContentNodeHeader.tsx:30-66`：左侧图标/标题，右侧 meta（尺寸/状态/锁定按钮）；running 无 spinner 图标、queued 无时间图标、无 `#n` 错误序号、无 stale pill | 浮头信息与状态图标缺失；插件把锁定按钮放在 eyebrow 右侧，上游无此按钮 |
| 错误展示 | `NodeFrame.tsx:477-598` 在卡片**下方**展示完整错误带：错误摘要、拒绝输入「编辑」按钮、充值/升级/重新登录/配置密钥 CTA | `ContentNodeSurface.tsx:418-427` 生成阶段失败只在媒体舞台右上角渲染小错误条；`:365-380` 仅图片加载失败有 retry；非媒体节点无节点级错误带 | 错误可见性/可恢复动作严重弱于上游；错误条布局位置也不同 |
| Prompt 节点 | `TextNode.tsx:136-160` 非空时卡片内直接 `<textarea class="otv-node-clean-textarea">` 可编辑；`:65-135` 空态「自己编写/文生视频/图片反推/文字生音乐」 | `ContentNodeSurface.tsx:272-318` 非空时只渲染只读 `<p class="line-clamp-6">`，双击请求聚焦 Dock；`:294-302` 空态 RichEmpty 仅两条建议 + 提示 | 提示词节点从「卡片内直接编辑」退化为「只读预览 + Dock 编辑」；与上游节点交互不同 |
| 媒体舞台 | `ImageNode.tsx:125-175` / `VideoNode.tsx` / `AudioNode.tsx:98-170` 使用 `.otv-media-stage`、`resolveMediaStageLayout` 计算宽高比、可恢复媒体、播放器轨道/波形/静音 | `ContentNodeSurface.tsx:328-428` 使用 Tailwind `relative h-full w-full [container-type:size]` + 内联 clamp 样式（`:43-51,277`）；图片 `object-contain`；`ContentAudioPlayer.tsx` 自建播放器 | DOM/类名与布局计算不同；节点内容大量 Tailwind 与内联样式，与 `.otv-*` token 体系混用（同 ADR-0141 指出的问题） |
| 节点尺寸 | `workspace-panels.css:538-548` `.otv-node { width:380px }`、`.wide { width:440px }`；媒体节点由内容/自然尺寸计算 `widthOverride`（`ImageNode.tsx:64-71,121`） | `src/node/geometry.ts:7-34` 固定比例表（16:9=520×293，1:1=420×420 等），`toContentFlowNodes` 用 `node.width ?? fallback`（`graph-flow-adapters.ts:85,121-124`） | 尺寸策略不同；上游媒体宽度可随素材比例/自然尺寸自适应，插件只认初始比例表；`.wide` 变体不存在 |
| 拖入/上传 | `NodeFrame.tsx:469-474` 上传中角标 `.otv-node-uploading-badge`；各节点处理 drop | `ContentNodeCard.tsx:600-635,808-821` 支持 appending drop；SVG/虚线 drop 覆盖用 Tailwind 内联类（`:814-821`） | 能力有，样式另写 |
| 锁定语义 | 上游无节点锁定功能 | 插件引入 lock：`graph-flow-adapters.ts:128` `draggable: !node.locked`；键盘删除过滤 locked（`GraphWorkspace.tsx:952-969`）；但工具条删除（`ContentNodeCard.tsx:750-759`）、右键菜单删除（`GraphOverlayLayer.tsx:883-886`）、多选删除（`GraphWorkspace.tsx:1364-1367`）均未过滤 locked | **功能问题**：锁定节点仍可被 UI 删除，只有键盘 Delete 尊重锁定，规则不一致 |

### 3.6 节点参数 Dock（NodeParamDock）

| 维度 | 上游事实 | 插件事实 | 差异 / 问题 |
| --- | --- | --- | --- |
| 分支覆盖 | `NodeParamDock.tsx:849-854` 按 `stage3d`/其他分流；`:2445-2498` editor 节点 Dock；`:2501+` 通用节点；`:2336+` Stage3D | `NodeParamDock.tsx:148` `if (data.kind === "editor") return null;`；`:149` stage3d 专用；`:150` `definition.properties.length === 0` 返回 null；`:153-241` 通用 Dock | **功能问题**：选中 editor 节点无任何参数 Dock；`properties.length===0` 作为隐藏条件与上游「所有节点都有 Dock」不一致 |
| 外壳与嵌套 | `NodeParamDock.tsx:2501-2514` 单一 `.otv-param-dock-wrap` + `.otv-param-dock`，body 内是 `.otv-dock-body > .otv-dock-composer-box > .otv-dock-top-strip`（`:2599-2601`） | `NodeParamDock.tsx:153-154` `.otv-param-dock-wrap` 包 `NodeEditorPanel.otv-param-dock`；`:171-198` `.otv-dock-body` 内又渲染 `ContentNodeEditor`，而 `ContentNodeEditor` → `ContentGeneratorComposer.tsx:381` 或 `ContentNodeEditor.tsx:153` 再渲染一层 `NodeEditorPanel` | 出现双层 `NodeEditorPanel`；`NodeEditorPanel` 的 pointer/keydown 停止传播（`NodeEditorPanel.tsx:53-66`）嵌套，结构/事件路径与上游不同 |
| 定位 | `NodeParamDock.tsx:2448-2452` 接收 `anchorStyle`/`placement`/`popoverDirection`；`CanvasWorkspace.tsx:2562-2569` 计算 `dockAnchor`；`NodeParamDock.tsx:2129,2338,2450` 写 `data-popover-direction` 等 | CSS 固定底部居中：`node-param-dock.css:6-14` `left:50%; bottom:64px; transform: translateX(-50%)`；无 `data-placement`/`data-popover-direction` | 上游按节点位置锚定并在空间不足时翻转 Popover；插件永远底部居中，与节点位置/视口无关 |
| 模型选择 | `NodeParamDock.tsx:468` `getModalityForNode`；`:924` `modelTab`；`:3562-3577` `DockModelPickerContent`（含搜索、页签、兼容性/价格/ETA 等，见 `DockModelPickerContent.tsx`、`nodeModelAvailability.ts`） | `ContentGenerationControls.tsx:58-73,133-181` 自写 `ContentOptionMenu`（`DropdownMenu` + radio list），无搜索/页签/兼容性/价格；选项只有 `provider · displayName` | 模型选择交互与信息量差距明显；缺少不可用/不兼容原因展示 |
| 预设/提示词增强 | `DockPresetsPopover.tsx`、`NodeParamDock.tsx:2966-2980`、`:2524-2551` 视觉快捷条 `.otv-dock-visual-strip`；`:3275-3290` 展开编辑器按钮；`:3292-3300` PromptMentionEditor | `ContentGeneratorComposer.tsx:296-349,405-480` 自写 prompt chips + 内联按钮列表；`NodeParamDock.tsx:155-170` 仅 prompt 节点有「展开提示词」（生成器没有展开入口）；无视觉快捷条 / 预设 Popover | 预设体系、提示词展开入口覆盖范围不同；CSS 对应类（`.otv-dock-visual-strip` 等）缺失 |
| 参考素材槽 | `NodeParamDock.tsx:2602-2608` `.otv-dock-ref-slots`/`.otv-dock-ref-thumb`（含 hovercard、移除、排序等）；CSS `workspace-panels.css:1130-1213` | `ContentGeneratorComposer.tsx:489-564` 用 Tailwind 边框面板列参考输入；无 ref 槽缩略图、无 hovercard | DOM/类名与交互不一致；CSS 类大量缺失 |
| 生成按钮/成本 | `NodeParamDock.tsx:3515-3562` 底栏；`:4136` `.otv-dock-cost`；`:4142-4170` 运行按钮（`disabled`/spinner/`aria-describedby` 成本）；`:2124-2125` `useDockCostLabel` | `ContentGenerationControls.tsx:49-129` `.otv-dock-footer-bar` + `.otv-dock-footer-right` 内运行按钮（`:115-127`），标题只区分 generating/generate；无成本、无禁用原因、无运行中图标切换 | 运行体验与反馈弱；成本数据缺口需在 ADR 记录是否保留占位/隐藏 |
| 展开提示词 | `NodeParamDock.tsx:830-843` `otv-dock-expanded-backdrop` portal 包裹整个 Stage3D dock；通用 dock 用 `data-expanded`（`:2509`）与内联展开态 | `NodeParamDock.tsx:199-239` 自写 backdrop/panel/textarea/footer；仅 prompt 节点；无 `data-expanded`、无 `data-node-id`、无 portal 到 body | 行为看起来可用，但类名/属性/适用范围未对齐；`dock-expanded-*` 类在 CSS 中自定义（`node-param-dock.css:152-189`） |
| Stage3D Dock | 上游 Stage3D 有工作台头部/徽标/操作（优化提示词、打开 3D 等，见 `NodeParamDock.tsx:2445-2498` 的 Editor 类似结构与 `2336+` 分支；`workspace-panels.css:1303,1713` 等） | `NodeParamDock.tsx:13-124` 自写 textarea + 上传/灯光/添加角色/建模代码/展开按钮；`:99-107` 打开 director3d 的按钮复用了 `canvas.dock.expandPrompt` 文案「展开提示词」；`:110-118` AI 构建按钮永久 disabled（`node.stage3d.aiUnavailable`） | 类名/结构简化；文案错配（打开 3D 却显示「展开提示词」）；AI 能力缺失以禁用占位 |
| 状态标记 | `NodeParamDock.tsx:2505` `data-node-id`、`:2509` `data-expanded`、`:2451,2508` `data-embedded`、`:2338` `data-placement`、`:2339` 等 | 插件仅 `data-testid="node-param-dock"`/`"stage3d-param-dock"` | 下游 CSS/测试无法复用上游状态选择器 |

### 3.7 空态、文案与图标

| 维度 | 上游事实 | 插件事实 | 差异 / 问题 |
| --- | --- | --- | --- |
| 画布空态卡片 | `CanvasWorkspace.tsx:2237-2334`：`.otv-empty-canvas-box`，提示 pill 拆成「双击画布 + 光标图标 + 创建节点」（`:2240-2244`）；4 张卡：本地资产库 / 生成图片 / 生成视频 / 生成音频（`:2246-2332`），每张只有图标 + 标题 + `title` 提示 | `NodeLibrary.tsx:131-168`：`.otv-empty-hint-pill` 只有「开始创作」+ 描述段；`QUICK_CREATE_KINDS` 5 项（`:14-20`：image/video/audio/prompt/asset）渲染到 `.otv-empty-cards-4`（`:150`）；每张卡额外有描述文字 | **布局/功能问题**：5 张卡放进 4 列网格（`canvas-workspace.css:52-56` `repeat(4, ...)`），第 5 张单独换行；无「本地资产库」入口；提示语与上游不一致 |
| 空态卡片 CSS | `workspace-panels.css:495-501` 图标无底框、继承文字色；`:452-469` 响应式用 `@container canvas-stage` | `canvas-workspace.css:95-110,144-146` 图标有 36px 圆角底框 + accent 色，且有两个 hover 规则重复；响应式用 `@media`（`:59-69`）而非容器查询 | 样式不是上游实现；图标视觉不一致 |
| 空态节点 | `TextNode.tsx:65-135` 4 项 Try；`ImageNode.tsx:143-174` 2 项快速模式（图生图/高清放大）；`AudioNode.tsx` 自绘播放器与空态 | `ContentNodeSurface.tsx:111-233` `RichEmpty`（两条 `node.empty.try.*` 建议）与 `ModeEmpty`（audio/video 模式列表 + 可选 spawn `toVideo`）；`:75-80` glyph 映射 | 建议项、空态徽标与交互来自插件自定文案；不在同一 DOM/类合同下 |
| 图标体系 | 上游统一 `open-design-ui/icons/*`（Remix 图标），如 `CanvasBottomBar.tsx:4-24`、`LeftToolRail.tsx:2-10`、`NodeListDrawer.tsx:3-17` | 插件统一 `icon-[lucide--*]`（`src/canvas`、`src/node` 的 TSX 共 258 处匹配）与 `NodeKindIcon.tsx:10-20` 的 lucide 映射 | 视觉语言不同；需在 ADR 决定：继续使用宿主 lucide 还是移植上游图标组件（插件无 open-design-ui 依赖，需适配） |
| 文案位置 | 上游组件内 `isZh ? ... : ...` 双语内联 | 插件走 `useTranslation()` + `locales/zh.json` / `locales/en.json`（如 `graph.empty.title=开始创作`） | 插件必须遵守仓库 i18n 规范；重构应移植文案内容但不把中文写死进组件 |

### 3.8 缺失类统计（上游 5 个画布/壳层 CSS vs 插件源码）

扫描范围：上游 `workspace-panels.css`、`canvas-enhancements.css`、`dock-semantics.css`、`chrome/canvas-subbar.css`、`drawers/floating-drawers.css` 中全部 `.otv-*` 类，排除 `otv-agent-*` 后共 **482** 个；在插件 `src/**/*.{ts,tsx,css}` 中查找同名字符串边界匹配，缺失 **249** 个。典型缺失（按本篇涉及的子系统归类）：

- 壳层/底栏：`otv-workspace`、`otv-canvas-sb-track-x/y`、`otv-canvas-sb-thumb`、`otv-brand-emblem`、`otv-subbar-sync-error-btn`、`otv-subbar-share-btn`、`otv-subbar-models-pill`
- Dock：`otv-dock-composer-box`、`otv-dock-top-strip`、`otv-dock-prompt-shell`、`otv-dock-prompt-rich`、`otv-dock-visual-strip`、`otv-dock-ref-slots`、`otv-dock-ref-thumb`、`otv-dock-popover-*`、`otv-dock-cost`、`otv-dock-model-dot`
- 模型/预设/参考：`otv-model-row*`、`otv-preset-card`、`otv-scenario-*`、`otv-ratio-*`、`otv-ref-hovercard-*`、`otv-mention-*`
- 节点/连接：`otv-node-stale-pill`、`otv-node-takes`、`otv-handle-pending`、`otv-handle-disabled`、`otv-semantic-edge-path`、`otv-edge-*`
- 创建/菜单：`otv-spawn-picker*`、`otv-menu-node-item`、`otv-queue-*`

同时插件内部重复选择器 **54** 个（同一文件或跨文件二次定义），主要冲突：

| 选择器 | 重复位置 |
| --- | --- |
| `.otv-canvas-bottom-bar` | `canvas-menus.css:7`、`canvas-menus.css:410`、`canvas-workspace.css:162`、`canvas-workspace.css:242` |
| `.otv-canvas-bottom-bar-track` | `canvas-menus.css:21`、`canvas-menus.css:414`、`canvas-workspace.css:178` |
| `.otv-bar-btn` 系列 / `.otv-bar-zoom-btn` / `.otv-bar-run-btn` | `flow-stage.css:53-87` 对比 `canvas-menus.css` / `canvas-workspace.css` |
| `.otv-badge` | `canvas-rail.css:238`、`canvas-subbar.css:189` |
| `.otv-rail-btn` / `.otv-rail-group` / `.otv-rail-sep` | `canvas-rail.css:31-78` 与 `:254-276`（媒体查询内重写） |
| `.otv-empty-card:hover` / `.otv-empty-card:hover .otv-empty-card-icon` | `canvas-workspace.css:107,133,144,155` |

---

## 4. 功能问题清单（按优先级）

### P0（明确功能缺陷 / 关键路径不可用或行为错误）

1. **浮动/固定/展开抽屉与画布布局脱节**
   - 证据：`GraphWorkspace.tsx:1295-1298` 以 `sidePanelOpen` 一律 `marginLeft`；`GraphOverlayLayer.tsx:199-201` 只上报布尔值；`canvas-rail.css:156-171` 浮动抽屉绝对定位、`:279-294` pinned 仍绝对定位且注释承认复用 floating 几何；`GraphOverlayLayer.tsx:276-287` storyboard 不渲染抽屉但不清 `sidePanel`。
   - 表现：打开浮动抽屉画布被推挤；点击 pin 无布局变化；展开到 540px 覆盖画布；切 storyboard 后画布仍留左侧空白。
2. **新建节点位置漂移**
   - 证据：`GraphWorkspace.tsx:469-486`（`offset = project.graph.nodes.length * 18`，并把点击坐标当中心）、`:491-531` 同类偏移；`CanvasCreateMenu` 传入的 flow 坐标在 `NodeLibrary.tsx:203-232` 之后被再次偏移。
   - 表现：从双击/右键/底栏创建节点时，节点不在点击处，且节点越多偏移越大。
3. **editor 节点选中后没有参数 Dock**
   - 证据：`NodeParamDock.tsx:148` 直接 `return null`；上游 `NodeParamDock.tsx:2445-2498` 为 editor 渲染工作台 Dock（直接合成/打开剪辑工作台）。插件只能靠节点卡片内按钮（`ContentNodeCard.tsx:232-423`）。
4. **锁定节点可被各种 UI 入口删除，和键盘删除规则矛盾**
   - 证据：键盘删除过滤 locked（`GraphWorkspace.tsx:952-969`）；工具条删除 `ContentNodeCard.tsx:750-759`、右键删除 `GraphOverlayLayer.tsx:883-886`、多选删除 `GraphWorkspace.tsx:1364-1367` 均不过滤 locked。
   - 表现：锁定后按 Delete 无反应，但点工具条垃圾桶/右键删除/多选删除会删除。
5. **空态 5 卡布局溢出 + storyboard 残留**
   - 证据：`NodeLibrary.tsx:14-20` 5 个 `QUICK_CREATE_KINDS`、`:150` 使用 `.otv-empty-cards-4`；`canvas-workspace.css:52-56` 四列网格；`GraphOverlayLayer.tsx:836` 空态不判断 `storyboardActive`（同文件其他 overlay 均有 `!storyboardActive` 条件，如 `:848,859,869,889`）。

### P1（对齐差距导致的体验/功能缺失）

6. **底栏功能集与状态缺失**
   - 证据见 §3.3。缺输入设备切换（上游 `CanvasBottomBar.tsx:104-108,154-221`）；缺缩放滑块/预设与 Popover（`:331-442`）；运行按钮拆出底栏且无运行中/禁用原因/作用域（插件 `GraphOverlayLayer.tsx:837-847`、`ContentCreationPanel.tsx:321-335` vs 上游 `CanvasBottomBar.tsx:444-516`）；撤销/重做重复（`CanvasSubBar.tsx:360-381` 与 `CanvasDock.tsx:73-78`）。
7. **节点端口交互缺失**
   - 无点击端口快速建节点（插件 `ContentNodeHandle.tsx` 无 `onClick`，上游 `NodeFrame.tsx:315-337`）；无拖到空白草稿线（上游 `CanvasWorkspace.tsx:2211-2233`）；无磁吸（上游 `NodeFrame.tsx:237-274`、`canvas-enhancements.css:189-236`）；无兼容/不兼容高亮（上游 `NodeFrame.tsx:197-235`；插件源码无 `compatible/incompatible` 端口类写入）；无输入/输出节点也始终渲染左右两个 `+` 手柄（`ContentNodeCard.tsx:823-846` vs 上游 `NodeFrame.tsx:411,600`）。
8. **节点状态/错误/工具条不对齐**
   - 无 stale/preflight/connect-target 状态（§3.5）；工具条按钮集合/顺序与上游不同（缺 A/B 分支）；错误带只在媒体舞台内显示小条（`ContentNodeSurface.tsx:418-427`），没有上游下方错误带 + 编辑/充值/登录 CTA（`NodeFrame.tsx:477-598`）。
9. **顶栏能力缺口**
   - 缺同步状态/保存重试（上游 `CanvasSubBar.tsx:552-577`）；缺任务队列 Popover 与取消/停止（`:604-870`）；「导出」语义变成打开编辑器（`ContentCreationPanel.tsx:1283`）；重名画布无 `#n` 区分（上游 `CanvasSubBar.tsx:435-467`）；storyboard 模式隐藏顶栏（`GraphWorkspace.tsx:1264`）。
10. **菜单与创建入口不一致**
    - 双击空白打开静态 `CanvasCreateMenu`（`NodeLibrary.tsx:177-234`）而非可搜索的 Spawn Picker（上游 `CanvasWorkspace.tsx:2365-2473`）；无上传/生成历史入口；右键菜单能力不完整（§3.4）；`CONTEXT_MENU_SIZE` 宽 190 与实际 `.otv-ctx-menu` 228 不符导致右缘溢出（`GraphWorkspace.tsx:88` vs `canvas-menus.css:139`）；`event.detail===2` 判定不如上游时间窗稳（`GraphWorkspace.tsx:893` vs `CanvasWorkspace.tsx:2113-2125`）。
11. **Dock 信息与操作缺口**
    - 无模型选择器搜索/页签/兼容信息（`ContentGenerationControls.tsx:58-73` vs 上游 `DockModelPickerContent.tsx` / `NodeParamDock.tsx:3562-3577`）；无预设 Popover/视觉条（`DockPresetsPopover.tsx`、`NodeParamDock.tsx:2524-2551`）；无参考缩略槽（`:2602-2608`）；无成本提示（`:4136`）；无节点锚定定位（`:2448-2452`）；Stage3D「展开提示词」按钮实际打开 3D 工作台（`NodeParamDock.tsx:99-107`）；generator 无展开提示词入口（`NodeParamDock.tsx:155` 只判断 `kind === "prompt"`）。
12. **模式切换与画布辅助能力**
    - 上游底栏视图按钮是 Popover（`CanvasBottomBar.tsx:226-313`），插件是三个并排按钮（`CanvasDock.tsx:133-171`），且 storyboard 模式下插件底栏整体消失（`GraphWorkspace.tsx:1344-1413` 包在 canvas 条件内），只能靠故事板内部返回按钮（`StoryboardView.tsx:531-533`）；缺 `CanvasScrollbars`；缺运行前工作流校验/错误定位 toast（上游 `CanvasWorkspace.tsx:2061-2090`）。

### P2（次要但影响对齐验收）

13. 所有节点固定 `frameless`（`ContentNodeCard.tsx:764`），上游仅部分媒体节点/空态使用（`NodeFrame.tsx:452`、各节点传参）。
14. 节点尺寸表固定（`geometry.ts`）且 `.otv-node` 没有上游 `width:380px`/`.wide` 规则（`opentv-node.css:8-13` 无 width）；上游媒体节点按比例/自然尺寸自适应（`ImageNode.tsx:64-71,121`）。
15. `EmptyCanvasStarter` 的卡片 icon 有底框与 accent 背景（`canvas-workspace.css:95-110`），与上游纯图标样式（`workspace-panels.css:495-501`）不一致；空态描述/副文案多于上游。
16. 插件 canvas/node 大量 Tailwind 工具类与内联样式混用（`ContentNodeSurface.tsx:276-277,435-438`、`ContentNodeCard.tsx:435-436,447`、`SelectionToolbar.tsx:63,87,123`、`GraphOverlayLayer.tsx:470,811`、`CanvasInfoDialogs.tsx:34,46`），与「统一 `.otv-*` token 类」验收标准冲突。
17. 图标体系不同（lucide vs open-design-ui Remix 图标），见 §3.7。
18. `ContentCreationPanel` 全局面板壳层与 `GraphWorkspace` 内部职责混合：文档标签、工作台覆盖层、错误条、生成回调都在面板（`ContentCreationPanel.tsx:614-878`），画布自己的顶栏/底栏/浮层分散在 `GraphWorkspace` 与 `GraphOverlayLayer`，导致状态跨组件传递（如 `sidePanelOpen`）和上述布局 bug。

---

## 5. 给 ADR 与重构的输入（建议，不含实现）

### 5.1 建议的重构边界

按上游结构重整以下层，而不是在现有 CSS 上继续加覆盖规则：

1. **画布壳层**：在插件面板内建立对应 `.otv-workspace` / `.otv-canvas-stage` 的布局容器（或等价语义类并说明宿主适配）；把 `LeftToolRail`、抽屉、`GraphWorkspace`、`CanvasSubBar` 放回正确层级；抽屉改为「浮动覆盖 / 固定入流」两态，canvas 宽度由布局而非 `marginLeft` 计算。
2. **样式合并**：以 `workspace-panels.css`、`canvas-enhancements.css`、`dock-semantics.css`、`canvas-subbar.css`、`floating-drawers.css` 为上游源，按插件作用域整理成少量 token 化 CSS；删除或重写当前重复的 `canvas-workspace.css`/`canvas-menus.css`/`flow-stage.css`/`canvas-rail.css` 等拆分文件，消除 54 个重复选择器；保留 `style-contract.test.ts` 的无硬编码颜色/括号平衡约束。
3. **顶/底栏组件**：`CanvasSubBar` 与 `CanvasDock` 按上游 DOM 与类名重写（输入模式、视图 Popover、缩放 Popover、任务队列、运行按钮/状态/禁用原因、同步状态）；撤销/重做只保留顶栏；底栏去掉快捷建节点，创建统一走左 rail Add 抽屉 + 双击 Spawn Picker。
4. **节点卡**：`ContentNodeCard` 对齐 `NodeFrame` 结构（根状态类、`mediaFrameless`、宽/窄变体、stale/preflight/connect-target 数据属性、eyebrow 内容、`NodeActions` 顺序与动态定位、错误带、端口结构）；节点内部内容按类型对齐上游节点 DOM，去掉 canvas 页的 Tailwind 布局混写。
5. **参数 Dock**：重写 `NodeParamDock` 为上游结构（`data-node-id`/`data-expanded`/`data-placement`/`data-popover-direction`、composer box/top strip、ref slots、prompt shell、footer、cost 占位、model picker/presets Popover、Stage3D/Editor 分支）；保留插件现有数据回调（`onUpdate`/`onRunNode`/`onImportReferences` 等）作为适配层，不再嵌套 `NodeEditorPanel`。
6. **交互补齐**：端口点击快速连接、拖空白草稿线、兼容/不兼容高亮与磁吸；`CanvasScrollbars`；右键菜单完整动作；多选条批量运行；可搜索 Spawn Picker；工作流校验错误 toast 与运行禁用原因。
7. **功能缺陷修复**：上述 P0/P1 逐项加回归测试（抽屉 pin/float/expand/storyboard、创建定位、editor dock、锁定删除、空态网格/故事板显隐、菜单钳制、运行状态）。

### 5.2 需要 ADR 明确取舍的点

- **宿主适配 vs 原样移植**：插件没有上游的 `ProjectTabBar`、Agent 面板、账号/订阅系统、云模型目录；哪些上游结构直接移植（`.otv-workspace`/canvas-stage、SubBar、BottomBar、NodeFrame、Dock），哪些用宿主能力替代（品牌 emblem、项目切换、账号 CTA、模型来源），需列表写清。
- **图标方案**：仓库使用 lucide（`icon-[lucide--*]`）而非上游 `open-design-ui` 的 Remix 图标。是逐图标替换为最接近的 lucide 并记录映射，还是引入上游图标包？ADR 需明确并给出视觉验收方式。
- **成本/价格显示**：插件目前无价格/预计成本数据源；上游 Dock 有 `otv-dock-cost` 与成本明细。无数据时按上游结构留空/隐藏，不伪造数字（与 ADR-0007 前置事实一致）。
- **A/B 分支对比、运行下游、云端模型**：上游 `NodeActions`/`CanvasContextMenu`/`DockModelPickerContent` 依赖分支数据与模型目录；插件若无等价领域能力，需在 ADR 列为排除项并说明节点工具条少一个按钮的验收口径。
- **故事板/互动影游视图归属**：上游 `viewMode` 是路由级 `canvas/storyboard/interactive`，`WorkspaceLayout` 统一提供 SubBar；插件当前是 `GraphWorkspace` 内部 state 切换并卸载顶栏。ADR 应决定是否把视图切换提升到面板/路由级，以保证 storyboard 保留 SubBar。
- **i18n**：所有文案必须继续走 `locales/zh.json`/`en.json`，不能照抄上游组件内 `isZh ? ...` 字面量。
- **性能约束**：`test/content-node-card-performance.test.tsx:127-139` 断言选择态更新不改动 node surface；重写节点壳时需保留 memo/结构稳定边界，并重跑性能测试。

### 5.3 建议验收基线

- 视觉/结构基线（对照上游同状态）：节点 idle / hover / selected / running / queued / error / stale；端口 hover / compatible / connecting / 拖空白草稿线；工具条五按钮；空态（4 卡）；Spinner/上传中/错误带；顶栏默认/切换器 Popover/任务队列 Popover/更多菜单；底栏工具/输入设备/视图 Popover/缩放 Popover/运行中/禁用原因；Dock 收起/展开/模型 Picker/预设/参考槽/成本（若有）；storyboard 下保留 SubBar；抽屉 floating/pinned/expanded 三态与画布宽度。
- DOM/合同基线：关键 `.otv-*` 类名与 `data-testid`/`data-*` 与上游对应；CSS 无重复冲突；无 canvas 专属 Tailwind 布局混写（或 ADR 明确允许的例外）；`style-contract.test.ts` 绿。
- 行为基线：P0/P1 每条缺陷有可失败的回归测试；抽屉、新建定位、editor Dock、锁定删除、空态、菜单边界、模式切换、端口快速连接、运行状态至少各有组件/交互测试。

### 5.4 测试现状与影响面（已实测）

在插件目录执行：

```powershell
bun ../../../../scripts/quality/run-vitest.mjs --run test/canvas-dock.dom.test.tsx test/canvas-subbar.dom.test.tsx test/node-param-dock.dom.test.tsx test/graph-workspace-interactions.test.tsx test/content-node-card-performance.test.tsx test/canvas-context-menu.dom.test.tsx test/canvas-rail.dom.test.tsx test/selection-toolbar.dom.test.tsx test/connection-create-menu.dom.test.tsx test/style-contract.test.ts
```

结果：10 个测试文件、80 条测试全部通过（2026-12-22 快照）。但这些测试大量锁定**当前自制结构的 testid/类名**，重构时必须同步更新或替换断言：

- `test/canvas-dock.dom.test.tsx`：断言 `canvas-dock-tool-pan` / `canvas-dock-history-undo` / `canvas-dock-more` / `canvas-dock-zoom-fit` / `canvas-view-canvas|storyboard|interactive`（旧底栏结构；上游无 `canvas-dock-*` 命名）。
- `test/canvas-subbar.dom.test.tsx`（14 条）：断言当前 `CanvasSubBar` 的画布切换/重命名/删除/更多菜单/任务聚焦/导出入口。
- `test/node-param-dock.dom.test.tsx`（7 条）：断言 `node-param-dock`、Stage3D dock 的具体按钮行为（含 `expandPrompt` 文案/事件）。
- `test/graph-workspace-interactions.test.tsx`（25 条）：包含 `canvas-dock-minimap-toggle`、`canvas-view-storyboard`、多选条与创建菜单等旧结构。
- `test/content-node-card-performance.test.tsx`（3 条）：断言未选中节点不挂不可见 React Flow toolbar、选中变更不改 surface。
- `test/canvas-rail.dom.test.tsx`（16 条）、`test/selection-toolbar.dom.test.tsx`、`test/canvas-context-menu.dom.test.tsx`、`test/connection-create-menu.dom.test.tsx`、`test/style-contract.test.ts`（要求 `.otv-rail`、`.otv-node`、`.otv-node-surface`、`.otv-node-eyebrow`、`.otv-node-actions` 等类存在于 CSS）。
- 需一并复核但未纳入本轮测试运行的：`test/content-node-card-bodies.dom.test.tsx`、`test/content-node-handle.test.tsx`、`test/content-node-surface.test.tsx`、`test/node-library.test.tsx`、`test/canvas-selection-performance.test.tsx`、`test/node-editor-interaction.dom.test.tsx`。

### 5.5 风险

- `NodeParamDock` 上游 176KB，含模型可用性/账号/Agent/3D/场景/参考 hovercard 等大量分支，不能整文件照搬；需要按插件领域模型重写外壳与核心交互，缺失能力在 ADR 列排除项。
- 上游节点按类型拆成多个组件（`TextNode`/`ImageNode`/`VideoNode`/`AudioNode`/`EditorNode`/`DirectorNode`/`Stage3DNode`/`ScriptNode`），插件目前统一走 `ContentNodeCard` + `ContentNodeSurface`/卡片 Body；结构重写涉及面较大，需先确定「拆出类型组件 vs 在统一卡片内按上游 DOM 分支」的方案。
- 插件 CSS 依赖 `@layer theme, base, components, utilities` 与宿主 layer-order（`style-contract.test.ts:181-203`），移植上游 token CSS 时需核对导入顺序与 Tailwind utility 优先级，避免与 Tailwind 互相覆盖。
- 上游样式文件中含 `anchor()`、`@property`、容器查询等现代 CSS；插件宿主（Electron Chromium）需确认支持情况，必要时以等效定位/JS 逻辑降级并记录。

---

## 6. 关键文件索引

**插件（当前实现）**

- 画布壳层/交互：`src/panel/ContentCreationPanel.tsx`、`src/canvas/GraphWorkspace.tsx`、`src/canvas/GraphOverlayLayer.tsx`、`src/canvas/CanvasSubBar.tsx`、`src/canvas/CanvasDock.tsx`、`src/canvas/NodeLibrary.tsx`、`src/canvas/LeftToolRail.tsx`、`src/canvas/FloatingDrawerShell.tsx`
- 节点：`src/node/ContentNodeCard.tsx`、`src/node/ContentNodeHeader.tsx`、`src/node/ContentNodeSurface.tsx`、`src/node/ContentNodeHandle.tsx`、`src/node/ContentGeneratorComposer.tsx`、`src/node/ContentGenerationControls.tsx`、`src/node/NodeEditorPanel.tsx`、`src/node/NodeKindIcon.tsx`、`src/node/definitions.ts`、`src/node/geometry.ts`
- Dock/连接/菜单：`src/canvas/NodeParamDock.tsx`、`src/canvas/CanvasContextMenu.tsx`、`src/canvas/ConnectionCreateMenu.tsx`、`src/canvas/SelectionToolbar.tsx`、`src/canvas/graph-flow-adapters.ts`
- 样式：`src/styles/index.css`、`src/styles/opentv-tokens.css`、`src/canvas/canvas-workspace.css`、`flow-stage.css`、`canvas-menus.css`、`canvas-subbar.css`、`canvas-rail.css`、`node-param-dock.css`、`src/node/opentv-node.css`、`src/canvas/GraphWorkspace.css`

**上游（对齐参照）**

- 壳层/顶栏：`web/src/layouts/WorkspaceLayout.tsx`、`web/src/styles/global.css`（`:2184-2214`）、`web/src/components/chrome/CanvasSubBar.tsx`、`web/src/components/chrome/canvas-subbar.css`、`web/src/components/drawers/LeftToolRail.tsx`、`FloatingDrawerShell.tsx`、`floating-drawers.css`
- 画布交互：`web/src/components/canvas/CanvasWorkspace.tsx`、`CanvasBottomBar.tsx`、`CanvasContextMenu.tsx`、`MultiSelectBar.tsx`、`CanvasScrollbars.tsx`、`QuickConnectMenu.tsx`、`PromptMentionEditor.tsx`
- 节点：`web/src/components/canvas/nodes/NodeFrame.tsx`、`NodeActions.tsx`、`TextNode.tsx`、`ImageNode.tsx`、`VideoNode.tsx`、`AudioNode.tsx`、`EditorNode.tsx`、`DirectorNode.tsx`、`Stage3DNode.tsx`
- Dock：`web/src/components/canvas/NodeParamDock.tsx`、`DockModelPickerContent.tsx`、`DockPresetsPopover.tsx`、`DockSpecControls.tsx`、`useDockCostLabel.ts`、`nodeModelAvailability.ts`
- 样式：`web/src/components/canvas/workspace-panels.css`、`canvas-enhancements.css`、`dock-semantics.css`
