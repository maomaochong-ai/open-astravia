# 星轨 Astravia 官网

官网源码。产品与下载信息以仓库根 [README.zh-CN.md](../README.zh-CN.md) 为准。

## 技术栈

- **Vite 7 + React 19 + TypeScript**：三个页面是组件，不是三份 HTML
- 客户端路由（History API）：一个 `index.html` 渲染 `/`、`/download`、`/about`
- 全局样式、CSS 变量与主题令牌在 `src/style.css`；首页每个区块自带样式，放在 `src/pages/home/*.css`；没有 CSS 框架
- 构建产物输出到 `website/dist`（仓库根 `.gitignore` 已忽略 `dist/`，不入库）

## 路由

| 路径 | 页面 | 内容 |
| --- | --- | --- |
| `/` | `pages/home.tsx`（编排）+ `pages/home/*` | 封面（真实应用窗口 + 宠物图 + 广告位）、性能、其余能力、贡献者、社区、收尾（含首页专用页脚） |
| `/download` | `pages/download.tsx` | 参考下载页并复用宿主主题：设备检测主按钮、其他版本、TestFlight 手机端、系统要求、模型准备、安装提示与更新说明；补齐平台与手机端图标（不使用服务商图标） |
| `/about` | `pages/about.tsx` | 「大家好，我叫毛毛虫」开场 + 四个编号长文段（含行内引语）+ 千人千个 Agent + 收尾 CTA |
| 文档 | 外链 | `https://docs.astravia.dev` |

路由表、标题与描述集中在 `src/app/router.ts`；新增页面要同时登记 `ROUTES`（运行时校验）与
`vite.config.ts` 的 `ROUTES`（开发与预览服务器回落）。

## 常用命令

```bash
bun install        # 安装依赖
bun run dev        # 本地开发（http://localhost:5173）
bun run build      # 生产构建 → dist/
bun run preview    # 本地预览构建产物（http://localhost:4173）
bun run typecheck  # tsc --noEmit
bun run test       # 组件渲染契约 + 资源守卫
```

## 目录结构

```text
website/
├── index.html          # 唯一入口：主题预设 + <div id="root">
├── vite.config.ts      # React 插件、单入口构建、无扩展名路由回落
├── public/             # 原样复制的静态资源（场景图、宠物/角色图、图标与发布插图、下载页配图、字体、社群二维码）
├── src/
│   ├── main.tsx        # 挂载 + 按路由选页面
│   ├── app/
│   │   ├── router.ts   # 路由表、标题描述、navigate、useRoutePath
│   │   ├── theme.ts    # 深浅主题（localStorage + 系统偏好）
│   │   ├── lang.ts     # 站点语言（localStorage + <html data-lang>）
│   │   ├── i18n.ts     # useTr / translate，英文词典在 i18n/en.ts
│   │   ├── auto-rotate.ts # 自动轮播与「减少动态效果」钩子
│   │   ├── ui.tsx      # Link / ExternalLink / 图标集 / 滚动显现
│   │   ├── layout.tsx  # 页头（胶囊导航）；非首页挂全局页脚（链接 + 社群二维码）
│   │   └── fx/         # PixelSnow 等装饰效果
│   ├── pages/
│   │   ├── home.tsx    # 首页编排：只负责按顺序渲染 home/ 下的区块
│   │   ├── home/       # 首页区块，每个区块自带 .css 与文案
│   │   │   ├── Cover.tsx      # 首屏封面：#top / data-section="cover"，应用窗口 + 宠物 + 广告位
│   │   │   ├── host/          # 封面应用窗口复用的宿主通用组件（WindowFrame / Sidebar / ChatThread / TaskPanel）
│   │   │   ├── Performance.tsx # 性能 #performance
│   │   │   ├── Features.tsx   # 其余能力 #features（参考目标站文字墙）
│   │   │   ├── Social.tsx     # 贡献者 / 社区 / 收尾（含首页专用页脚）
│   │   │   └── TestFlightCta.tsx # 首屏、下载页与收尾共用的 TestFlight 入口
│   │   ├── download.tsx / download.css / about.tsx
│   ├── lib/            # 下载平台解析、TestFlight 常量（纯函数/常量，便于单测）
│   └── style.css       # 设计令牌、基础排版与全局/其他页面样式（各首页区块样式在 home/*.css）
└── test/               # 渲染契约、交互、路由、i18n、资源与样式守卫
```

新增页面：在 `pages/` 加组件 → 在 `router.ts` 的 `ROUTES` / `ROUTE_META` 登记 → 在 `main.tsx` 加分支 →
在 `vite.config.ts` 的 `ROUTES` 同步。

## 设计参考

- 视觉语言：深色优先（`#0a0a0a` 底 + 近白正文），冷色半透明描边，卡片圆角 10–18px，四周一圈极淡环境光
- 字阶：H1 52px / H2 36px / 小标题 14px，字重 600，行高 1.12；正文 16px / 28px；大标题下半段用渐变淡出（`background-clip: text`），避免整块死白压住版面
- 字体：与参考站一致，标题使用 Funnel Display Variable（300–800），正文使用 Geist Variable（100–900），代码使用系统等宽栈；两套字体随包提供
- 动效克制：滚动显现 14px 位移；分段切换只做极短淡入；`prefers-reduced-motion` 下全部关闭
- 主题切换不做颜色过渡（半透明表面逐层插值会闪白）
- **主题是站点级 store**：`app/theme.ts` 用 `useSyncExternalStore`，所有 `useTheme()` 共享同一份状态；切主题会同步 `data-theme`、`<meta name=theme-color>`、localStorage 与依赖主题的图片（封面雪景、收尾场景、页脚社群海报）。新增主题相关图片时不要再各自 `useState`
窗口上沿积雪直接使用参考站的 `scene/window-snow.webp`（桌面整条雪檐）/ `scene/window-snow-mobile.webp`（移动端）与 `scene/window-snow-front.webp`（前景雪堆），宠物使用 `mascot/maomao-winter.webp`
- 首页每个区块有自己的样式文件（`pages/home/*.css`），只共享 `style.css` 的令牌、基础排版与 `.scene__snow` 等全局基础样式

## 内容维护

- **文案**：页面 JSX 通过 `useTr()` 读取中文 key，英文词典在 `src/app/i18n/en.ts`；首页按区块拆成 `home-*.ts` 后在 `en.ts` 里展开合并。只写零散数据常量而不进 JSX 时，也请放到对应区块文件顶部（如 `pages/home/Swarm.tsx` 的 `STEPS`），不要散落
- **i18n 守卫**：`test/i18n.test.ts` 扫描 `src/pages/home/**` 里的中文字面量，新增文案必须同步补英文译文
- **TestFlight**：公开邀请链接在 `src/lib/testflight.ts` 的 `TESTFLIGHT_URL`；当前已配置公开邀请链接，首屏、手机端与收尾统一显示可点击外链，置为 `null` 时回落「即将开放」的禁用态
- **角色素材**：`public/mascot/` 保留 `maomao-winter.webp`（首屏封面宠物）与 `laptop / headphones / tea / dumbbell / sleep` 五张拟人化角色（收尾底部拼贴）；旧 `hero.webp`、`icon.webp` 已删除。新增或删除图片必须同步更新引用，`test/no-zombie-assets.test.ts` 会拦住没人用的图
- **分段切换**：页面内用 `useState` 或 `useAutoRotate` 控制，只切内容不换路由；新增分段要同时更新可访问属性（`role="tab"` / `aria-selected`）
- **品牌叙事（重要）**：官网**不得出现**任何竞品名称或「基于某产品改造」「源于 / 复用某产品」等表述。星轨定位为独立自研产品。这条由 `test/site-sections.test.ts` 的品牌口径用例守着
- **品牌图标**：直接复用宿主桌面端的 M 字母像素 monogram（`apps/desktop/build/icons/classic/monogram-m-round.png`），复制为 `public/logo-m.png`，并由它生成 `favicon.png` / `favicon-32.png` / `apple-touch-icon.png`；导航、页脚、首页应用窗口头像与聊天头像都用同一套 M 标志
- **首页专用页脚**：首页不挂全局 `SiteFooter`，由 `pages/home/Social.tsx` 的 `HomeClosing` 自带 `hfooter`（导航、Apache-2.0 与「一切跑在你自己的机器上。」）；其余页面继续共用 `app/layout.tsx` 的 SiteFooter（含社群二维码）
- **升级版本号**（发版后）：由 `desktop-release` 自动跑 `scripts/release/bump-website-version.mjs`，改齐 4 个文件
  （`src/pages/download.tsx` 的 `DOWNLOAD_VERSION` 与产物链接、`package.json` 的 `version`、
  `test/download-target.test.ts` 的 `VERSION`）。只有手工补发时才需要自己跑（`--check` 可校对）
- **下载链接**：指向 GitHub Release 资产 `https://github.com/maomaochong-ai/open-astravia/releases/download/v<版本>/<产物名>`，
  必须在 Release 发布完成后再改版本号，否则链接 404（下载入口不再依赖 R2 订阅）。
  顺序见 [docs/release/desktop-release-runbook.md](../docs/release/desktop-release-runbook.md) 的「顺序不能换」

## 部署

静态产物目录为 `website/dist`，但**需要托管方把未知路径回落到 `index.html`**（SPA 必须）。
自动化在 [.github/workflows/deploy-website.yml](../.github/workflows/deploy-website.yml)，一次构建投递到两个目标；
启用 R2 镜像的四步清单、缓存档位与排错表在 [docs/deploy/website.md](../docs/deploy/website.md)：

- **Cloudflare Pages**（当前对外域名）：构建命令 `cd website && bun install --frozen-lockfile && bun run build`，输出目录 `website/dist`；
  在 Pages 里配置 `/*  /index.html  200` 的重写规则，或直接在 `dist` 里放 `_redirects`（当前构建脚本尚未生成）。
- **R2 镜像**（桶名默认为下载桶）：把构建产物 `rclone copy` 到桶根目录。桶名按 `r2_bucket` 输入 →
  仓库变量 `ASTRAVIA_WEBSITE_R2_BUCKET` → secret `ASTRAVIA_R2_BUCKET` 依次取值，都没有时这一步整体跳过。
  `assets/**` 缓存一年且不可变，`*.html` 不缓存，其余资源一小时；上一版遗留的哈希资源按清单差集删除。
  凭据优先用官网镜像专用的 `ASTRAVIA_WEBSITE_R2_ACCESS_KEY_ID` / `ASTRAVIA_WEBSITE_R2_SECRET_ACCESS_KEY`；
  没配时回落到下载桶的 `ASTRAVIA_R2_*`（账号 ID 复用 `ASTRAVIA_R2_ACCOUNT_ID`）。本仓库拿到的这套令牌是
  **单桶授权**的（`rclone lsd r2:` 会 403），所以回落到它时只能写它自己那个桶——想把镜像放到别的桶，
  必须给那个桶单独发一套令牌并填上 `ASTRAVIA_WEBSITE_R2_*`。
  下载桶根目录同时存着安装包与插件，所以清理只在站点独占的目录（根目录文件、`assets/`、`community/`、
  `download/`、`fonts/`、`icons/`、`images/`、`mascot/`、`scene/`）里算差集，`app/`、`client-mobile/`、
  `plugins/` 永不进候选；差集里万一流进这三个前缀会直接中止。站点资源（含 `icons/`、`images/` 下的
  图标与发布插图）都在上述独占命名空间内，上传时仍不过滤前缀，保证镜像可以独立渲染；`public/` 已不再
  包含 `plugins/` 或 `app/` 目录。
  桶没绑自定义域名就访问不到；纯 R2 自定义域名既不解析目录索引（`/` 回 404），也不做 SPA 回落，
  所以它是镜像而不是对外域名。

## 质量

- `bun run test`：组件渲染后的结构契约、首页交互、路由表、下载链接一致性、i18n、资源与类名守卫
- `bun run typecheck`：本地类型检查
- 仓库根 `bun run check`
