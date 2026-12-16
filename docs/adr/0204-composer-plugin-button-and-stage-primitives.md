# ADR-0204：输入栏插件按钮、悬停提示卡与宿主舞台基础件

## 状态

已接受（决策于 2026-12-07）。三段已全部实现，见「后果」。

## 背景

插件目前只能通过 `inputAction` 往输入栏上方那条「阶梯」里塞条目（`InputActionBarView`），
那里是**开关**语义的横排，不能承载「点一下做一件事」的按钮，也没有位置承载按钮自己的说明。

实际使用里缺的是三样东西：

1. **按钮位**：模型选择器左侧一个 14px 图标的按钮，点击执行插件声明的动作（例如「优化提示词」）。
2. **说明位**：悬停时出现一行提示卡，写清这个按钮做什么；插件可以在卡里放自己的快捷入口
   （例如「设置」）。
3. **舞台**：这类动作常常需要一块浮层让人做选择（挑风格、挑长度）。现在每个插件都得自己
   画一套弹层、自己处理宽度抖动与滚动，宿主没有可复用的基础件。

## 决策

### 1. 按钮与提示卡是宿主的形态，不是插件的

`packages/theme-ui` 提供一个新的宿主形态（暂定 `chat/ComposerPluginButton`）：

- 只接收 `icon`、`label`、`disabled`、`onClick`，以及 `hoverCard`：标题、一行说明、
  `entries`（可选项，插件提供的快捷入口）与 `onOpenSettings`。
- 提示卡固定一行：图标排在标题右侧，标题不换行；卡宽固定，不随文案忽宽忽窄。
- 按下按钮时立刻收起提示卡——否则「点按钮 → 卡还挂着 → 看起来点了两次」。
- 没有条目、没有设置入口时，卡里只留一行说明，不退化成空壳。

桌面端把它挂在模型选择器左侧，数据来自已有的 `pluginInputActionsAtom`：按插件声明顺序渲染，
`hardIsolation` 未激活的动作不出现（与 `useActivityTabDefinitions` 同一条判定，避免两处口径分叉）。

### 2. 舞台基础件抽成通用的，不做成「优化提示词专用」

`StageChoiceCard`（单选卡：标题 + 说明 + 选中态）与 `FadeScrollContainer`（上下渐隐 + 可滚动）
进 `packages/theme-ui`，由插件 SDK 以 `plugin-ui` 形态导出。理由是：这类浮层已经有四个插件
各写一套，宽度与滚动行为各不相同；再不收敛，第五个还会再写一套。

浮层右上角的图标入口（关闭按钮左边）由宿主壳提供 `headerActions` 槽位，插件只给节点。

### 3. 内置「优化提示词」插件走同一套能力

不新增专用通道：插件用 `inputAction` 声明按钮，用舞台基础件画选择卡，把草稿文本与用户选的
风格一起交给它在会话里已有的模型调用能力。草稿为空时按钮仍可点，点击后提示「先写点东西」。

## 备选方案

- **把按钮直接塞进 `inputAction` 阶梯**：那里是开关语义与横滚容器，按钮进去后要重写选中态、
  hover、溢出三套逻辑，且没有位置放提示卡。否。
- **让插件自己画按钮与提示卡**：宿主就管不了尺寸、层级与可访问名，十个插件会长出十种按钮；
  且插件运行时拿不到模型选择器的布局上下文，位置只能靠猜。否。
- **每个动作开一个独立浮层组件**：`StageChoiceCard` 这类形态会被复制 N 次，改一次样式要改 N 处。否。

## 后果

- 插件多一个可声明的入口；宿主多一层「按钮 + 卡」的外壳，尺寸与层级由宿主管。
- 分段实现（每段独立验收）：
  1. **按钮与提示卡（已完成）**：`packages/theme-ui/src/chat/ComposerPluginButton.tsx`
     （悬停/聚焦出卡、点按钮先收卡再执行、卡内设置入口）+ 插件 SDK
     `ctx.ui.registerComposerButton` + 桌面端 `ComposerPluginActions` 挂在模型选择器左侧
     （`DefaultInputBarConnector`）。Plugin API 提升到 `2.15.0`。
  2. **舞台基础件（已完成）**：`StageChoiceCard`（radiogroup 语义、方向键移动并选中、roving
     tabindex）、`StageDialogContent` 新增 `headerActions`（关闭按钮左边的图标入口）、已有的
     `ScrollFade` 一并开放；三者经 `plugin-ui` 出口发给插件，出口白名单测试同步锁定。
  3. **内置「优化提示词」插件（已完成）**：`packages/plugins/presets/prompt-optimize`。
     按钮 → 舞台（三档风格）→ `ctx.ai.complete` 改写 → `ctx.conversation.insertText` 写回，
     **不替用户发送**——改写对不对只有用户能判断，自动发送等于把一次不确定的改写变成不可撤销的动作。
     草稿读取按 `conversation.draft.read` 给：未授权时为 null 而不是空串（空串会让人以为「用户没敲字」）。
- 后续追补（同一轮）：① 提示卡打开时**不抢焦点**——Radix 默认把焦点移进 content，触发器的
  blur 会把卡收起、收起又回焦、再打开，一帧内来回，表现为悬停时图标跳动；同时指针进入卡片
  不算离开。② 舞台新增 `floatingSurface`：画布与说明列包进一块圆角 + 投影 + 面板底色的悬浮面，
  纯画廊舞台仍保持无卡片。③ 提示卡的设置入口有了**自己的**无障碍名（`settingsLabel`），
  不再复用按钮名导致读屏念两遍。
- 与参照实现的差异（有意为之）：提示卡除了悬停，**键盘聚焦也出卡**；按钮点击时从宿主读当下的
  会话坐标与草稿快照，插件不必自己维护；`ScrollFade` 复用既有实现，没有另造一个容器。
- 新增一个 `plugin-ui` 运行时导出要同时改**三处**，否则插件在加载时抛
  "does not provide an export named ..." 而整块消失（`SegmentedControl` 就这样让 git
  面板不见过）：`packages/theme-ui/src/plugin-ui/index.ts`、`plugin-ui/exports.test.ts`
  的白名单、以及主进程 `plugin-protocol.ts` 里 `theme-ui-plugin` 的 shim 代码块。
  本轮据此补上了 `Kbd`（只在白名单里被期待、实际没导出）与三个新形态。
- 风险：模型选择器左侧空间在窄窗口下会被压缩到不可点。按钮必须随 `narrow` 尺寸隐藏，
  与模型选择器同一断点，不给「看得见点不到」的形态。
