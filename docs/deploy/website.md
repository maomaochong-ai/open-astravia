# 官网部署

官网是 Vite 构建的静态站（产物目录 `website/dist`），由 [deploy-website.yml](../../.github/workflows/deploy-website.yml)
一次构建投递到两个目标：

| 目标 | 状态 | 作用 |
| --- | --- | --- |
| Cloudflare Pages `astravia-website` | 始终执行 | 当前对外域名 `www.astravia.dev` / `astravia.dev` |
| Cloudflare R2 桶 | 桶名可解析时执行 | 可挂自定义域名的静态镜像，与 Pages 同一份产物 |

两者的关系是「同一份内容投递两次」，不是主备切换：Pages 负责 SPA 回落，R2 只存文件。
把对外域名指到 R2 之前，必须先补上回落规则（见文末）。

## R2 镜像

R2 镜像是可选步骤，需要把仓库 **Variables** 的 `ASTRAVIA_R2_MIRROR_ENABLED` 设为 `true` 才会执行；
未开启时无论桶名是否配置都会跳过（只部署 Pages，摘要会给出提示）。开启后镜像默认跟着下载桶走，桶名按
`r2_bucket` 输入 → 仓库变量 `ASTRAVIA_WEBSITE_R2_BUCKET` → secret `ASTRAVIA_R2_BUCKET` 依次取值，
三者都空时整体跳过（只会在没配任何 R2 的 fork 里发生）。

凭据优先用官网镜像专用的 `ASTRAVIA_WEBSITE_R2_ACCESS_KEY_ID` / `ASTRAVIA_WEBSITE_R2_SECRET_ACCESS_KEY`，
没配就回落到下载桶那套 `ASTRAVIA_R2_*`（账号 ID 两种情形都复用 `ASTRAVIA_R2_ACCOUNT_ID`）。

这套下载桶令牌是**单桶授权**的：`rclone lsd r2:` 列桶直接返回 403 `AccessDenied`，它能写的只有
签名时选定的那一个桶。所以「回落到下载桶令牌」等价于「镜像写到下载桶」；想把镜像放到独立的桶，
必须三步都做：

1. 在 Cloudflare 控制台建桶。
2. 给这个桶发一套 **Object Read & Write** 令牌，填进 `ASTRAVIA_WEBSITE_R2_ACCESS_KEY_ID` 与
   `ASTRAVIA_WEBSITE_R2_SECRET_ACCESS_KEY`。
3. 在仓库 **Variables** 里加 `ASTRAVIA_WEBSITE_R2_BUCKET`，值填第 1 步的桶名。

每次部署后运行摘要的 `### Website → R2` 会写出桶名、站点对象数与桶内总对象数。临时换桶可以手动
触发工作流并填 `r2_bucket` 输入，它的优先级高于仓库变量。

### 与安装包共用一个桶

下载桶根目录下挂着 `app/`（历史版本安装包）、`client-mobile/`（IPA / APK）、`plugins/`（插件包），
站点住在同一个根目录。当前站点产物不再包含 `app/` 或 `plugins/` 下的页面插图，这些前缀只放安装包
与插件包。所以划分界线在**清理**这一侧：

- 上传不过滤前缀，镜像才能自己渲染完整；当前产物写入的键不会覆盖安装包或插件包。
- 陈旧对象清理只算站点独占的目录：根目录文件、`assets/`、`community/`、`download/`、`fonts/`、
  `icons/`、`images/`、`mascot/`、`scene/`。`app/`、`client-mobile/`、`plugins/` 不进候选，
  因此这些前缀下站点留下的旧图不会被自动清掉，需要手动清理或保留，不影响安装包与插件包。
- 差值里万一命中这三个前缀，工作流中止并打印命中的键，而不是删除。

新增顶层目录时要同步 `MANAGED_RE`，否则该目录下的旧文件会滞留。

### 为什么不把下载桶令牌换成账号级

让现有发布链保持单桶授权，它自己那条路就更不容易被官网镜像的改动影响：换账号级会让一条已经
在跑的发布链多出一份本不需要的写权限。

### 配置没生效时的表现

| 现象 | 含义 |
| --- | --- |
| 步骤显示 `Skip R2 mirror (not configured)`，摘要里有提示 | `ASTRAVIA_R2_MIRROR_ENABLED` 未设为 `true`，或三个桶名来源都空；镜像被跳过，Pages 正常 |
| `::error::缺少 R2 凭据` | 桶名有，但官网专用令牌与下载桶令牌都没配齐 |
| `::error::R2 桶 <name> 不可达` | 桶名写错，或所用令牌没被授权到这个桶（单桶级令牌去写别的桶就是这一条） |
| `::error::待删清单里出现了安装包或插件前缀` | 保护名单被突破，清理已中止，需人工核对后重跑 |

这几行都会让整个作业失败，而这时 Pages 通常已经更新完成——修好配置重跑即可。

## 缓存策略

三趟 `rclone copy` 按文件类型分组，各自只负责给自己那批对象写 `Cache-Control`：

| 对象 | 头 | 理由 |
| --- | --- | --- |
| `assets/**` | `public, max-age=31536000, immutable` | Vite 产物带内容哈希，内容变了文件名就变 |
| `*.html` | `no-cache` | 入口决定加载哪批哈希资源，必须每次回源 |
| 其余（图片、字体、`robots.txt`、`sitemap.xml`） | `public, max-age=3600` | 折中：更新能在一小时内生效 |

用 `copy` 而不是 `sync`，是因为三趟的过滤条件只决定「谁拿到哪个头」，任何一趟都不该删掉另外
两趟刚传的对象。上一版遗留的哈希资源靠清单差集清理：`rclone lsf --recursive --files-only`
与本地 `find | sort` 求差，逐条 `rclone deletefile`；陈旧候选先按站点独占的目录白名单过滤，
安装包与插件前缀不会进入差集。

## 自定义域名与 SPA

R2 桶绑定自定义域名后可以直接访问静态文件，但纯 R2 域名不做两件事：

- **不解析目录索引**。`https://dl.astravia.dev/` 请求的是键为空的对象，实测回 404；`index.html`
  只能写全访问。
- **不做 SPA 回落**。`/download`、`/about` 这些路径在 R2 上并不存在对应对象，
  请求同样 404。

要让 R2 承担对外域名，需要额外加一层 Worker（或等价的重写规则）把 `/` 改写成 `/index.html`、
把未知路径改写成 `index.html`。在补齐之前，R2 只是镜像，对外域名继续由 Cloudflare Pages 提供。
