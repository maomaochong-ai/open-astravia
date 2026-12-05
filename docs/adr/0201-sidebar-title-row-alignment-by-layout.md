# ADR-0201：侧栏两段标题行的水平对齐由容器统一给出，不写对齐常量

## 状态

已接受（决策于 2026-11-30）。修订 ADR-0160 中「侧栏标题行」的形态部分。

## 背景

侧栏的「项目」标题行与「对话」标题行必须落在同一列：文字同一个 x，右侧「视图 / 更多 / 加号」
图标行同一个右边界。只要有一像素偏差，两段标题行看上去就是歪的。

旧结构里，项目区标题行由 `SidebarProjectsSectionView`（在 `ProjectsPanel` **外面**）渲染，而对话区
标题行在 `ProjectsPanel` 内部。于是两段的前置条件不同：

- 对话区标题行在 `ProjectsPanelView` 的 `px-1.5` 容器里，自己再用 `-mx-1.5 pl-1.5 pr-2.5`
  抵消容器内缩、把悬停背景铺满面板宽度；
- 项目区标题行在容器外，只能**手写** `pl-1.5 pr-2.5` 去凑同一个数，注释里留下
  「本行在面板之外，所以直接写 6/10」这样的推导。

这个推导不变量在代码里，只在注释里：任何人改 `ProjectsPanelView` 的内缩、或调整对话区标题行的
`-mx`/`pl`/`pr`，都不会让另一段跟着动，只会让两段错位，而且没有任何检查会失败。

## 决策

1. **两段标题行都必须在 `ProjectsPanelView` 的同一个带内缩的滚动列里**，水平内缩只由那一层给。
2. **标题行自己不写左内缩**（不写 `pl-*` / `px-*`）。右端写 `pr-1`：它与对话区标题行的
   `-mx-1.5 … pr-2.5` 净距相同（4px），两端的图标行因此落在同一列。
3. **标题行搬进 `ProjectsPanel`**，折叠状态从 props 改为 `sidebarProjectsOpenAtom`；折叠外观
   交给新的 `SidebarProjectDisclosure`（`theme-ui/project/SidebarProjectDisclosure`，触发按钮 +
   `grid-rows` 折叠内容，收起时 `inert` + `aria-hidden`）。
4. **删除 `SidebarProjectsSection`、`useSidebarProjectsSectionModel`、`SidebarProjectsSectionView`。**
   它们是这套错位的载体：一个只为承载面板外那一行而存在的包装层、一个空转的 model hook、一个
   没有其他调用方的视图。保留任一都会让「再写一次常量」变得容易。
5. `ProjectsPanel` 的 props 用 `projectsToolbarClassName` 承接主题自定义，宿主（`DefaultSidebar`）
   直接把 `classNames.projectsToolbar` 透传进去，与 `projectsList` 同一层级。

## 备选方案

- **保留面板外的那一行，只把常量抽成一个共享 token**（例如 `PROJECTS_TOOLBAR_INSET`）：两段仍然
  由两个互不相干的容器渲染，抽出来的 token 还是「靠常量对齐」，只是换了个名字；而且
  Tailwind 类名无法在运行时拼接，拿不到这类 token。
- **把两段标题行都抽到面板外**：对话区标题行要跟着滚动容器的悬停背景一起动，移出去会让它的
  `-mx-1.5` 抵消逻辑和列表的滚动联动一起失效，改动面比搬项目区那一行大得多。
- **用 CSS 变量 + 一层 wrapper 统一 padding**：最终还是要回答「谁是内缩的持有者」。容器已经
  是这个答案，再加一层抽象只是多一个可能漂移的地方。

## 后果

- 对齐成了布局性质：改 `ProjectsPanelView` 的内缩，两段一起动；改对话区标题行的右内距，只有
  意图明确时才会发生，且一眼能看出两段是否还齐。
- 「添加项目」入口的可见性与之前一致：标题行始终渲染（含平铺与无项目两种情形），加号在没有
  项目时常显、有项目时悬停出现。
- 未注册 `theme.sidebar.SidebarProjectsSection` 之类出口的插件不再拿得到那个包装层；本仓的
  `theme-sdk` 从未把它列为合同的一部分，`ProjectsPanel` 仍是公开出口。
- 回归由 `ProjectsPanel.alignment.test.tsx` 守住：两段同属一个 `px-1.5` 列、标题行不带左内缩、
  折叠状态由 atom 决定、无项目时标题行仍在。
