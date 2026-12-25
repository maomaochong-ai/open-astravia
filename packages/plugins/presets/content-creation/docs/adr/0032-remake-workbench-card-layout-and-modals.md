# 0032 短剧改编工作台：统一三栏卡片布局、顶部栏重构与弹窗化披露

- 状态：已接受
- 日期：2026-12-25
- 相关：0028 短剧改编工作台三栏分栏、胶片条网格、闭合容器线条与统一输入框（本文取代其中三栏分栏线、提示词原地展开与窄容器按钮排布的决策）

## 背景

工作台（Remake 工作台）在 0028 确立「三栏独立滚动 + 全高直角分栏线」后，用户在实机使用中反馈了三类无法靠单点数值修正的问题：

1. **三栏不是同一套卡片语言**：左中右三栏分别用全高 `border-right` / `border-left` 直角分界线、不同底色（`--otv-shell-bg` / `--od-bg`）和 16px 内边距拼接；栏内面板却是有边框、有圆角的卡片。同一屏里既有直角贯通线又有圆角卡片，边界风格割裂；三栏内容被各自的内边距推开，视觉间距过大。
2. **顶部栏与按钮组随意换行**：顶栏整体 `flex-wrap: wrap`，五个操作按钮在中等宽度下被逐个折行，主按钮、危险操作与标题混在一起；右栏制作阶段工具条、逐镜操作按钮与底部四个按钮也各自 `flex-wrap`，在 300–420px 的栏宽里会出现 3+1、2+3 这类不规则的断行。
3. **内联折叠展开影响卡片布局，且已不适配当前信息量**：逐镜卡的「查看拍摄提示词」和镜头卡的「更多镜头设置」都用 `<details>` 在卡片内部原地展开，展开后把后续内容整体下推，长提示词/整套镜头设置会把卡片撑得很高，阅读与编辑都拥挤。0028 当时因担心改动范围而否决弹窗方案，本次用户明确要求能弹窗的场景使用弹窗。

这些问题会决定后续所有工作台面板、按钮组与披露控件的写法，需要更新布局与交互约定。

## 决策

1. **三栏统一为「同一容器内的三张卡片」**：
   - 工作台根 `.rmk-workbench` 使用 `--otv-bg` 底色、10px 内边距与 10px 间距；顶部栏、状态条与主区按卡片纵向堆叠。
   - `.rmk-workbench-main` 在窄容器为单列、卡片之间 10px 间距；`@container (min-width: 960px)` 为 `196px minmax(0, 1fr) clamp(300px, 30%, 400px)` 三列网格、10px 间距，三栏各自 `min-height: 0; overflow-y: auto`。
   - 左中右三栏共用一条规则：`display: flex; flex-direction: column; gap: 12px; padding: 12px; border: 1px solid var(--od-border-subtle); border-radius: var(--od-radius-xl); background: var(--otv-shell-bg)`。删除 `border-right` / `border-left` 全高分栏线和三栏不同的底色/内边距；栏内的 `.rmk-workbench-panel` 继续作为更内层的 `surface-1` 圆角卡片，形成「栏卡片（16px）→ 面板卡片（12px）」两级层次。
   - 右栏 `.rmk-workbench-side` 不得再声明 `container-type: inline-size`：它与栏内同为查询容器的 `.rmk-workbench-panel` 叠加时，Chromium 首帧会把所有子面板算成 0×0（右栏只剩空卡片），直到强制重排才恢复。面板自身保留 `container-type: inline-size`，右栏只是普通 flex 容器；`style-contract.test.ts` 有反向守卫。
   - 空态改用同一套圆角卡片 `.rmk-workbench-empty`（虚线边框、`--od-radius-xl`）。

2. **顶部栏是独立卡片，标题区与操作区分区对齐**：
   - `.rmk-workbench-header` 为两列网格 `minmax(0, 1fr) auto`、圆角 `--od-radius-xl`、`surface-1` 底色与四边 1px 边框；左侧标题块 `.rmk-workbench-heading`（16px 标题 + 副标题，长标题省略），右侧 `.rmk-workbench-actions` 用 `role="group"` 收纳全部操作按钮。
   - 操作组默认 `flex-wrap: nowrap`，按钮 `flex: 0 0 auto` 不压缩、不换行；容器 `≤ 860px` 时顶部栏改为单列，操作组以 `grid-template-columns: repeat(auto-fit, minmax(112px, 1fr))` 排列，按可用宽度确定列数而不是逐按钮换行。
   - 状态提示条 `.rmk-workbench-notice` 改为独立圆角提示卡，不再用底边细线。

3. **按钮工具条用确定的网格代替任意换行**：
   - 制作阶段顶部工具条 `.rmk-stage-toolbar`：`repeat(auto-fit, minmax(118px, 1fr))`，按钮等宽拉伸。
   - 底部四个操作 `.rmk-stage-actions`：`repeat(auto-fit, minmax(120px, 1fr))`。
   - 逐镜卡操作 `.rmk-stage-shot-actions`：两列等宽网格（常规两按钮一行，排队时取消按钮与运行/导演按钮对齐成 2×2）。
   - 面板标题行 `.rmk-workbench-panel-head` 不换行，标题 `min-width: 0` 省略，添加类按钮不收缩。

4. **披露控件改为共享弹窗 `RemakeModal`**：
   - 新增 `src/remake/RemakeModal.tsx`：复用 `useDialogFocus` 做焦点管理与 Tab 陷阱，`role="dialog"`、`aria-modal="true"`，支持 Escape、点击遮罩关闭和右上角关闭按钮；视觉与工作台顶栏/栏卡片一致（`--od-radius-xl`、四边细边、`--otv-surface-1`、标题/副标题/内容/页脚四段结构）。
   - 制作阶段逐镜卡的「查看拍摄提示词」由 `<details>` 改为按钮 `.rmk-stage-prompt-trigger`，点击打开拍摄提示词弹窗：分块展示画面提示词、动作提示词与节点提示词，页脚提供「复制提示词」和「关闭」；无提示词时展示空态文案。
   - 工作区（步骤 2）镜头卡的「更多镜头设置」同样改为按钮 `.rmk-ws-shot-more`，在弹窗内渲染 `ShotEditor`；弹窗内删除镜头后自动关闭弹窗，避免索引失效。弹窗打开期间切换版本会清除状态。
   - 旧的内联展开样式（`.rmk-stage-shot-prompt` 的 `summary` / 内联 body、`.rmk-ws-shot-more > summary`）与嵌套 `<details>` 节点提示词移除；节点提示词现在是弹窗内的普通标签块。

5. **制作阶段刷新在加载期间保持可用**：`.rmk-stage-refresh` 不再因 `loading` 禁用（仅保留 `aria-busy` 状态标记），点击后用新的 `loadSeqRef` 序号取代仍在进行的慢加载，避免项目读取卡住时用户无法重试。

## 考虑过的方案

- **只在原三栏布局上把 `border-left/right` 改成圆角** —— 否决：三栏仍使用不同底色与内边距，圆角分栏会保留「间距大」「不闭合」的问题；改为独立栏卡片并统一表面、边线与间距才能形成一致的视觉语言。
- **保留 `<details>` 原地展开，仅做样式美化** —— 否决：用户明确要求弹窗；长提示词与整套镜头设置内联展开会改变相邻卡片高度并打乱阅读顺序，弹窗不占文档流且支持复制。
- **顶部栏操作收进「更多」下拉菜单** —— 否决：五个操作都是常用入口，收进菜单增加点击层级，且本任务只要求不随意换行与自适应；分组 + 窄容器自动网格已满足。
- **窄容器按钮组横向滚动** —— 否决：滚动条隐藏后用户不易发现右侧按钮，触屏也难以发现；`auto-fit` 网格把剩余按钮放到下一行且保持等宽，间距与对齐稳定。
- **为弹窗引入第三方组件库** —— 否决：仓库已有 `useDialogFocus` 与 `.otv-confirm-viewport` 遮罩体系，复用一个轻量 `RemakeModal` 与现有设计 token 更一致，也不增加依赖。

## 后果

- 工作台宽容器下三栏是同一规格的圆角卡片，栏间距 10px、栏内元素间距 12px；窄容器下三栏纵向堆叠为卡片；不再出现直角全高分栏线与不同底色拼接。
- 顶部栏在宽容器中保持单行（标题 + 五个操作），在 ≤860px 时操作组变成按宽度自动定列的等宽网格；状态提示以卡片形式出现在顶栏与主区之间。
- 制作阶段和逐镜操作的按钮组不再出现参差换行；长标题省略、按钮不收缩。
- 所有新的工作台面板应复用「栏卡片 → 面板卡片」两级结构；不要再给三栏加 `border-left` / `border-right` 分栏线。
- 「查看拍摄提示词」与「更多镜头设置」改为模态交互；任何新的披露内容优先复用 `RemakeModal`，不得再以 `<details>` 在卡片内展开长内容。
- 0028 中关于三栏分栏线、提示词原地展开、「提示词展开做成弹层被否决」的结论已失效；三栏分栏结构、胶片条网格、闭合容器与统一输入框等其余结论继续有效。

## 验证

- `test/style-contract.test.ts`：三栏共用圆角/边框/底色规则、无 `border-right/left` 分栏线、`196px / 1fr / clamp(300px, 30%, 400px)` 网格、顶部栏两列卡片与 `≤860px` 操作组网格、按钮工具条网格、弹窗圆角与提示词触发按钮。
- `test/remake-workbench.dom.test.tsx`：顶栏操作组包含 5 个按钮、主区为三栏卡片、点击拍摄提示词按钮打开 `role="dialog"` 弹窗并展示提示词后关闭。
- `test/remake-workspace.dom.test.tsx`：拍摄提示词弹窗（Escape 与关闭按钮、焦点返回触发按钮、节点提示词块）、更多镜头设置弹窗（内容在弹窗内、关闭后移除）。
- `test/remake-locale.test.ts`：新增 `remake.modal.close`、`remake.stage.copyShotPrompt`、`remake.stage.shotPromptCopied` 中英文键成对存在。
