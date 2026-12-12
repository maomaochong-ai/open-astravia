# ADR-0213：文档预览允许受限的内联 HTML

## 状态

已接受（决策于 2026-12-12）。收紧 [ADR-0131](0131-markdown-rich-content-rendering.md) 中「禁止内联 HTML」的适用范围：聊天与列表正文不变，仅文件预览这一类宿主自己的文档开放受限 HTML。

## 背景

README 一类文档习惯把横幅、标题和徽章包成 HTML：

```html
<p align="center">
  <img src="docs/assets/banner-zh.webp" alt="Astravia 星轨">
</p>
<h1 align="center">Astravia · 星轨</h1>
```

预览链路（`TextPreviewRenderer` → `MarkdownPreview` → `MarkdownPreviewView`）没有启用
`rehype-raw`，这些块既不渲染图片也不居中，而是原样以文本形式留在预览里，看起来像一份坏掉的
文档。ADR-0131 拒绝全局 `rehype-raw` 的理由仍然成立：它会让正文里的任何 HTML / SVG / 脚本
进入宿主 DOM。但那条理由针对的是模型输出与后台编辑内容，不是用户自己磁盘上的 README。

## 决策

1. **按宿主开放，不按全局开放**。`MarkdownPreviewView` 新增 `allowInlineHtml`，默认 `false`；
   只有文件预览（`MarkdownPreview`）显式传 `true`。能力页（`AbilityMarkdownBody`）与聊天正文
   继续走原管线，行为不变。
2. **先解析，再白名单清洗**。开启时 rehype 管线为 `rehype-raw` → `sanitizeInlineHtml` →
   `definition.rehypePlugins`。清洗规则（`theme-ui/src/markdown/raw-html.ts`）：
   - 保留静态表现元素（`p`/`div`/`span`/`h1`–`h6`/`img`/`a`/`b`/`em`/`ul`/`ol`/`table`/
     `details`/`figure` 等）；
   - 带内容删除会执行、嵌入或改写宿主的元素：`script`、`style`、`iframe`、`object`、
     `embed`、`form`、`input`、`link`、`meta`、`svg`、`math`、`video`、`audio` 等；
   - 其余未知容器只丢标签、保留子内容；
   - 属性按标签白名单：`img` 只留 `src`/`alt`/`width`/`height`，`a` 只留 `href`，
     `td`/`th` 留 `colspan`/`rowspan` 等；`class`/`style`/`id`/`on*` 一律丢弃；
   - `align` 转成 `text-center` / `text-right` 布局类，`<center>` 转成带该类的 `div`。
3. **remark 侧不再把普通 HTML 改写成源码块**。`remarkRichMarkup({ inlineHtml: true })` 只在
   完整 HTML 文档与 `<style>` 上保留代码块处理；`div`/`section`/`table` 等交给清洗器，避免
   「明明开了内联 HTML，却显示成代码」。
4. **URL 仍过 `chatUrlTransform`**，`javascript:` 一类 href / src 在渲染前被清空；图片相对路径
   继续由 `MarkdownHost.resolveImage` 按文档目录解析。

## 备选方案

- **全局启用 `rehype-raw`**：ADR-0131 已拒绝，模型输出与插件内容的攻击面不变。否。
- **把 HTML 预转换成 Markdown 文本**（`<p align>` → 居中段落、`<img>` → `![]()`）：只能覆盖
  少数固定形态，遇到 `<b>`、`<details>`、多属性 img 就退回原文，且与渲染器两套事实源。否。
- **引入 `rehype-sanitize` + 默认 GitHub schema**：语义接近，但默认 schema 允许 `class` 与部分
  `id`，与「不把样式通道交给文档」相冲；自建白名单更小也更好测。否。
- **连完整 HTML 文档也在预览里就地渲染**：那需要 iframe 沙箱与脚本策略，超出本次范围，仍是代码块。否。

## 后果

- 文件预览能正常显示 README 的居中横幅、标题、徽章与 `<details>` 折叠块；聊天与能力页不受影响。
- 预览接受的 HTML 是白名单子集：内联样式、脚本、表单、嵌入页与 SVG 依然不渲染（SVG 走原有
  的图片模式预览，完整 HTML 文档仍以源码展示）。
- 新增依赖 `rehype-raw@^7`（`packages/theme-ui`）。

## 验证

- `theme-ui/src/activity/MarkdownPreviewView.test.tsx`：默认不渲染内联 HTML；开启后居中 `img`
  与 `h1` 正常出现且 `src` 保留相对路径；`script`/`style`/`onerror`/`class`/`style` 属性被清除；
  未知容器被解包。
- `apps/desktop` 文件预览与 Markdown 富内容测试（`TextPreviewRenderer`、`MarkdownRichContent`、
  `MarkdownExtensions`）全绿，聊天管线未变。
- 未运行 `verify:ui:*`（未获实机验证授权）。

## 补充决策（2026-12-12）：文档预览的图片按文字栏宽排版

HTML 能渲染之后暴露出第二个问题：图片仍按自身原始尺寸居中，一份宽屏文档的截图会在左右各留
一大块空白，与文字列宽对不齐。根因不在 HTML，而在共享的 `MarkdownImage`：它只有一种形态——
`inline-flex` + `max-h-96`，为聊天消息设计（一张长截图不该独占整条消息）。

- `MarkdownImage` 新增 `layout: "inline" | "document"`，默认 `inline`（聊天行为不变）。
- `document` 去掉 384px 高度上限，改为 `w-full h-auto`：图片按文字栏宽渲染，不再留左右空隙。
- 只含图片（含“链接包图片”）的段落标上 `data-md-media-row` 并变成一行 flex：同一段里的两张
  截图各占一半宽度，徽章行仍然居中。
- 图片加载后按 `naturalWidth` 与其所在行宽比较：≥ `max(320px, 行宽 × 0.45)` 视为插图并铺满
  所在列，否则保持原始尺寸——shield 徽章、图标不会被拉伸成巨块。
- 徽章行不接图片级操作与链接修饰：图片自己是链接内容的那个 `<a>`（/`<button>`）不再前置
  网站图标、不再带链接下划线，“放大 / 复制 / 另存为”只在插图（命中上面那条比例）上出现。
  否则一个徽章会变成“图标 + 图片 + 按钮行”三行，整行错位。
- 操作控件按图型决定，不看链接：只看是否插图。README 的徽章行常混着 `<a><img></a>` 与裸
  `<img>`，若“是否链接内”参与决定控件，裸徽章会多出一条按钮行并被抬高一截，与旁边的徽章
  错开。行内只含徽章的段落现在每个图都是同一个盒子。
- 竖图（高度 ÷ 宽度 > 1.15）不铺满栏宽：改为 `w-auto max-h-[70vh] max-w-full`，手机长截图
  不再被拉到几屏高，也不用为了看全图而滚很久。窄徽章与窄图跟它同一规则链：优先保证能一眼
  看完。
- `MarkdownPreviewView` 新增 `imageLayout`，桌面文件预览传 `document`；聊天与能力页继续用
  `inline`。

新增用例：聊天图片仍带 `max-h-96`、文档图片是 `w-full` 且落在媒体行里、同一段两张图各分一半、
徽章不拉伸；同时锁定徽章行只占一行：链接徽章无前置图标、无操作控件、`items-center` 对齐，
裸徽章与链接徽章盒完全一致（无 `flex-[1_1_0]`、无 `my-3`），而插图仍保留操作控件；竖图拿到
`max-h-[70vh]` 且不占半栏。

