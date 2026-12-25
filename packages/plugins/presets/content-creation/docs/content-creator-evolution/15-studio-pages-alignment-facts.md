# 内容创作插件三页面（项目/资产/模板库）与上游 opentv 对齐 —— 事实基线

> 只读调研，不修改源码。上游参照快照：`D:\open-source-projects\opentv` 当前工作区源码；插件目标：`packages/plugins/presets/content-creation`。
> 所有断言标注 Observed（已读源码）/ Inferred（由源码结构推出）/ Assumed。行号为读取时刻的行号。

---

## 0. 结论速览（供直接写 ADR）

1. **互动影游是真正的「整模块移植」**：`InteractiveHubView.tsx` 与上游逐段等价，只换掉五类基础设施边界（UI 套件 / 图标 / i18n / API / 媒体与导航），类名 `.otv-ig-*` 与内联令牌 `var(--od-space-*)` / `var(--otv-*)` 逐字保留。
2. **模板库页已接近对齐**：`template-helpers.ts` 是逐字移植；`TemplateDetailModal.tsx` 是忠实移植（原生 `<dialog>` + `.otv-tpl-*`，上游同名 CSS `template-detail-modal.css` 的 `[open]`/`::backdrop` 选择器证明上游也用原生 dialog）；`FeaturedTemplateCard.tsx` 近乎逐字；只有 `FeaturedTemplateWall.tsx` 因「插件是客户端、模板目录是本地静态数据」做了预期的本地适配（回调 props + 静态 `FEATURED_CANVAS_CASES`，去掉服务端模板目录/深链/埋点/自动布局）。
3. **项目页与资产页是本次真正的「自成一套」重灾区**：与上游共享类名（`.otv-card`/`.otv-grid-3|4`/`.otv-page-*`/`.otv-filter-bar`/`.otv-search-wrap`/`.otv-media-stage`/`.otv-media-badge`/`.otv-asset-body`）已移植到位，但**控件层没有走互动影游那套本地 UI 套件**，而是退化成「原生 `<button class="otv-subbar-btn">` + Tailwind 任意图标类 `icon-[lucide--*]` + 内联 style」的自制方案，与上游 `open-design-ui` 的 `Button/IconButton/Tabs` 结构、与互动影游的 `ig-ui.tsx`/`ig-icons.tsx` 两处都不一致。
4. 具体「有问题用法」已定位到行（见 §3.4 / §4.4）：`icon-[lucide--*]` 任意类、`text-muted-foreground`/`bg-black/45`/`flex gap-2` 等 Tailwind 工具类与 `.otv-*` 混用、自制的 `otv-modal-backdrop`/`otv-asset-dialog` 弹层、项目页残留的 `.my-templates-*` 死代码块。

---

## 1. 对齐基准：互动影游「整模块移植」的可复制清单

来源：插件 `src/interactive/InteractiveHubView.tsx`（317 行）与上游 `web/src/components/interactive/InteractiveHubView.tsx`（332 行）逐段对照（Observed）。

### 1.1 它做了什么

两侧组件几乎逐段等价，DOM 骨架、类名、内联样式令牌全部保留。上游 332 行 vs 插件 317 行，差异只集中在「基础设施边界的替换」，见下表（Observed）：

| 边界 | 上游（`opentv`） | 插件（互动影游） |
| --- | --- | --- |
| UI 套件 | `open-design-ui/button|icon-button|badge|divider` | `ig-ui.tsx`（`Button`/`IconButton`/`Badge`/`Divider`/`SelectDropdown`/`Dropdown*`/`Slider`） |
| 图标 | `open-design-ui/icons/*`（`Ri*` 组件） | `ig-icons.tsx`（同名 `Ri*` 组件本地重导出） |
| i18n | `@/i18n/interactive-studio` | `i18n/studio.ts`（`getInteractiveStudioCopy(zh)`） |
| API | `@/api/interactive`（服务端） | `api-bridge.ts` → `local-api.ts`（本地存储实现） |
| 媒体 | `productMediaUrl('/stills/...')` | `stills.ts`（`stillUrl(name)` 本地资源） |
| 模板数据 | `@shared/interactive-templates` | `templates.ts`（本地常量） |
| 导航 | `useNavigate` + `buildWorkspacePath(...)` | 回调 props（`onOpenStory`） |
| 全局状态 | `useAppStore`（zustand） | `runtime` prop + 本地 `useState` |
| 埋点 | `trackUiClick(...)` | 移除 |
| CSS 注入 | `<LazyStyle css={interactiveCss?inline}>` | 静态 import（随 `index.css` 打包） |

### 1.2 类名与令牌如何落地（Observed）

- 页面根类 `.otv-ig-hub`，分区 `.otv-ig-hub-hero`/`.otv-ig-poster-strip`/`.otv-ig-hub-intro`/`.otv-ig-hub-actions`/`.otv-ig-hub-body`/`.otv-ig-library`/`.otv-ig-card`/`.otv-ig-templates`/`.otv-ig-empty`/`.otv-ig-chip`/`.otv-ig-textarea`/`.otv-ig-script` —— 与上游完全一致。
- 内联样式对象 `row`/`grid`/`panel` 使用 `var(--od-space-*)`、`var(--otv-surface-1)`、`var(--otv-border-subtle)`、`var(--otv-radius-lg)`，逐字一致（上游 `InteractiveHubView.tsx:38-41` == 插件 `InteractiveHubView.tsx:32-35`）。
- CSS 文件：上游 `web/src/components/interactive/interactive.css` + `interactive-hub.css`；插件 `src/interactive/interactive.css` + `interactive-hub.css` + `ig-ui.css`（`ig-ui.css` 是本地 UI 套件的样式，上游没有——上游靠 `open-design-ui` 自带样式）。

### 1.3 哪些上游能力被排除/本地占位（Observed，插件 `InteractiveHubView.tsx:291-302`）

- `importExisting`（从已有项目/画布导入）区块：上游是**可用的**项目/画布两级下拉（`useAppStore.projects` + `project.canvases`，见上游 295-318 行）；插件两个 `SelectDropdown` 均 `disabled`，硬编码单选项 `value="local"` / `value="default"`，`onValueChange={() => undefined}` —— 即「本地占位，未实现」。这是样板本身留下的一处已知断点（Inferred：插件宿主无多项目/多画布概念，后续若有宿主画布 API 应回填）。

### 1.4 可复制的规则（本次三页面重构应逐条套用）

1. **整模块移植**：领域结构、组件拆分、类名（页面专属前缀 `.otv-*`）、内联令牌全部照搬；只改「边界替换」。
2. **UI 套件统一走 `ig-ui.tsx` + `ig-icons.tsx`**（插件内唯一权威控件/图标来源），不做第三方 `open-design-ui` 依赖，也不手写裸 `<button>`。
3. **令牌单一来源 `src/styles/opentv-tokens.css`**（见 §2），组件/页面 CSS 只用 `var(--od-*)`/`var(--otv-*)`，不硬编码色值（有 `style-contract.test.ts` 机械校验）。
4. **导航/状态/埋点**：上游的 `navigate`/zustand/`trackUiClick` 全部换成回调 props + `runtime` + 本地 state。
5. **服务端/账号能力**（模板目录、成本、项目 cover、真实画布导入）不移植，本地占位或省略，并在 ADR 记录排除项。

---

## 2. 令牌与 CSS 来源（回答「额外问题 2」）

### 2.1 上游令牌文件

- 上游语义令牌：`web/src/styles/tokens.css`（Observed，文件头注释「OpenTV semantic token bridge to open-design-ui's canonical --od-* tokens」）。
- 上游结构令牌：来自依赖 `open-design-ui` 的 `dist/tokens.css`（`--od-*` 结构令牌 + `--od-neutral-n*` 调色板）。
- 上游**没有** `opentv-tokens.css` 这个文件（glob 全仓无匹配，Observed）。

### 2.2 插件令牌文件

- 插件 `src/styles/opentv-tokens.css` 是上游 `tokens.css` 的**本地移植 + 宿主重映射**（Observed，文件头注释第 2-4 行明确列出两个上游来源，并把「Colour tokens are remapped onto Astravia host semantic variables」）。
  - `--od-*` 结构令牌：原样重定义为具体像素/字号/间距值（`--od-space-*`、`--od-text-*`、`--od-radius-*` 等）。
  - `--od-*` 语义色 → 映射到 Astravia 宿主 CSS 变量：`--od-bg: var(--background)`、`--od-card: var(--card)`、`--od-border: var(--border)`、`--od-accent: var(--primary)`、`--od-danger: var(--destructive)`、`--od-focus: var(--ring)` 等（`opentv-tokens.css:107-155`）。
  - `--otv-*` 语义令牌 → 用 `color-mix` 从 `--od-*` 派生（`--otv-surface-1`/`--otv-surface-2`/`--otv-text-1..3`/`--otv-border-subtle`/`--otv-focus`/`--otv-accent` 等，`opentv-tokens.css:163-353`）。

### 2.3 互动影游用到的令牌与 CSS（回答「额外问题 2」前半）

- 互动影游**复用同一份** `src/styles/opentv-tokens.css`（它没有自己单独的令牌文件），通过 `src/styles/index.css:14` `@import "./opentv-tokens.css"` 全局注入。
- 互动影游自身 CSS：`src/interactive/interactive.css`、`src/interactive/interactive-hub.css`、`src/interactive/ig-ui.css`（对应上游 `web/src/components/interactive/interactive.css`、`interactive-hub.css`，上游无 `ig-ui.css`）。
- 结论：**三页面重构应继续复用 `opentv-tokens.css`，不要新建令牌层。**

### 2.4 三页面上游 CSS 的确切路径与关键类（§3/4/5 的 E 项汇总）

| 页面 | 上游 CSS 文件 | 关键类 |
| --- | --- | --- |
| 项目页（共享） | `web/src/styles/global.css`（`.otv-card` 2094、`.otv-grid-3` 1936、`.otv-page-header` 2511、`.otv-page-title` 2541、`.otv-filter-bar` 2557、`.otv-search-wrap` 2486、`.otv-project-*` 2106-2179/284-295、`.otv-media-stage` 2573、`.otv-media-badge` 2593、`.otv-asset-body` 2675、`.otv-pill-count` 2565、`.otv-muted/.otv-subtle` 2471、`.otv-form-row` 2442、`.otv-project-skeleton*` 2413-2425） | 见左 |
| 资产页（专属） | `web/src/components/home/assets-view.css`（`.otv-asset-card`、`.otv-asset-preview`、`.otv-link-action`、`.otv-asset-dialog .otv-modal-title`） | 见左 |
| 模板库（卡片/墙） | `web/src/styles/global.css` 3668+（`.otv-featured-grid` 3668、`.otv-featured-card` 3686、`.otv-featured-cover` 3690 等）+ `web/src/components/home/home-motion.css`（157-219，入场动画/悬停遮罩） | 见左 |
| 模板详情弹层 | `web/src/components/home/template-detail-modal.css`（`.otv-tpl-dialog` 1、`[open]` 15、`::backdrop` 20、`-header` 24、`-body` 69、`-media-stage` 93、`-media-stage[data-portrait]` 104…共 800+ 行） | 见左 |

（行号为 grep 命中的 global.css 行号，Observed。）

---

## 3. 项目页面差异清单

上游：`web/src/pages/ProjectsPage.tsx`（薄壳）→ `web/src/components/home/ProjectsView.tsx`（282 行）。
插件：`src/studio/StudioProjectsView.tsx`（748 行）+ `src/studio/studio-projects.css`。

### 3.1 A. 节点/结构差异（Observed）

| 区块 | 上游 | 插件 | 差异 |
| --- | --- | --- | --- |
| 根容器 | `<div class="otv-projects-drop-wrap" data-testid="projects-view">`（71-102 行，含拖拽 handlers） | 同（463-473 行） | 一致 |
| 拖拽遮罩 | `.otv-bundle-drop-overlay > .otv-bundle-drop-pill`（图标 `RiUpload2Line`） | 同结构，图标 `icon-[lucide--upload]` | 图标来源不同（见 C） |
| 页头 | `<h1.otv-page-title>` + `.otv-project-header-actions` 内 3 个 `Button`（115-169 行） | 同 `.otv-page-header`，但 3 个裸 `<button.otv-subbar-btn>`（484-527 行） | 控件不同 |
| 筛选 | `Tabs`/`TabsList`/`TabsIndicator`/`TabsTrigger`（pill，172-196 行） | 裸 `<button.otv-chip>` + `aria-pressed`（530-544 行） | 结构不同，`.otv-chip` 是插件自造类 |
| 搜索 | `.otv-search-wrap` + `RiSearchLine.otv-subtle`（198-206 行） | 同 `.otv-search-wrap` + `icon-[lucide--search]`（545-554 行） | 图标来源不同 |
| 骨架 | 3 个 `.otv-project-skeleton`（`!projectsLoaded` 时，209-218 行） | 6 个（`items===null` 时，557-565 行） | 数量不同（6 vs 3） |
| 空态 | `RiClapperboardLine.otv-subtle` + `.otv-muted`（219-223 行） | `icon-[lucide--clapperboard]` + `.otv-muted`（566-572 行） | 图标来源不同 |
| 卡片 | `Link.otv-project-open`（231 行）+ `ProjectCover`（238 行，`useProjectCovers` 多源封面）+ `.otv-project-cost`（244 行，`totalCostUsd`） | `<button.otv-project-open>`（580 行）+ 静态 `<img src=UPSTREAM_STILLS["project-studio"]>`（590 行）+ 无 cost；**多出** `.otv-project-desc`（600-604 行，描述段） | 封面是硬编码单图；缺成本；多描述段 |
| 改编链接 | `Link.otv-project-meta data-testid="project-adaptation-link"`（256-262 行） | `<button.otv-project-adaptation-link onClick>`（618-626 行） | 元素/类名不同 |
| 卡片动作 | `ProjectDownload` + `IconButton ghost` 删除（263-274 行） | 两个裸 `otv-subbar-icon-btn`（导出 628-638 / 删除 639-652 行） | 控件不同 |
| 新建/链接/删除弹层 | `openModal('link-folder')` + `handleQuickNew()`（无内联表单） | 自制 `ProjectFormDialog` + `ConfirmDialog`（660-745 行） | 交互模型不同 |

### 3.2 B. 布局差异

- 网格：两侧都是 `.otv-grid-3`（3 列，920px→2 列，560px→1 列）。插件 `studio-projects.css:30-46` == 上游 `global.css:1936` 的响应式（Inferred：类定义等价，未逐字比对 global.css 的 media query 断点，但插件注释自述与上游一致）。
- 无吸顶/无折叠面板差异。布局层面基本一致，差异集中在控件与图标。

### 3.3 C. 样式/类名差异（两类「有问题用法」）

① 混用 Tailwind 工具类与上游令牌类（Observed，`StudioProjectsView.tsx`）：
- `icon-[lucide--folder-input]`（492）、`icon-[lucide--upload]`（477/502/524）、`icon-[lucide--plus]`（524）、`icon-[lucide--search]`（546）、`icon-[lucide--clapperboard]`（568）、`icon-[lucide--stack]`（611）、`icon-[lucide--download]`（637）、`icon-[lucide--trash-2]`（651）—— 全部是 `@iconify/tailwind4` 任意图标类（`index.css:4` `@plugin "@iconify/tailwind4"`），不是 `.otv-*` 令牌类。
- `otv-modal-backdrop absolute inset-0 bg-black/45`（224 行）—— `.otv-*` 类与 Tailwind 工具类 `absolute inset-0 bg-black/45` 混写。
- `flex gap-2`（698）、`min-w-0 flex-1`（700）、`shrink-0`（708）、`block size-3.5` / `block size-3` / `block size-4`（图标上）—— Tailwind 工具类散布。
- `icon-[lucide--search] block size-3.5 shrink-0`（546）—— 任意图标类 + 工具类 + 硬编码尺寸并存。

② 其他反模式（Observed）：
- **字符串 ID**：`StudioProjectItem.id = `${projectId}:${cwd}``（163 行），`data-testid="project-card-${id}"`，测试依赖 `project-card-project-1:C:/project` 这种拼接；上游用 `project-card-${p.id}`（纯 projectId）。
- **嵌套 `<label>`**：`ProjectFormDialog` 内 `<label.otv-project-dialog-field><span>…</span><input/></label>`（671-681、718-727 行）—— 这是**合法**的 label 包裹 input（非嵌套 label），但上游无此结构（上游不弹表单）。注意：ADR-0141 曾指出 remake 模块有「嵌套 label」问题，这里项目页是 label 包 input（合法），不算同款缺陷，但仍是「插件自造表单」而非上游交互。
- **内联 style 魔法**：`.otv-search-wrap` 上 `style={{ width: "min(240px, 100%)", maxWidth: "100%" }}`（545 行）——上游同样写法（198 行），属上游原样，非插件问题。
- **死代码块**：`studio-projects.css:322-438` 定义了 `.my-templates-panel/.my-templates-head/.my-templates-action*/.my-templates-list/.my-template-card/.my-template-open/.my-template-icon` 一整套「My templates」样式，但 `StudioProjectsView.tsx` 通篇未引用任何 `.my-template*`（Observed：grep 无引用）。Inferred：这是上一轮模板功能迁移留下的**残留死代码**，应删除。

### 3.4 D. 功能/交互断点（Observed）

1. **导入模型不同**：插件 `importFile` 只收 `.json` 文档（`importProjectDocument`，399-411 行）；上游导入 `.opendesign-tv.zip` 项目包（`importProjectZip` + `PROJECT_IMPORT_ACCEPT`，且按钮显示 `ZIP · {progress}%` 进度）。拖拽只收 `.json`（插件 400 行）vs 上游只收 `.zip`（96 行）。→ 这是「导入」交互的实质差异，需 ADR 决定是否保留插件 JSON 导入（插件无 zip 打包能力，属合理本地化，但要在 ADR 记录）。
2. **新建交互不同**：插件「新建」弹名称表单 → `createProject(name, cwd)`；上游 `handleQuickNew()` 直接建空项目。→ 插件多了表单步骤。
3. **卡片成本缺失**：上游显示 `$.otv-project-cost`（`totalCostUsd`）；插件无成本（无服务端计费，合理排除，ADR 记录）。
4. **项目封面**：上游 `ProjectCover` 多源封面（缩略图/视频帧）；插件硬编码单张 `project-studio` 静态图。→ 视觉保真度差异，属「本地占位」。
5. **过滤匹配范围**：插件搜索匹配 `name/cwd/description`（312-316 行）；上游只 `name/rootDir`（65-68 行）。插件多匹配了 description（合理增强，但属偏差）。

### 3.5 E. 上游 CSS 路径与关键类（见 §2.4 表；补充）

- 项目页共享类全部在 `web/src/styles/global.css`（无独立 `projects-view.css`）。
- 插件侧对应：`src/studio/studio-projects.css`（承载「共享 + 项目专属」两类规则，与上游「共享进 global.css、专属进 assets-view.css」的拆分方式不同）。

---

## 4. 资产页面差异清单

上游：`web/src/pages/AssetsPage.tsx`（薄壳）→ `web/src/components/home/AssetsView.tsx`（294 行）。
插件：`src/studio/StudioAssetsView.tsx`（390 行）+ `src/studio/studio-assets.css`。

### 4.1 A. 节点/结构差异（Observed）

| 区块 | 上游 | 插件 | 差异 |
| --- | --- | --- | --- |
| 根容器 | `<div data-testid="assets-view">`（110 行） | 同（185-188 行） | 一致 |
| 页头 | `.otv-page-header` + `.otv-page-title` + `.otv-page-subtitle`（112-121 行） | 同（189-194 行） | 一致 |
| 筛选 | `Tabs` pill（124-148 行） | 裸 `<button.otv-chip>` + `aria-pressed`（196-212 行） | 结构不同（同项目页） |
| 搜索 | `.otv-search-wrap` + `RiSearchLine.otv-subtle`（150-158 行） | `.otv-search-wrap` + `icon-[lucide--search]`（214-226 行） | 图标不同 |
| 分页 | `.otv-form-row` + `Button`（161-171 行） | `.otv-assets-pager` + 裸 `otv-subbar-btn`（228-250 行） | 容器类名不同（`.otv-form-row` vs `.otv-assets-pager`） |
| 骨架 | 上游无独立骨架（直接空态/列表） | 4 个 `.otv-project-skeleton`（252-259 行） | 插件多骨架态 |
| 卡片 | `<div.otv-card.otv-asset-card>`（185 行，无 data-testid） | `<article.otv-card.otv-asset-card data-testid="asset-card-${id}">`（272 行） | 元素/测试 id 不同 |
| 媒体舞台 | `MediaThumbnail`（194 行）/ `audio.otv-audio-stage`（198 行）/ `otv-script-stage` + `FileIcon`（207-216 行） | `img/video.otv-asset-preview`（274-297）/ `audio.otv-audio-stage`（298-307）/ `script.otv-script-stage` + `icon-[lucide--file-text]`（308-317） | 图标来源不同；插件 script 图标带 `text-muted-foreground` |
| 徽章 | `RiImageLine/RiFilmLine/RiMusic2Line/FileIcon`（218-226 行） | `icon-[lucide--image/film/music/file-text]`（319-332 行） | 图标来源不同 |
| 名称 | 内联 style（230-241 行） | `.otv-asset-name` 类（335-337 行） | 插件更干净，但类名是自造的（上游无 `.otv-asset-name`） |
| 打开项目 | `Button.plain.otv-link-action` + `RiArrowRightUpLine`（255-265 行） | `button.otv-link-action` + `icon-[lucide--arrow-up-right]`（342-350 行） | 图标不同 |
| 预览弹层 | `@base-ui/react/dialog` 的 `Dialog.Root/Viewport/Popup`（`otv-modal-backdrop`/`otv-modal.otv-asset-dialog`/`otv-modal-header`/`otv-modal-title`，273-291 行） | 自制 `otv-modal-backdrop` + `otv-popover.otv-asset-dialog` + `otv-asset-dialog-header/-title`（358-387 行） | 弹层实现与类名都不同 |

### 4.2 B. 布局差异

- 网格：两侧 `.otv-grid-4`（4 列，1180→3、900→2、560→1）。插件 `studio-assets.css:3-25` == 上游 `global.css:1930`（Inferred：断点等价，插件注释自述一致）。
- 分页位置：上游分页在列表上方（`otv-form-row`），插件也在上方但类不同。无布局级差异。

### 4.3 C. 样式/类名差异

① 混用 Tailwind 工具类（Observed，`StudioAssetsView.tsx`）：
- `icon-[lucide--search] block size-3.5 shrink-0`（215）、`icon-[lucide--images] block size-6`（262）、`icon-[lucide--file-text] block size-5 text-muted-foreground`（310，**`text-muted-foreground` 是宿主 Tailwind 色工具类**）、`icon-[lucide--image/film/music/file-text] block size-3`（321-328）、`icon-[lucide--arrow-up-right] block size-3`（349）、`icon-[lucide--x] block size-4`（375）。

② 其他反模式：
- 自制弹层类 `.otv-asset-dialog`/`.otv-asset-dialog-header`/`.otv-asset-dialog-title`（`studio-assets.css:187-215`）与上游 `.otv-modal`/`.otv-modal-header`/`.otv-modal-title` 不同名——如果宿主已有 `.otv-modal*` 基础类（供其它弹层复用），这里应统一。
- `WAVE_HEIGHTS` 魔法数组（`StudioAssetsView.tsx:7`）+ `style={{ height }}` 内联（302 行）——上游同样有此魔法数组（`AssetsView.tsx:27`），属上游原样，非插件问题。
- `STILL_BY_KIND` 静态占位图（8-12 行）替代上游 `MediaThumbnail` 的按资源取帧。

### 4.4 D. 功能/交互断点（Observed，重点）

1. **缺中间产物过滤**：上游 `visibleAssets` 隐藏 `readme` 脚本和 `orig-shot-|orig-clip-|orig-audio-|remake-image-|remake-video-|remake-audio-|role-` 前缀的中间产物（`AssetsView.tsx:60-72`）。插件 `loadStudioAssets` 无此过滤——**资产页会显示 remake 中间产物和 readme 脚本**，这是功能性回归/断点。
2. **徽章标签逻辑**：上游 `badgeLabel` 含 `isSubtitlePath → subtitles`、`category==='final' → final`、category 回退（97-107 行）；插件只有 `script/final/kind` 三分支（178-182 行），无字幕/无 category 回退。
3. **预览弹层能力**：上游弹层只播 video/img（284-286 行）；插件多支持 script 预览（`<pre.otv-script-preview>`，383 行）——插件增强，但弹层实现是自制（上游用 `@base-ui` 的 `Dialog`，含焦点管理/无障碍）。
4. **model3d 资产**：上游有 `model3d` 分支 + `ModelAssetIcon`（183/207 行）；插件 `StudioAssetKind` 只有 `image/video/audio/script`（14 行），无 3D 模型资产。
5. **刷新机制**：上游 `focus`/`visibilitychange` 自动 `refreshAllAssets`（42-58 行）；插件只在 `cwd/runtime` 变化时 `useEffect` 重载（136-145 行），无窗口聚焦刷新。

### 4.5 E. 上游 CSS 路径与关键类（见 §2.4；补充）

- 资产专属类在 `web/src/components/home/assets-view.css`（`.otv-asset-card`/`.otv-asset-preview`/`.otv-link-action`/`.otv-asset-dialog .otv-modal-title`），共享网格/页头/卡片基类在 `global.css`。
- 插件 `src/studio/studio-assets.css` 把 `.otv-grid-4` 也放在此文件（上游 `.otv-grid-4` 在 global.css）。

---

## 5. 模板库页面差异清单

上游：`web/src/components/home/FeaturedTemplateWall.tsx`（518 行）+ `FeaturedTemplateCard.tsx`（94 行）+ `TemplateDetailModal.tsx`（1000+ 行）+ `templateHelpers.ts`（95 行）。
插件：同四个文件（`src/studio/`），+ `featured-cases.ts`（数据）+ `template-cover-image.tsx` + `use-media-scrubber.ts`。

### 5.1 A/B/C 逐文件差异

**`template-helpers.ts` —— 逐字移植（Observed）**：插件 95 行与上游 95 行完全一致（`resolveTemplateMode`/`shouldShowWorkflowNodes`/`filterVisibleCategories`/`normalizeCreationPrompt`/`KNOWN_MODEL_LABELS`/`formatModelLabel`）。无需改动。

**`FeaturedTemplateCard.tsx` —— 近乎逐字（Observed）**：
- 差异仅 3 处：① `Button` → 裸 `<button>`（`otv-featured-poster`/`otv-featured-use`/`otv-featured-title-btn`，49-101 行）；② `buttonClasses('primary', buttonSizes.lg)` → 硬编码 `ig-btn ig-btn-primary ig-btn-lg`（51 行）；③ 多 `cardTestId` prop（55 行）＋ action 文案 `t('studio.templates.card.use/remix')`（49 行）。`RiPlayFill` 走 `ig-icons`。类名 `.otv-featured-*` 全部一致。

**`TemplateDetailModal.tsx` —— 忠实移植，已对齐（Observed）**：
- 类名 `.otv-tpl-*` 与上游 `template-detail-modal.css` 逐类对应；用原生 `<dialog>` + `showModal()`（682/530 行），上游同（上游 `TemplateDetailModal.tsx:562/713`，`showModal` + `<dialog>`）。
- 边界替换：`ig-ui` 的 `Button/IconButton/Dropdown*/Slider` + `ig-icons`；`onRemix` → `onUse`（上游 507/871 行 `onRemix`，插件 `onUse` 478-490 行）；`pushToast` 换成 `toast` prop。
- **结论：模板详情弹层不在本次重写范围**，其测试不应被破坏。

**`FeaturedTemplateWall.tsx` —— 结构对齐但做了预期的本地适配（Observed）**：
- 保留：分类 tabs（`.otv-featured-tab`）、模式筛选（`.otv-featured-mode-btn`）、`.otv-featured-grid`、`HOME_VISIBLE_LIMIT=18`、`rankTemplate`、去重相邻重复逻辑、`filterVisibleCategories`、`.otv-featured-empty`/`.otv-featured-more`。
- 本地适配（上游能力 → 插件替换）：
  - 模板目录来源：上游 `useAppStore.templates`（服务端 Prism/repository 合并 + `mapTemplateCategory`，87-192 行）→ 插件静态 `FEATURED_CANVAS_CASES`（`featured-cases.ts`，56-60 行）。
  - 深链：上游 `?category=`/`?template=` 解析（204-223 行）→ 插件无。
  - 应用模板：上游 `createProjectFromTemplate`/`createProject`+`setNodes`+`setEdges`+`markCanvasPendingTemplateLayout`+`ensureNonOverlappingLayout`+`navigate`（273-338 行）→ 插件 `onUseTemplate` 回调（由 `ContentStudioHub` 决定 dispatch/打开 remake）。
  - 详情打开：上游 `setPreviewId` + `TemplateDetailModal`（内部 state）→ 插件 `onOpenDetail` 回调。
  - `remixMetaLine` 辅助函数（上游）→ 插件内联三目（193-197 行）。
  - 埋点 `trackUiClick` → 移除。
- 差异点 1：模式筛选显示条件——上游 `modeCounts.canvas>0 && modeCounts.remix>0` 才显示（410 行）；插件 `categoryItems.length>0` 即显示（157 行）。Inferred：导致「单一模式分类」也显示 3 个模式按钮（含数量为 0 的）。
- 差异点 2：`.otv-featured-tab`/`.otv-featured-mode-btn` 上游用 `Button`，插件用裸 `<button>`（139-176 行）。

### 5.2 D. 功能差异小结

- 模板库整体交互（分类/模式筛选/空态/详情弹层/应用）已对齐；核心差异是**模板目录与「应用模板」动作的后端**被本地化为静态数据 + 回调，属预期排除项（插件是客户端、无服务端模板目录与 zip bundle）。ADR 应记录该排除项，不视为缺陷。
- 唯一「疑似偏差」：模式筛选的显示条件（5.1 差异点 1），建议重写时对齐上游 `modeCounts.canvas>0 && modeCounts.remix>0`。

### 5.3 E. 上游 CSS 路径（见 §2.4；补充）

- 卡片/墙：`global.css:3668+`（`.otv-featured-*`）+ `home-motion.css:157-219`（入场动画 + 悬停遮罩）。
- 详情弹层：`template-detail-modal.css`（800+ 行，`.otv-tpl-*`）。
- 插件对应：`src/studio/template-library.css`（`.otv-template-link`/`.otv-featured-*`/`.otv-tpl-card*`/`.otv-tpl-sample-cover`）+ `src/studio/template-detail.css`（`.otv-tpl-*`，812+ 行）。
- 注意：插件 `template-library.css` 里 `.otv-tpl-card*`（349-382 行）是「My templates」自定义模板卡的插件专属类，与上游无对应（上游自定义模板在别处），需确认是否仍被引用。

---

## 6. 额外三件事确认

### 6.1 ADR 索引与编号（回答「额外问题 1」）

1. **插件 `docs/adr/` 下没有 README 索引**（Observed：`dir_tree` 仅 `0141-remake-module-rebuild.md` + `screenshots/` 空目录，无 `.gitignore` 隐藏文件——`glob **/*` 只返回 0141 一个文件）。
2. 事实包 `14-opentv-node-dock-facts.md` 引用的 `docs/adr/README.md` 实际是**仓库根目录**的 `D:\open-source-projects\open-astravia\docs\adr\README.md`（存在，Observed）。插件的 `docs/adr/` 与仓库根 `docs/adr/` 是**两个不同目录**，前者没有自己的索引。
3. **0141 引用的「ADR-0113/0116 互动影游整模块移植」是错误/过时引用**（Observed）：仓库根 `docs/adr/` 里 `0113` = `0113-plugin-install-activates-immediately.md`（插件安装即激活）、`0116` = `0116-message-feed-local-rendering-extensions.md`（消息列表基座），都与「互动影游整模块移植」无关。互动影游的移植过程**没有对应的 ADR 文件**（插件 `docs/adr/` 只有 0141，仓库根无互动影游移植 ADR），其事实记录在 `docs/content-creator-evolution/` 的事实包里。
4. **编号方案混乱**（Inferred）：插件 `0141-remake-module-rebuild.md` 使用了「仓库根全局 ADR」风格的编号 0141，但**仓库根已有一个 `0141-agent-team-reciprocal-questions-do-not-start-response-loops.md`**，两者编号冲突（分属不同目录，无实际文件冲突，但编号语义重叠）。同时事实包 14 又曾引用「0006/0007」这种插件本地小编号，说明历史上存在过「插件本地 ADR 编号」的想法但未落地。
5. **建议新 ADR 编号**（Assumed，供决策）：两条可选——(a) 沿插件自身 `docs/adr/` 的现有编号续为 `0142`（保持与 0141 连续），并明确「插件内 ADR 编号独立于仓库根」；(b) 在插件 `docs/adr/` 补一个 `README.md` 索引，声明插件 ADR 的编号空间与仓库根 `docs/adr/` 分离。**无论选哪条，都应在同一变更中修正 0141 里「ADR-0113/0116」的错误引用。**

### 6.2 互动影游 CSS 与令牌来源（回答「额外问题 2」）

已在 §2 完整回答：上游 `interactive.css`/`interactive-hub.css`；插件 `interactive.css`/`interactive-hub.css`/`ig-ui.css`；令牌**复用** `src/styles/opentv-tokens.css`（非独立令牌层），即上游 `tokens.css` 的本地移植。

### 6.3 现有测试文件断言与重构影响（回答「额外问题 3」）

| 测试文件 | 实际断言内容 | 重构是否影响 |
| --- | --- | --- |
| `test/studio-pages.dom.test.tsx` | ① remake 启动页/工作台流程（前 3 个 it，断言 `studio.remake.*`、`.rmk-*`、`video.rmk-sample-media`）；② hub 导航（`studio.nav.*`、`.otv-featured-card` 数量=11、skills）；③ **项目页**：`projects-view`、`.otv-page-header .otv-page-title`、`.otv-filter-bar .otv-search-wrap`、`.otv-grid-3 .otv-card.otv-project-card`、`.otv-project-desc`、`data-testid="project-card-${projectId}:${cwd}"`、`projects-filter-*`、`projects-new-btn`/`project-new-dialog`/`project-new-name`/`project-link-*`/`projects-import-input`/`project-export-*`/`project-delete-*`/`confirm-dialog-confirm`、`otv-media-badge`=9:16；④ **资产页**：`assets-view`、`asset-card-${id}`、分页 `1 / 2`、`assets-filter-*`、`assets-next/prev`、`asset-open-project-*`、脚本条目 `asset-card-script:` | **会受影响**：项目/资产两个 `it`（379-439、441-571 行，以及 275-344 资产）断言了 `data-testid` 命名、`.otv-chip` 筛选按钮（`projects-filter-*`/`assets-filter-*` 的 `textContent` 含计数）、`.otv-project-desc`、`otv-subbar-btn` 结构、`icon-[lucide--*]` 无关但裸 button 结构相关。若重写为 `ig-ui` Button/Tabs + 对齐上游 testid，这些断言需同步更新。remake 与 skills 断言不受影响。 |
| `test/featured-templates.dom.test.tsx` | 分类 tabs（`featured-tab-*`）、模式筛选（`featured-mode-*`）、`.otv-featured-card` 数量=11、11 个 `featured-case-*` id、`featured-empty`、详情弹层打开（`home-poster-*`→`template-detail-dialog`）、prompt tab、`featured-case-*-use` 应用模板（`workspace.dispatch` 的 node.add/edge.connect 数量）、无 cwd 时转 remake、媒体资产导入（`importTemplateMediaAssets` + `data.assetId`） | **基本不受影响**：这些断言锁定的是已对齐的 `.otv-featured-*`/`.otv-tpl-*` 类名与回调行为。若重写 FeaturedTemplateWall 时**改动** `featured-mode-*` 显示条件（对齐上游 `modeCounts>0`）或数据源（静态 cases 不变则 11 张卡不变），仅有少量断言（如空态触发时机）可能受影响。 |
| `test/template-detail-modal.dom.test.tsx` | 原生 `<dialog>`、`.otv-tpl-dialog`、`.otv-tpl-title/desc/pill/metric`、`video.otv-tpl-video`、`.otv-tpl-player-scrubber`、`.otv-tpl-node-card`、`.otv-tpl-tab`/`aria-selected`、`.otv-tpl-beat-card`、`.otv-tpl-prompt-text`、剪贴板 copy/share、`use-preview-template`、related 切换 | **不受影响**：详情弹层已对齐且不在重写范围，类名/行为不会变。 |
| `test/style-contract.test.ts` | ① 必需类名清单（含 `otv-project-card`/`otv-media-stage`/`otv-tpl-dialog`/`otv-ig-hub`/`ig-btn` 等 33 个 + 87 个）；② 所有 CSS 括号平衡；③ **除 `opentv-tokens.css` 外所有 CSS 不得含硬编码色**（`#hex`/`rgba`/`hsla`）；④ 宿主 CSS layer 顺序 | **是约束不是风险**：任何重构新增/改名 CSS 必须①保持这些必需类存在（`.otv-card`/`.otv-project-card`/`.otv-media-stage`/`.otv-tpl-dialog` 等不能删）③不引入硬编码色。若删除 `.my-templates-*` 死代码或 `.otv-asset-name` 等自造类，需确认不在必需清单内（当前清单未列 `.otv-asset-name`/`.my-template*`，可安全删）。 |
| `test/opentv-alignment.test.ts` | **注意**：此文件测的是 **Agent 工具操作**（`project`/`template`/`entity`/`media`/`run` 的 `execute` 后端逻辑），不是三页面 DOM。 | **不受三页面重构影响**（除非同时改工具后端）。用户清单把它列为「三页面对应测试」是误归类，特此纠正。 |

---

## 7. 给 ADR 的结论建议（Assumed，供决策）

1. **重写范围**：项目页 + 资产页两个 `*View.tsx` 及其 CSS（对齐上游 `global.css` + `assets-view.css` 的控件/图标/弹层结构）；模板库页**只微调**（`FeaturedTemplateWall` 的模式筛选显示条件对齐上游，`FeaturedTemplateCard` 已对齐，`TemplateDetailModal`/`template-helpers` 不动）。
2. **统一控件层**：把项目/资产页的裸 `<button>` + `icon-[lucide--*]` 换成 `ig-ui.tsx`/`ig-icons.tsx`（与互动影游一致）；筛选 rail 需决定「补 `Tabs` 到 `ig-ui`」或「保留 `.otv-chip` 但统一为组件」——上游是 `Tabs` pill，建议在 `ig-ui` 补一个最小 `Tabs` 原语对齐。
3. **修复功能性断点**：资产页补 `orig-*`/`remake-*`/`role-*`/readme 过滤、补字幕/category 徽章、聚焦刷新；项目页明确「JSON 导入 vs zip」与「新建表单 vs 快速新建」的取舍。
4. **清理**：删除 `studio-projects.css` 的 `.my-templates-*` 死代码块；弹层统一 `.otv-modal*` 基类（或 `ig-ui` 弹层）。
5. **测试更新**：`studio-pages.dom.test.tsx` 的项目/资产断言按新结构重写；`featured-templates`/`template-detail-modal`/`style-contract`/`opentv-alignment` 保持绿（仅 style-contract 需保证必需类不丢、无硬编码色）。
6. **ADR 编号与索引**：见 §6.1，建议补插件 `docs/adr/README.md` 并修正 0141 的错误 ADR 引用。

---

## 附录：本次调研读取的关键文件

插件侧：
- `src/interactive/InteractiveHubView.tsx`、`src/interactive/ig-ui.tsx`
- `src/studio/StudioProjectsView.tsx`、`studio-projects.css`
- `src/studio/StudioAssetsView.tsx`、`studio-assets.css`
- `src/studio/FeaturedTemplateWall.tsx`、`FeaturedTemplateCard.tsx`、`TemplateDetailModal.tsx`、`template-helpers.ts`、`template-library.css`、`template-detail.css`
- `src/styles/opentv-tokens.css`、`index.css`、`global-base.css`
- `docs/adr/0141-remake-module-rebuild.md`、`docs/content-creator-evolution/14-opentv-node-dock-facts.md`、`README.md`
- `test/studio-pages.dom.test.tsx`、`featured-templates.dom.test.tsx`、`template-detail-modal.dom.test.tsx`、`style-contract.test.ts`、`opentv-alignment.test.ts`

上游侧：
- `web/src/pages/ProjectsPage.tsx`、`AssetsPage.tsx`
- `web/src/components/home/ProjectsView.tsx`、`AssetsView.tsx`、`FeaturedTemplateWall.tsx`、`FeaturedTemplateCard.tsx`、`TemplateDetailModal.tsx`、`templateHelpers.ts`、`assets-view.css`、`template-detail-modal.css`
- `web/src/components/interactive/InteractiveHubView.tsx`
- `web/src/styles/tokens.css`、`global.css`
