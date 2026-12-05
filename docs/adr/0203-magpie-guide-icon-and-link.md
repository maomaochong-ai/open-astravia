# ADR-0203：Magpie 接入说明的图标来自应用图标，指南链接指向插件自己的仓库

## 状态

已接受（决策于 2026-12-05）。其中「插件独立仓库」一步尚未落地，恢复条件见文末。

## 背景

「设置 → 模型配置 → Magpie 一行 → 接入说明」弹出 `MagpieHandoverDialog`：顶部并排两枚图标
（本应用 → Magpie），底部一颗「查看插件说明」。两处都有实际缺陷。

**图标。** `MagpieHandoverDialog.tsx` 取 `./icon.png`，解析到
`apps/desktop/src/renderer/public/icon.png`（39 KB）。那是改版前的标识。应用图标已在 0.6.38 换成
像素风「故障 V」，并归置到 `build/icons/` 三组里，`build/icon.png` 是出厂默认图标。于是一个讲
「本应用如何接入 Magpie」的弹窗，展示的是已经不存在的那个脸。

**指南链接。** 按钮打开 `https://github.com/openastravia/magpie-astravia#readme`，该地址返回 404。
点下去系统浏览器弹「页面不存在」，用户读到的就是「点了报错」。

两处都不是孤立的手误，而是同一类问题：Magpie 插件的名字与位置被当成字符串替换处理，替换完没有
核对目标是否真的存在。

## 决策

### 一、图标：`public/icon.png` 与 `build/icon.png` 内容保持一致

`apps/desktop/build/icon.png` 是打包用的应用图标；`apps/desktop/src/renderer/public/icon.png` 是
渲染层能取到的那一份。两者是同一张图的两处副本，内容必须相同——这次直接把前者覆盖到后者。

不新增文件名、不改引用路径的原因：应用图标只有「当前这一张」，多一个 `astravia-app-icon.png`
就多一处需要跟着改版同步的地方，而它存在的唯一理由是绕过一次内容替换。路径保持 `./icon.png`，
谁改图标就顺手 `cp build/icon.png src/renderer/public/icon.png`。

### 二、指南链接：指向插件自己的仓库，由该仓库单独维护说明

Magpie 对接到本应用的插件不再把文档塞进主仓库，而是**独立建一个插件仓库**单独维护：安装方式、
版本兼容、插件名都在那边，主仓库只负责在弹窗里给出入口。

这样做的理由是插件与宿主各自发布：插件的安装步骤会随 Magpie 的插件页改而改，主仓库的发布说明
不该跟着改；两边节奏绑在一起，最终就会像这次一样，链接指向一个从来没建过的仓库而没人发现。

因此「查看插件说明」这个入口**保留**——它是用户从宿主跳到插件文档的唯一路径，撤掉它只是把
「点了报错」换成「找不到入口」。

### 三、仓库建好之前，入口不启用

独立仓库尚未建立。在它可用之前：

- 弹窗不渲染「查看插件说明」按钮（`MagpieHandoverDialogView` 不接 `onOpenGuide`）；
- `MagpieHandoverDialogModel` 不暴露打开外链的能力，避免将来有人顺手加回一个没有目标的按钮；
- 弹窗正文的三步接入说明保持完整，它本身已经能完成接入：搜索并安装插件 → 在 Agents 页打开 →
  回到模型选择器挑模型；插件名 `magpie-astravia` 可一键复制。

**恢复条件**：插件仓库公开可访问，其 README 覆盖安装与版本要求。届时把链接换成该仓库地址、
在视图里补回按钮即可，不需要再改本 ADR 的其余部分。

## 影响

- `apps/desktop/src/renderer/public/icon.png` 被覆盖为当前应用图标；弹窗引用路径不变。
- `MagpieHandoverDialogView` 少一个 `onOpenGuide` 必填 prop；`useMagpieHandoverDialogModel`
  不再需要 `shell.openExternal`。
- `useMagpieHandoverDialogModel.test.tsx` 改为断言「模型不再暴露打开外链的能力」，防止入口在
  仓库就绪前被加回来。
- 复制插件名保留：它是用户在 Magpie 插件页唯一要输入的东西。
- 应用图标再次改版时，`build/icon.png` 与 `public/icon.png` 要同时替换。这是本决策接受的维护成本，
  也是上面选择「覆盖内容」而非「新增文件」的直接原因。
