# 0019 界面样式统一与节点/故事板/3D 导演台布局修复

- 状态：已接受
- 日期：2026-12-24
- 上游基准：`workspace-panels.css`、`storyboard-browser.css`、`director3d.css`、`web/src/styles/global.css`

## 背景

在节点空态修复后，界面仍存在多处局部样式不一致与布局缺陷：

1. 插件各界面继承宿主默认字体（Windows 下中文字形可能回落到衬线字体），未使用 `--otv-font-sans`；节点内部提示词间距为流体 `clamp()`，按钮字号在导演/脚本节点间混用 `--od-text-xs` / `--od-text-sm`，实体标签间距不统一。
2. 无边框媒体节点（空态图片/视频与编辑器节点）的 `.otv-media-stage` 使用 `--otv-inset` 背景，而内部富空态/编辑器空态高度小于节点高度，底部露出较亮的灰色带；编辑器空态也未铺满高度。
3. 故事板图片卡片为 4 列 4:3，视频卡片为 2 列 16:9，卡片与缩略图圆角也不同，两种卡片尺寸明显不统一。
4. 节点列表筛选条非「全部」项统一使用 `lucide--square` 占位图标，显示为空白方框，看起来像缺失图标。
5. 3D 导演台以 `grid` + 280/250px 列承载 276/292px 固定宽度侧栏：右侧检查器被裁切约 30px；左侧工具条嵌在抽屉内纵向堆叠，抽屉内容被挤到下方；底部提示条相对整块面板居中而非视口居中；根容器缺少字体/主题 token 类，字体与其它界面不一致。

## 决策

1. **字体与排版 token**：在 `global-base.css` 为 `.otv-flow-wrap`、`.otv-storyboard`、`.otv-rail`、`.otv-drawer`、`.otv-d3d-root` 等界面根容器统一设置 `font-family: var(--otv-font-sans)`；提示词卡片内部间距统一为 `--od-space-14`；导演/脚本节点底栏按钮统一 `--od-text-sm`，实体标签行间距统一 `--od-space-4`。
2. **灰带修复**：`.otv-node-frameless .otv-media-stage` 背景改为 `--otv-elevated`（与卡片表面一致），编辑器空态 `.otv-editor-empty` 增加 `height: 100%`。
3. **故事板卡片统一**：图片与视频网格统一 4 列（`gap: 10px`，compact 8px）、缩略图统一 4:3 与 `--otv-radius-xs`（compact 统一 1:1），960/720/480 断点同步降为 3/2/1 列；卡片容器保持相同内边距、圆角与标题排版。
4. **节点列表图标**：筛选 chip 按节点类型使用 `NodeKindIcon`（提示词/图片/视频/音频/素材/输出），仅「全部」保留 `layers` 图标。
5. **3D 导演台布局**：
   - 新增 `.otv-d3d-root` 根样式（`--otv-bg`、`--otv-text-1`、`--otv-font-sans`、`--od-text-body`）。
   - 六个工具标签改为头部下方的全宽横向单行栏（`flex-direction: row`，`white-space: nowrap`，超宽时横向滚动而非换行），不再嵌套在左侧抽屉中。
   - `.otv-d3d-body` 恢复上游 flex 三栏结构：左侧抽屉 276px（面板直接填充）、中间 `.otv-d3d-center` 弹性视口、右侧检查器 292px 全宽显示；底部提示 Dock 移入中间视口内居中。
   - 检查器与面板增加 `min-width: 0` / `overflow-x: hidden`，滑块 `width: 100%`；检查器标题区补 `12/14` 内边距并统一标题字号 `--od-text-md`。

## 与上游一致性

| 项目 | 修改前 | 修改后 | 上游一致 |
| --- | --- | --- | --- |
| 界面字体 | 继承宿主字体，中文可能回落衬线 | 统一 `--otv-font-sans` | 一致 |
| 节点提示词间距/按钮字号 | clamp 间距，xs/sm 混用 | 14px / sm | 一致 |
| 空态/编辑器底部灰带 | 露出 `--otv-inset` 灰带 | 与表面 `--otv-elevated` 一致 | 一致 |
| 故事板视频/图片卡片 | 2 列 16:9 vs 4 列 4:3 | 统一 4 列 4:3 与圆角 | 按用户要求统一（上游为 2 列 16:9） |
| 节点列表筛选图标 | 空白方框占位 | 节点类型图标 | 一致 |
| 3D 导演台三栏与检查器 | grid 列宽不足导致检查器裁切 | flex 三栏、检查器完整 292px | 一致 |
| 3D 导演台工具标签 | 抽屉内纵向堆叠 | 头部下横向单行 | 按用户要求统一（上游为左侧纵向栏） |
| 3D 底部 Dock | 相对整块面板居中 | 相对中间视口居中 | 一致 |

## 保留差异

- 故事板视频卡片列数与 3D 导演台标签排列为回应用户明确要求而与上游不同，功能与信息项保持不变。
- 故事板 compact 模式仍保留 1:1 缩略图规则（图片与视频一致）。

## 验证

- `test/style-contract.test.ts` 新增样式统一合同（视频/图片网格一致、3D 横向标签栏、根字体、无灰带规则、编辑器空态高度）。
- `test/canvas-rail.dom.test.tsx` 断言节点列表筛选项使用节点类型图标而非占位方框。
- `test/director3d-panels.dom.test.tsx` 断言根容器、标签栏与三栏/Dock 的 DOM 归属。
- 既有 `content-node-card-bodies`、`content-node-surface`、`storyboard-view`、`studio-workbenches` 测试通过。
- CDP 实测：空态媒体节点 stage 与 surface 背景均为 `rgb(28,28,28)`；3D 标签六项同一行（y=147），三栏宽度 276 / 696 / 292 且 `scrollWidth === clientWidth`；故事板图片与视频卡片均为 218×186、缩略图 210×158。
