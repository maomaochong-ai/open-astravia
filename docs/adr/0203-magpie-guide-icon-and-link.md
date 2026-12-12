# ADR-0203：Magpie 接入说明的图标来自应用图标，指南链接指向插件自己的仓库

## 状态

已接受（决策于 2026-12-05；2026-12-11 完成「插件独立仓库」与模型接入两步，后者见第五节）。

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

### 一、图标：弹窗直接引用设置页的出厂图标，不再拷副本

`MagpieHandoverDialog` 直接
`import appIconPreview from "@domains/settings/assets/app-icons/default.png"`，也就是设置里「默认」
那张预览图——它本来就是用户认得的出厂图标。弹窗与设置页引用同一个文件，改版只需换一处。

这一节原先记的是「把 `build/icon.png` 覆盖到 `src/renderer/public/icon.png`，路径保持 `./icon.png`」。
那次拷贝只解决了「弹窗显示旧图标」，代价是同一张图多了一份副本，改版后仍会分叉；后续改为直接
引用预览图后，`public/icon.png` 已删除，拷贝步骤一并取消。`build/icon.png` 仍是打包用的那一份。

插件仓库里的 128px 图标取自同一版应用的 `apps/desktop/build/icon.png`（提交
`9c67e2e130c263135058415063c04584f71941fd`），缩放后内联进 `src/astravia-icon.ts`，显示不依赖网络。

### 二、指南链接：指向插件自己的仓库，由该仓库单独维护说明

Magpie 对接到本应用的插件不再把文档塞进主仓库，而是**独立建一个插件仓库**单独维护：安装方式、
版本兼容、插件名都在那边，主仓库只负责在弹窗里给出入口。

这样做的理由是插件与宿主各自发布：插件的安装步骤会随 Magpie 的插件页改而改，主仓库的发布说明
不该跟着改；两边节奏绑在一起，最终就会像这次一样，链接指向一个从来没建过的仓库而没人发现。

因此「查看插件说明」这个入口**保留**——它是用户从宿主跳到插件文档的唯一路径，撤掉它只是把
「点了报错」换成「找不到入口」。

### 三、仓库建好之前，入口不启用（已被下一步取代）

独立仓库尚未建立。在它可用之前：

- 弹窗不渲染「查看插件说明」按钮（`MagpieHandoverDialogView` 不接 `onOpenGuide`）；
- `MagpieHandoverDialogModel` 不暴露打开外链的能力，避免将来有人顺手加回一个没有目标的按钮；
- 弹窗正文的三步接入说明保持完整，它本身已经能完成接入：搜索并安装插件 → 在 Agents 页打开 →
  回到模型选择器挑模型；插件名 `magpie-astravia` 可一键复制。

**恢复条件**：插件仓库公开可访问，其 README 覆盖安装与版本要求。届时把链接换成该仓库地址、
在视图里补回按钮即可，不需要再改本 ADR 的其余部分。

### 四、仓库已建：入口恢复（2026-12-11）

恢复条件已满足，按上一节写好的路径落地：

- 插件仓库：<https://github.com/maomaochong-ai/magpie-astravia>，包名 `magpie-astravia`，
  README 覆盖安装步骤、版本要求（Astravia 0.6.47+）、模型接入与资源分发。
- `MagpieHandoverDialogView` 重新接受 `onOpenGuide`，在「知道了」上方渲染一颗次级按钮；
  `useMagpieHandoverDialogModel` 暴露 `onOpenGuide`，打开
  `https://github.com/maomaochong-ai/magpie-astravia#readme`。
  地址以常量 `MAGPIE_PLUGIN_REPO_URL` 出现，测试断言它确实指向该仓库——这次不靠手写字符串。
- 文案新增 `magpieHandover.guide`（查看插件说明 / View plugin docs）；发布者标签由
  `openastravia` 改为 `maomaochong-ai`，与仓库所有者一致。

**这次为什么不重犯同一个错**：链接不再是「应该存在」的推断，而是先建仓库、推代码、
确认 `git ls-remote` 能取到 `refs/heads/main` 之后才写进界面；同一批改动里把地址固化成常量
并让用例断言它的值。

### 五、Magpie 如何把模型接进来：上游机制与本仓落实

#### 上游（v0.6.27）的做法

上游把「设置页里的 Magpie 开关」改成「Magpie 的 Agents 页开关」，模型清单只有一个事实源：

1. 官方插件描述符 `agent` 不带 `model` 字段。Magpie 据此把 Agents 页那一行渲染成开关，而不是模型列表。
2. 打开开关时 Magpie 调用插件的 `connect({ gateway, models, decisionModels })`，传入本机网关的
   `v1` 地址、Astravia 专属密钥和模型清单；路由组通过 `decisionModels` 的 `group: true` 混入。
3. 插件返回**整条** `providers.magpie`，由 Magpie 按点路径写入 `models.json`，并在写入前保存原值；
   关闭开关时原样还原。整条写而不是逐叶子写，避免关掉后留下一个空 provider。
4. 这条配置带 `source: "magpie"`。宿主据此认定它由 Magpie 管理：只读展示，密钥留在文件里不动——
   Magpie 以「自己写的密钥还在」判断 Astravia 是否仍连接。
5. 字段映射：`efforts` 去掉 `none` / `off` 后成为 `reasoningLevels`；`images` 决定 `input` 是否含
   `image`；`context` / `output` 成为 `contextWindow` / `maxTokens`；价格是「美元 / token」，乘
   `1_000_000` 后写入 `cost`。
6. 宿主监听 `models.json` 的外部改动并热刷新；升级时删掉旧版在设置里启用的 Magpie 条目，提示用户
   到 Magpie 重新接入并重选默认模型。

#### 本仓对应实现

| 环节 | 位置 | 行为 |
| --- | --- | --- |
| 插件身份与开关 | `magpie-astravia/src/index.ts` | `id: "astravia"`、`ua: ["astravia"]`、`dir/config` 指向 `~/.astravia/agent`，无 `model` 键 |
| 写入模型 | `connect()` | 返回 `providers.magpie` 整条，`source: "magpie"`、`api: "openai-completions"`、`headers.User-Agent: "Astravia"` |
| 只读与密钥保留 | `apps/desktop/src/main/models/model-settings-service.ts` | `isManagedByMagpie()` 跳过密钥迁移；渲染层把 key 显示为 `***`，`replaceConfig` 再把明文还原回文件 |
| 热刷新 | `models-config-watcher.ts`、`model-settings-host.ts` | 监听目录而非文件，300ms 防抖，按内容比较变化的 provider |
| 旧配置迁移 | `magpie-legacy-preset.ts`、`magpie-handover.ts` | 删除 `source: "template"` 且 `templateId: "magpie"` 的条目；清掉以 `magpie/` 开头的默认模型；提示只给一次 |
| 设置页展示 | `usePresetProvidersSectionModel.ts`、`presets/catalog.ts` | Magpie 行 `managedBy: "magpie"`，`providers.magpie.source` 决定「已接入 / 未接入」，入口打开接入说明 |
| 运行时加载 | `packages/coding-agent/src/models/configuration/model-config-schema.ts`、`local-model-config.ts` | Schema 接受 `source` / `icon` / `displayName`；按 provider `magpie` 建出模型，`baseUrl`、`apiKey`、思考档位与价格照常生效 |

#### 验证（2026-12-11，Observed）

- 插件仓库 `pnpm test`：2 个文件、8 条用例全过；`pnpm build` 后 `dist/` 无差异。
- 宿主 `bun run test:impact -- <Magpie 相关文件>`：52 个测试文件、332 条用例全过。
- 端到端：把 `connect()` 的真实输出交给宿主 `loadLocalModelConfig`，得到 3 个 provider 为
  `magpie` 的模型（含路由组 `auto/balanced`），`issues` 为空，`baseUrl` 与 `apiKey` 原样保留，
  `efforts: ["none","low","medium","high"]` 落成 `["low","medium","high"]`。

### 六、「发现页搜不到」的原因与两条收录通道

插件发到 npm 之后，Magpie 的插件发现页仍然提示「没有叫 magpie-astravia 的插件」。实测后确认，这不是发布失败，
而是**发现页的数据源不是 npm 搜索**。

Magpie 的「发现」页列的是社区仓库 `magpie-community/plugins` 根目录的 `registry.json`，本地副本落在
`~/.cache/magpie/plugin-market.json`（实测两份都是 165,438 字节）。搜索只在这个清单内过滤。
`~/.cache/magpie/plugin-npm.json` 是另一份**元数据**索引（版本、描述、图标），按包名补齐清单条目，
本身不决定是否展示。

2026-12-12 的实测对照（Observed）：

| 索引 | 条目数 | 是否含 `magpie-astravia` |
| --- | --- | --- |
| `plugin-market.json`（发现页清单） | 199 | 否 |
| `plugin-npm.json`（npm 元数据） | 199 | 是 |
| `plugin-github.json`（GitHub 索引） | 870 | 加 topic 前否 / 加后是 |

两份清单的差集正好是 `magpie-astravia`（npm 有、清单无），另一侧只差一个社区包。这解释了截图里的
「没有叫 magpie-astravia 的插件」：包能被安装，但清单里没有它，搜索就找不到。

因此收录有两条并行的通道：

1. **发现页（推荐，面向普通用户）**：往 `magpie-community/plugins` 的 `registry.json` 追加一条。
   字段固定为 `package / name / icon / providers / community / replaces / kind / summary`，
   `kind` 取 `middleware | hooks | agent | tools | page`，`summary` 必须同时给 `en` 与 `zh`。
   外部仓库的 agent 条目（如 `magpie-plugin-pink`）不带 `community`，照此写。
   条目提交前用上游自己的校验器验证：
   `registryProblems(registry.json)` 返回空数组，且整份文件仍小于 1 MiB。
   已就这一条开了上游 PR：<https://github.com/magpie-community/plugins/pull/2363>。
   合并后仍需上游部署刷新 `usemagpie.ai/api/plugins/market`，客户端才会拿到新清单。
2. **GitHub 搜索（立刻生效）**：Magpie 用 `topic:magpie-plugin archived:false fork:false` 拉 GitHub 索引。
   给仓库加上 `magpie-plugin` topic 后，GitHub 搜索 API 已收录 `maomaochong-ai/magpie-astravia`
   （Observed：同一查询 890 条，命中该仓库）。客户端刷新 `plugin-github.json` 后即可搜到。

### 七、安装与接入的实测路径（CLI 可复现）

`magpie plugin registry` 显示安装源是 `https://registry.npmmirror.com`（来自 `NPM_CONFIG_REGISTRY`），
也就是界面上的「国内镜像」开关；该镜像已能解析 `magpie-astravia`。

```sh
magpie plugin add npm:magpie-astravia    # ✓ added magpie-astravia@latest
magpie astravia provider magpie          # ✓ Astravia provider magpie
```

注意：`magpie plugin on|off` 只切换插件的加载状态，**不会**写 `models.json`；真正触发 `connect()` 的是
Astravia 这个 agent 的 `provider` 字段（`magpie astravia <model>` 在 provider 型 agent 上返回
`provider default (unchanged)`，说明模型由 Astravia 自己选，不在 Magpie 侧设）。

接入后 `~/.astravia/agent/models.json` 的实际结果（Observed）：

- `providers.magpie`：`source: "magpie"`、`api: "openai-completions"`、
  `baseUrl: http://127.0.0.1:3425/v1`、`headers: { "User-Agent": "Astravia" }`、9 个模型，
  含路由组 `group/never-stuck`。
- 宿主 `loadLocalModelConfig` 读到 9 个 `provider: "magpie"` 的模型，`issues` 为空。
- 用写入的 key 直连网关发一次 `chat/completions`：**HTTP 200**，返回 `model: deepseek/deepseek-v4-pro`。

### 八、出厂图标换成砖块 M 后的引用修正（2026-12-12）

第一节引用的 `app-icons/default.png` 是 0.6.38 之前的蓝底眼镜图标；`default` 已从设置页退场，
出厂图标改为 `monogram-m`。同一批里还有四处仍在取已经删除的 `./icon.png`，实际都拿不到图：

| 位置 | 症状 | 现在 |
| --- | --- | --- |
| `MagpieHandoverDialog` | 接入说明顶部是旧品牌图标 | `APP_ICON_DEFAULT_PREVIEW`（`monogram-m`） |
| `UsageTicket` | 用量「制作小票」没有 M 图标 | `APP_ICON_DEFAULT_DATA_URL`（内联 data URL，存成 PNG 后仍在） |
| `chat-html-export` | 导出的 HTML 顶部没有应用图标 | `APP_ICON_DEFAULT_DATA_URL` |
| `useBuiltinMcpSecretsDialogModel` | 内置 MCP 密钥弹窗缺少应用图标 | `APP_ICON_DEFAULT_PREVIEW` |
| `OnboardingApp` 拖拽图标 | 引导窗拖拽块没有应用图标 | `APP_ICON_DEFAULT_PREVIEW` |

两枚常量都放在 `app-icon-previews.ts`，与设置页共用同一张 `monogram-m.png`；
`app-icons/default.png` 已删除，不再有第二份旧品牌图标。

## 影响

- `MagpieHandoverDialog` 引用 `APP_ICON_DEFAULT_PREVIEW`（设置页的 `monogram-m` 预览）；
  不再存在 `public/icon.png`，也没有需要同步的副本。应用图标改版只改设置页这份预览图。
- `MagpieHandoverDialogView` 的 `onOpenGuide` 为可选 prop：不传就不渲染入口，宿主现有调用不变。
- `useMagpieHandoverDialogModel` 暴露 `onOpenGuide`（打开插件仓库）与常量 `MAGPIE_PLUGIN_REPO_URL`。
- `useMagpieHandoverDialogModel.test.tsx` 断言两件事：入口打开的就是插件仓库地址；常量值本身。
- 插件仓库（本地目录 `D:\open-source-projects\magpie-astravia`）已完成改造：包名
  `magpie-vetta` → `magpie-astravia`，agent 身份、UA、资源目录（`~/.astravia/agent`）与模型配置
  路径（`~/.astravia/agent/models.json`）全部改为 Astravia，图标换成 Astravia 出厂应用图标并内联，
  版本门槛标注为 0.6.47+；`assets/README.md` 的图标来源同步指向 `maomaochong-ai/open-astravia`。
- 复制插件名保留：它是用户在 Magpie 插件页唯一要输入的东西。
