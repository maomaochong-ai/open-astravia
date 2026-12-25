# 0028 短剧改编工作台三栏分栏、胶片条网格、闭合容器线条与统一输入框

- 状态：已接受（三栏分栏线、逐镜提示词原地展开与窄容器按钮排布的决策已由 [0032](0032-remake-workbench-card-layout-and-modals.md) 取代）
- 日期：2026-12-24
- 相关：0015 短剧改编工作区深层界面与本地自研能力（当前有效结论与逐轮修订索引）；0032 工作台三栏卡片布局与弹窗化披露

## 背景

短剧改编（Remake）工作台与三步工作区（拆解与改编 / 选角与剧本 / 开拍成片）经过多轮和上游 `opentv` 的视觉对齐后，用户在十五、十六轮集中反馈了四类结构性问题：

1. 工作台左中右三栏只是同一底色上的三列排布：内容短的左栏与中间编辑区底部出现大片空白，右栏制作进度很长，栏间没有边界，无法区分三栏。
2. 工作台顶部胶片条原先只能横向滚动、卡片固定 124px 宽；改自适应换行后卡片又被 9:16 缩略图撑到 348px 高，`+ 添加镜头` 虚线框与卡片高度不一致。
3. 工作区三个步骤大量使用 1px 开放细线做分隔（顶栏底边、底部 Dock 顶边、制作进度/公式条上下横线与单元格左竖线、逐镜卡提示词顶边、镜头编辑器顶边等），线条在同列降级或换行时断头、不闭合。
4. 工作区文本框常态透明边框与底色，点击后才显边框，与工作台 `.adp-input` 不一致；同时展开某一镜的「查看拍摄提示词」时，同行其它逐镜卡被网格拉伸成大片空白、开关位置参差。
5. 另有一条功能性报错：记录里的 `workflow.nodeIds` 可能已不在当前画布（切换画布、删除节点、换工作区），点击生成时 `prepareRun` 抛 `node not found`。

这些问题来自布局模型和视觉约定的缺失（而非单个 CSS 数值），属于会影响后续所有新面板的长期决策，因此从 `0015` 的逐轮修订记录中拆出，单独立此 ADR。

## 决策

1. **工作台采用「三栏都是独立全高滚动窗格」的 App Shell 模型**（`@container (min-width: 960px)`）：
   - `.rmk-workbench-main` 为 `184px minmax(0,1fr) clamp(300px,32%,420px)` 三列、`grid-template-rows: minmax(0,1fr)`、`padding: 0; overflow: hidden`；三栏各自 `min-height: 0; overflow-y: auto` 撑满高度并独立滚动。
   - 左栏 `.rmk-workbench-plans` 与右栏 `.rmk-workbench-side` 使用 `--otv-shell-bg` 底色与全高 `border-right` / `border-left` 分隔，中间 `.rmk-workbench-editor` 使用 `--od-bg` 底色 + 16px 内边距 + 16px 子项间距（取代 `space-y-4`）。
   - 窄容器（< 960px）保持块流单列（固定高度单列 grid + `min-h-0` 项会塌陷重叠）。

2. **胶片条是自适应网格，卡片内的媒体区保持紧凑固定比例**：
   - `.rmk-strip` 为 `grid-template-columns: repeat(auto-fill, minmax(124px, 1fr))`（16:9 → 208px，1:1 → 164px），卡片随容器宽度自适应并自动换行，不再横向滚动。
   - `.rmk-thumb` 默认比例统一为 `16 / 10`（与逐镜卡媒体区一致），不随素材竖屏比例把卡片撑高；缩略图区 `.rmk-pair` / `.rmk-thumb` 显式 `width: 100%`、`.rmk-shot-main` `align-items: stretch`，避免图标宽度把媒体区塌成小方块。
   - 卡片内部顺序对齐上游胶片卡：媒体 → `.rmk-shot-meta`（`#n` 与时长同行）→ 标题 → `.rmk-shot-chips` → 贴底操作行；`+ 添加镜头` 与卡片同行时随网格行拉伸等高（`min-height: 120px` 只兜底单独成行）。

3. **逐镜卡按内容定高，不随同行卡片拉伸**：`.rmk-stage-shots { align-items: start }`，`.rmk-stage-shot-main { flex: 0 0 auto }`（覆盖基础 `flex: 1 1 auto`），展开提示词的卡片变高不会把兄弟卡拉成空白卡，「查看拍摄提示词」在各卡同一位置。

4. **「闭合容器」是分割线的唯一合法形态**：
   - 多格条带（`.rmk-stage-phases` 制作进度、`.rmk-ws-formula` 公式条）改为闭合圆角容器：`border: 1px solid var(--od-border-subtle); border-radius: var(--od-radius-lg); background: var(--otv-inset); overflow: hidden`，格线只在容器内部（4/2/1 列时按奇偶与行首布置：双列偶列保留全高竖线、第 3 格起加顶线；单列去掉竖线、水平线分隔）。
   - 不再使用「单边 1px 细线」做区块分隔：顶部步骤栏底边、底部操作栏顶边、卡片内提示词/底部元信息顶边、镜头编辑器顶边、工作台顶栏底边全部移除，改由间距、表面颜色与容器边界承担。
   - 底部操作栏 `.rmk-ws-dock` 改为浮动圆角卡片：`position: sticky; bottom: var(--od-space-12); border: 1px solid subtle; border-radius: var(--od-radius-xl); background: var(--otv-surface-1); box-shadow: var(--od-shadow-lg)`，不再做全宽顶边线；`[data-step='1']` 仍覆盖为内联透明（步骤 1 的选项栏不是浮层）。
   - 镜头编辑器 `.adp-shot` 改为闭合内嵌卡（`--otv-inset` 底 + 四边细边 + 圆角 + 12px 内边距）。
   - 允许的例外只有：闭合容器内部格线、工作台三栏的全高分栏线。

5. **文本输入控件常态可见边框，与工作台表单一致**：`.rmk-ws-input` / `.rmk-ws-textarea` 常态 `border: 1px solid var(--otv-border)` + `background: var(--otv-surface-2)` + `--od-radius-md`；hover 边 `--od-border-strong`；focus/focus-visible 边 `--od-strong` + 底 `--otv-surface-1`。`.rmk-ws-shot-dialogue` 等不再用透明边底覆盖。标题型输入 `.rmk-ws-title-input` 保持无边框（标题语义，focus-visible 有内描边）。

6. **过期工作流节点在生成前过滤，而不是让 `prepareRun` 抛错**：新增 `src/remake/remake-applied-nodes.ts` 的 `existingAppliedNodeIds(runtime, cwd, nodeIds)`，调用前加载当前项目、只把仍存在的节点交给 `prepareRemakeGenerationRun`；部分缺失时提示 `remake.error.skippedNodes`（`{{count}}`），全部缺失时提示 `remake.error.staleWorkflow` 并引导重新「落地到项目图谱」；无 `workspace.load` 或读取失败时原样透传（保留既有失败语义）。

## 考虑过的方案

- **让三栏共用一条主滚动条、仅缩短右栏内容** —— 否决：只要三栏内容长度不同就必然出现某栏下方大片空白；分栏独立滚动 + 分栏边界才能让空白成为栏内留白。
- **给所有列固定高度并隐藏溢出** —— 否决：会截断右栏制作进度或中间长表单，用户无法滚动查看。
- **胶片条保留 9:16 缩略图、只把卡片宽度压小** —— 否决：124px 宽的竖向卡片含标题、chips、操作行后仍达 348px 高，横向占位小但纵向占位大，一屏放不下几镜；16:10 与逐镜卡媒体区一致，也更符合缩略选择器的用途。
- **把提示词展开做成弹层/侧栏** —— 否决：`<details>` 原地展开是上游既有交互，改动会破坏测试与心智；用 `align-items: start` + `flex: 0 0 auto` 保留原地展开并消除拉伸空白。
- **继续用 `border-top` 做区块分隔，仅在窄屏换样式** —— 否决：用户明确指出「不闭合的线条」本身观感差；改为闭合容器是统一视觉语言，避免后续每加一块就要补一组断点覆盖。
- **输入框仅提高边框对比度（保留透明底）** —— 否决：与工作台 `.adp-input` 已经采用的有边有底样式不统一；统一为同一套 token。
- **在工作流记录中保存 canvasId 并在切换画布时自动重建节点** —— 暂不采用：自动重建会产生新的重复节点且涉及存储模型变更；先过滤 + 引导重新落地，风险最小。

## 后果

- 工作台在宽容器下三栏各自滚动；中间与左栏内容再短，其栏面也撑满高度，不再出现「浮在页面空白中」的观感。
- 胶片条在任意宽度下自适应换行，卡片高度约 211px（132px 宽卡）；添加按钮与卡片同行等高。
- 全插件 CSS 的单边 `border-(top|bottom|left|right)` 只剩闭合容器内部格线与工作台全高栏线，新增区块请复用闭合容器或表面层级，不要新加开放细线（`style-contract.test.ts` 有正向与反向守卫）。
- 工作区所有文本输入框在未聚焦时即可辨认；`.rmk-ws-title-input` 是唯一的无边框标题型输入。
- 记录中的 `workflow.nodeIds` 可与当前画布不一致而不再报错；用户会收到「已跳过 N 个」或「请重新落地」的提示，旧工作流仍保留在记录里，切回原画布后可继续使用。
- 这些约定以 `remake-shell.css` + `style-contract.test.ts` 为事实源；`0015` 已精简为深层能力结论 + 逐轮修订索引，界面与布局决策统一指向本文。

## 验证

- `test/style-contract.test.ts`：三栏列宽/独立滚动/分隔线（`.rmk-workbench-plans` / `.rmk-workbench-editor` / `.rmk-workbench-side`）、胶片条 `auto-fill` 网格与 `16 / 10` 缩略图、添加卡无 `align-self: start`、逐镜网格 `align-items: start` 与标题块 `flex: 0 0 auto`、阶段/公式闭合容器、Dock 浮动卡且无 `::after` 遮罩、无开放细线的反向守卫、输入框可见边底。
- `test/remake-workspace.dom.test.tsx` / `test/remake-workbench.dom.test.tsx`：过期节点过滤与跳过/失效提示、胶片卡 meta 行结构。
- 无头 Chromium（构建后 `dist/style.css`）：三栏 184 / 632 / 384（1202px 容器，右栏 `scrollHeight 710 > clientHeight 481`）、900px 仍块流；胶片条 700px 折 2 行、卡片 132.8×211.1、添加卡同高；逐镜 4 列展开卡 894px / 其余 272px、`summary` 顶部对齐 480.1；阶段与公式条四边 1px + 12px 圆角。
