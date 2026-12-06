# 官网部署

官网是 Vite 构建的静态站（产物目录 `website/dist`），由 [deploy-website.yml](../../.github/workflows/deploy-website.yml)
一次构建投递到两个目标：

| 目标 | 状态 | 作用 |
| --- | --- | --- |
| Cloudflare Pages `astravia-website` | 始终执行 | 当前对外域名 `www.astravia.dev` / `astravia.dev` |
| Cloudflare R2 桶 | 配好才执行 | 可挂自定义域名的静态镜像，与 Pages 同一份产物 |

两者的关系是「同一份内容投递两次」，不是主备切换：Pages 负责 SPA 回落，R2 只存文件。
把对外域名指到 R2 之前，必须先补上回落规则（见文末）。

## 启用 R2 镜像

R2 这一步默认跳过，因为桶和凭据都属于一次性配置，缺一个就会让每次部署变红。四步：

1. 在 Cloudflare 控制台建桶，名字随意（推荐 `astravia-website`）。
2. 给这个桶单独签发一套 R2 API 令牌，权限选 **Object Read & Write**，范围限定到该桶。
3. 把令牌写进仓库 secrets：
   - `ASTRAVIA_WEBSITE_R2_ACCESS_KEY_ID`
   - `ASTRAVIA_WEBSITE_R2_SECRET_ACCESS_KEY`

   账号 ID 复用已有的 `ASTRAVIA_R2_ACCOUNT_ID`，不需要新值。
4. 在仓库 **Variables** 里加 `ASTRAVIA_WEBSITE_R2_BUCKET`，值填第 1 步的桶名。

下一次部署就会带上镜像，运行摘要里会写出桶名和对象数。临时换桶可以手动触发工作流并填
`r2_bucket` 输入，它的优先级高于仓库变量。

### 为什么不复用下载桶的凭据

桌面产物用的 `ASTRAVIA_R2_*` 令牌通常只授权到单个桶：它既能 `copyto` 进自己的桶，又会在列出
或创建别的桶时返回 `AccessDenied`（R2 不区分「不存在」和「无权」，两种都是 403）。想复用就得
换成账号级令牌，等于顺手给一条已经在跑的发布链扩权。官网镜像因此用独立密钥，互不影响。

### 配置没生效时的表现

| 现象 | 含义 |
| --- | --- |
| 步骤显示 `Skip R2 mirror (not configured)`，运行摘要里有提示 | `ASTRAVIA_WEBSITE_R2_BUCKET` 没设，镜像被跳过，Pages 正常 |
| `::error::缺少 ASTRAVIA_R2_ACCOUNT_ID / ASTRAVIA_WEBSITE_R2_*` | 变量设了但密钥没填 |
| `::error::R2 桶 <name> 不可达` | 桶名写错、桶不在该账号下，或令牌没有授权到这个桶 |

最后两种会让整个作业失败，而这时 Pages 通常已经更新完成——修好配置重跑即可。

## 缓存策略

三趟 `rclone copy` 按文件类型分组，各自只负责给自己那批对象写 `Cache-Control`：

| 对象 | 头 | 理由 |
| --- | --- | --- |
| `assets/**` | `public, max-age=31536000, immutable` | Vite 产物带内容哈希，内容变了文件名就变 |
| `*.html` | `no-cache` | 入口决定加载哪批哈希资源，必须每次回源 |
| 其余（图片、字体、`robots.txt`、`sitemap.xml`） | `public, max-age=3600` | 折中：更新能在一小时内生效 |

用 `copy` 而不是 `sync`，是因为三趟的过滤条件只决定「谁拿到哪个头」，任何一趟都不该删掉另外
两趟刚传的对象。上一版遗留的哈希资源靠清单差集清理：`rclone lsf --recursive` 与本地
`find | sort` 求差，逐条 `rclone deletefile`。

## 自定义域名与 SPA

R2 桶绑定自定义域名后可以直接访问静态文件，但**纯 R2 域名不做 SPA 回落**：`/features`、
`/download`、`/about` 这些路径在 R2 上并不存在对应对象，请求会 404。要让 R2 承担对外域名，
需要额外加一层 Worker（或等价的重写规则）把未知路径改写成 `index.html`。在补齐之前，R2 只是
镜像，对外域名继续由 Cloudflare Pages 提供。
