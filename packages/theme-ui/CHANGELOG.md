# Changelog

All notable changes to `@astravia-org/theme-ui` are documented in this file.

## [Unreleased]

### Added

- 拖动侧边栏或活动面板更跟手：左右方向的 `ResizeHandle` 会锁住标了 `data-resize-pin="start"` 或 `"reading"` 的内容，停顿 120ms 或松手时再按真实宽度重排；期间 `<html data-resizing>` 的值为 `pinned`。消息列表与 `BottomPanelFrame` 已自带标记，没有标记的页面仍实时重排。`./layout` 新增导出 `RESIZING_ATTRIBUTE`、`RESIZING_PINNED`。
- 新增 `./markdown` 公开入口：局部 Markdown definition、remark/rehype 与元素扩展，以及可组合的 `CodeBlock`。Chat 与活动面板预览共享扩展定义，原 `chat/TextBlockView` 保留转导出。
- 流式 Markdown 只把已经闭合的代码围栏冻成稳定块，后续 token 只重跑尾块；空行不再拆段，避免把松散列表和缩进代码拆进多个文档。代码高亮在围栏仍在增长或滚出视口时改为等宽纯文本，避免热路径反复跑 Shiki。
- `MessageFeed.VirtualList` 开放 `totalListHeightChanged` 事件，宿主可以在动态消息完成测量后维护自己的滚动锚点策略。

### Changed

- 思考中卡片的入场改为 CSS grid 过渡，滚动追随只在正文变化后短跑 rAF，不再整段思考期间无限动画帧。
- 文件树改为按行高虚拟化：只挂载可见文件行，框选按几何命中，滚出视口的文件仍能被选中；重命名、拖拽和目录展开顺序与原来一致。选中后的拖拽快照按行与选区记忆，目录刷新时不再重建无关条目。
- `SidebarPanel` 新增 `panelRef`，`SidebarModel` 新增 `setPanelRef`：宿主在拖拽宽度时直接往面板元素写 `style.width`，`width` 作为 committed 值只在松手时由 React 写回。左栏占位仍用 committed 值，因此拖拽期主内容区不重排。
- `SidebarDock` 改为抽屉式过渡并新增必填 `width`（px，与侧边栏面板宽度同源）：占位宽度在切换瞬间落到终值、不参与过渡，面板脱离占位盒子用 `transform` 滑动，主内容区因此只重排一次；子树挂过一次不再随收起卸载，收起态带 `inert` + `aria-hidden`（也是「左栏不在位」的样式钩子）。宿主需传入 `width`，并把依赖「收起时左栏节点不存在」的选择器改为按 `inert` 判定。
- `MessageFeed.VirtualList.children` 改为单一逐项渲染函数，不再接受声明式 List/Footer 子元素；Footer 在同一 Root 中正常组合并 Portal 到虚拟列表末尾。外部消费者需按 Desktop 的消息列表扩展指南迁移。
- 为 Footer Portal 声明 ReactDOM 19 peer dependency。

## [0.1.1] — 2026-09-14

### Fixed

- 依赖 `@astravia-org/theme-sdk` 与 `@astravia-org/ui` 改用 registry semver。0.1.0 把它们以
  `workspace:*` 发了出去，而那是 bun/pnpm 的协议、npm 不认，导致该版本在任何地方都装不上。
  仓库内仍解析到本地包（版本匹配），行为不变。

## [0.1.0] — 2026-09-14

首次发布到 npm。此前只作为 workspace 包在仓库内引用，但官方能力市场里的 shimo 插件依赖它，
没有它该插件在任何干净环境都装不上。

宿主成品 UI。其中 `./plugin-ui` 是**有意收窄**的插件面：插件通过 Module Federation 共享宿主的同一份实例，npm 依赖只用于编译期类型。

### Changed

- 包名由 `@astravia/theme-ui` 改为 `@astravia-org/theme-ui`：`@astravia` scope 不属于本账号，公开包统一
  发在 `@astravia-org` 下（与 plugin-sdk / plugin-vite / plugin-cli / ui 一致）。
