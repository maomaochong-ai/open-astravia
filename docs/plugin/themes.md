# 外观：配色主题、背景与装饰件

插件可以随包携带三种外观，用户在 **设置 → 外观** 里挑选，它们与内置选项排在一起，并注明来自哪个插件。需要 Plugin API `^2.20.0`。

| 清单字段 | 内容 | 用户在哪里选 |
| --- | --- | --- |
| [`themes`](#配色主题themes) | 配色主题 | 主题颜色 |
| [`backgrounds`](#背景与纹理backgrounds) | 背景图、平铺纹理 | 新会话页的「纹理」、聊天外观的「背景」 |
| [`ornaments`](#装饰件ornaments) | 趴在新会话页输入框上的静态图 | 新会话页的「装饰件」 |

它们都是数据，不是代码：宿主直接从清单读取，不经过 `activate`，也不需要任何权限。一个插件可以只带外观、不写一行代码，这时省略 `entry` 与 `moduleFederation`；这两个字段要么都写，要么都不写。每个字段最多 64 项，可以任意组合。

完整示例：`packages/plugins/externals/classic-color-themes`，三种都有。

## 配色主题（themes）

一个插件可以带多个主题。

```json
{
  "id": "my-themes",
  "name": "My Themes",
  "version": "0.1.0",
  "pluginApiVersion": "^2.20.0",
  "themes": [
    { "id": "nord", "label": "Nord", "path": "themes/nord.json" },
    { "id": "rose-pine", "label": "%rosePine%", "path": "themes/rose-pine.json" }
  ]
}
```

| 字段 | 说明 |
| --- | --- |
| `id` | 插件内唯一。发布后不要改：用户选中的主题按 `<插件 id>/<主题 id>` 记录，改了就回落默认主题。 |
| `label` | 展示名，可用 `%key%`（见 [i18n](./manifest.md#i18n)）。 |
| `path` | 主题文件，相对插件根目录。`astravia-plugin pack` 会自动带上。 |
| `pairing` | 可选，主题搭配的背景与装饰件，见[主题搭配](#主题搭配pairing)。需要 Plugin API `^2.22.0`。 |

### 主题文件

```json
{
  "light": { "background": "#fdf6e3", "foreground": "#073642", "primary": "#1d6fa5" },
  "dark": { "background": "#002b36", "foreground": "#eee8d5", "primary": "#4aa8e0" }
}
```

`light` 与 `dark` 至少写一个。每一侧只写想改的字段，没写的沿用宿主默认主题，所以以后宿主新增颜色时旧主题照常可用。

| 分组 | 字段 |
| --- | --- |
| 底色与文字 | `background` `foreground` `card` `cardForeground` `popover` `popoverForeground` `panel` `muted` `mutedForeground` |
| 强调与状态 | `primary` `primaryForeground` `secondary` `secondaryForeground` `accent` `accentForeground` `destructive` `destructiveForeground` |
| 边线与输入 | `border` `input` `inputBarBg` `ring` |
| 图表 | `chart1` … `chart5` |
| 形状 | `radius`（`px` 或 `rem`） |
| 阴影 | `shadow2xs` `shadowXs` `shadowSm` `shadow` `shadowMd` `shadowLg` `shadowXl` `shadow2xl` |

`panel` 是活动面板的底色，`inputBarBg` 是输入框的底色。改了 `background` 却漏掉这两个，界面会出现一块没换色的区域。

**颜色只接受十六进制和 `rgb()` / `rgba()`（逗号写法）。** 终端和图表自己解析颜色值，认不出 `oklch()`、`hsl()` 或颜色名。字段名拼错、颜色写法不支持都会直接报错，不会悄悄失效：`astravia-plugin validate`、`astravia-plugin pack` 和安装时都会检查。

### 只有一种明暗的主题

只写 `dark` 的主题在外观里标「仅深色」。用户选中它时宿主切到深色；之后用户切回浅色，看到的是默认浅色，主题选择仍然保留。只写 `light` 时相反。

### 主题搭配（pairing）

用户选中主题时一起换上。需要 Plugin API `^2.22.0`。

```json
{
  "pluginApiVersion": "^2.22.0",
  "themes": [
    {
      "id": "winter",
      "label": "Winter",
      "path": "themes/winter.json",
      "pairing": { "newSession": "snowflakes", "chat": "fjord", "ornament": "pine" }
    }
  ]
}
```

| 字段 | 说明 |
| --- | --- |
| `newSession` | 新会话页的纹理，写本插件 `backgrounds` 里的 `id`，它的 `surfaces` 要包含 `new-session`。 |
| `chat` | 对话页的聊天背景，同上，`surfaces` 要包含 `chat`。 |
| `ornament` | 装饰件，写本插件 `ornaments` 里的 `id`。 |

三项都可省略，但至少写一项；没写的项不受主题影响。只能引用本插件自带的，写错 `id` 时校验、打包和安装都会报错。

- 搭配只在用户换到这款主题时生效一次。之后用户可以单独改任何一项，重新点当前主题不会覆盖。
- 改过之后，主题颜色下方会出现「恢复默认搭配」。
- 用户换到别的主题时，没改过的项回到选这款主题之前的样子，改过的项保持不动。
- 插件更新后才加上或改了 `pairing`，正在使用的外观不会自动变化，用户可以点「恢复默认搭配」换上。

## 背景与纹理（backgrounds）

```json
{
  "backgrounds": [
    {
      "id": "fjord",
      "label": "Fjord",
      "image": { "light": "images/fjord-light.webp", "dark": "images/fjord-dark.webp" },
      "fit": "cover",
      "opacity": 0.55
    },
    {
      "id": "snowflakes",
      "label": "%snowflakes%",
      "image": "images/snowflakes.svg",
      "fit": "tile",
      "tileSize": 160,
      "opacity": 0.28,
      "surfaces": ["new-session"]
    }
  ]
}
```

| 字段 | 说明 |
| --- | --- |
| `id` | 插件内唯一，发布后不要改，理由同主题。 |
| `label` | 展示名，可用 `%key%`。 |
| `image` | 一张图，或 `{ "light", "dark" }` 各一张。要求见[图片](#图片)。 |
| `fit` | `cover`：等比放大铺满整页，居中裁切，适合背景图。`tile`：按原样重复，适合纹理，会像内置纹理那样向页面边缘淡出。 |
| `tileSize` | 每块图案的宽度，8–1024 px，只用于 `tile`。缺省用图片自身尺寸。 |
| `opacity` | 0.05–1，缺省 1。 |
| `surfaces` | 可以用在哪些页面：`new-session`（新会话页）、`chat`（对话页）。缺省两个都行。 |

用户分别为新会话页和对话页选择，选了一处不影响另一处。

**文字直接压在背景上，`opacity` 要调低。** 对话页的消息列下面另有一层底色减弱背景，新会话页没有。照片类背景图从 0.3 试起，纹理从 0.2 试起，并在浅色和深色下各看一遍。

## 装饰件（ornaments）

```json
{
  "ornaments": [{ "id": "pine", "label": "Potted pine", "image": "images/pine.svg", "width": 72, "overlap": 2 }]
}
```

| 字段 | 说明 |
| --- | --- |
| `id` `label` `image` | 同背景。 |
| `width` | 显示宽度，32–240 px，缺省 128。高度按比例，最高 160 px。 |
| `overlap` | 图片底边垂到输入框顶边以下多少，0–48 px，缺省 0（正好站在边上）。 |

装饰件在输入框右上角，不接收点击。窗口太窄时宿主会把它收起来。图片四周不要留透明边距，否则看起来会悬空。

## 图片

- 格式：`.webp`、`.png`、`.jpg`、`.jpeg`、`.svg`。不支持动图。
- 必须是包内相对路径，只能用英文字母、数字和 `. _ - /`。不能引用网络图片。
- SVG 按图片加载，里面的脚本不会运行，也读不到宿主的颜色变量；要跟随明暗就给 `light` 和 `dark` 两张。
- 背景图建议宽 2560 px 以内、压成 WebP。它会一直占着显存。

## 生命周期

- 启用插件后立即出现在列表里，不需要重启。
- 停用或卸载插件时，正在用它的用户回落到默认外观；重新启用后恢复原来的选择，除非期间改选了别的。
- 插件更新后，正在使用的外观随新版本刷新。
- 选中配色主题时，只有主题写了 [`pairing`](#主题搭配pairing) 才会一起换上背景与装饰件；否则三者由用户分别选择。
- 某个主题文件在磁盘上损坏时只跳过这一个，插件的其他能力不受影响。

## 现在不能做什么

- 字体：归用户自己设置。
- 终端的 16 色和代码高亮配色：仍跟随宿主。
- 动图、视频或用代码绘制的背景与装饰件。
- 侧边栏、设置页等其他页面的背景。
- 自定义 CSS、替换欢迎页或输入框等界面组件。

## 兼容旧宿主

Plugin API 低于 2.20.0 的宿主装不上没有 `entry` 的插件。插件市场里以源码目录方式登记的条目，旧版 Astravia 会在刷新目录时逐个校验，遇到没有 `entry` 的插件会让整个市场刷新失败；发布只带外观的插件时，请使用 schema v3 的 `releases`（独立 `.astraviapkg` 制品）。

## 调试

`astravia-plugin dev` 只服务带代码的插件。只带外观的插件用 `astravia-plugin pack` 打包后安装；改动后提升 `version` 再装一次。
