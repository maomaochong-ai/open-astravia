# 0008 编辑器节点对齐 EditorNode

- 状态：已接受
- 日期：2026-12-22
- 参考基线：`web/src/components/canvas/nodes/EditorNode.tsx`

## 背景

`editor` 对应参考实现 `editor` 节点：恒 frameless；无成片时 `.cc-editor-empty`（head + summary + 3 个模板 pill + `.cc-editor-card-actions`）；有 `finalUrl` 时 `.cc-media-stage.cc-video-stage` + `<video>` + `.cc-video-hud`（播放、状态文字、重新渲染、打开工作台）。

## 决策

1. **空态摘要**：保留「节点名 · 比例 · 分辨率」行，第二行改为参考实现 trackSummary 语义——没有任何画面/音轨/片段时显示 `studio.editor.emptyHint`（「连接视频、图片或音频节点，或进入工作台编排」），否则显示 `N 画面 · N 音轨 · N 字幕`。
2. **快速合成按钮**：仅当存在可合成内容（`clipCount > 0 || visualCount > 0`）时渲染，运行中显示 spinner 并禁用——对应参考实现 `hasRenderableClips`。
3. **成片 HUD**：
   - 文本改为参考实现 `Render Ready`（`studio.editor.hudReady`）。
   - 右侧操作改为「重新渲染」图标按钮（`.cc-video-hud-btn`，`aria-label`、禁用条件为运行中或无可合成内容、带 tooltip）+ 「打开剪辑工作台」文字动作（`.cc-editor-hud-action`）。
4. **浮头元信息**：存在片段时显示 `aspectRatio · resolution`；首次加载空态不显示。
5. **模板按钮语义**：保持插件 `runEditorAction` 映射（`mixCut` 写入时间线并渲染；`subtitleMode` 打开字幕页签；`batchDrama` 打开剪辑工作台），不复刻参考实现「先写 timeline 模板再开工作台」的同步更新语义——插件工作台与画布时间线是不同数据面，见「保留差异」。

## 一致性核对

| 项目 | 修改前 | 修改后 | 一致 |
| --- | --- | --- | --- |
| 空态结构 | 同参考实现 | 不变（已验证无重复 HUD） | 一致 |
| 空态摘要 | 固定 stats | 参考实现 trackSummary / emptyHint | 一致 |
| 快速合成条件 | 恒显示 | `hasRenderableClips` 门控 + spinner | 一致 |
| 成片 HUD | 片段统计文字 + 两枚文字按钮 | Render Ready + 重新渲染图标 + 打开工作台 | 一致 |
| 浮头规格 | 无 | `aspect · resolution`（有片段时） | 一致 |
| 预览可播放 | 可点击播放 | 不变 | 一致 |

## 保留差异

- 参考实现模板按钮会同步写入 `editorTimeline` 再打开工作台；插件 `onEditorAction` 为事件回调，`subtitleMode` / `batchDrama` 只切换工作台，不写模板时间线。这是工作台数据面差异，本轮未改动。
- 参考实现 `ReviewCaptions` 内嵌字幕组件、精确的 `checkTimelineSources` 预检在插件中不具备。
- 模板按钮图标：2026-12-23 已补齐（film / captions / sparkles，对应参考实现 `RiFilmLine` / `RiClosedCaptioningLine` / `RiSparkling2Line`）。

## 验证

- `test/content-node-card-bodies.dom.test.tsx`：新增快速合成门控与 Render Ready HUD 用例；既有编辑器空态、双击打开、预览与失败重试用例通过。

## 2026-12-23 复核与落实

- **模板按钮图标**：3 枚 `.cc-editor-tpl-pill` 按钮补上参考实现图标（`film` / `captions` / `sparkles`，11px），不再只有纯文字。
- **导出文案缺失**：`studio.editor.export` 在 `ExportModal` 与 `VideoEditorWorkbench` 中被引用但中英文 locale 均缺失（界面会直出键名），已补「导出成片 / Export video」。
- **剪辑器顶栏左上角占位标题**：`VideoEditorWorkbench` 顶部节点徽标直接显示 `workflow.title`，默认值 `Untitled content workflow` 或模板变量 `{{title}}` 会原样露出；现过滤空值/`{{...}}`/未命名占位后回退本地化 `editor.title`。
- 复核成片预览、HUD、推荐模板、空态 summary 与参考实现 EditorNode 的控件集合；仍保留工作台数据面差异（模板按钮不写 editorTimeline）与无 ReviewCaptions。

