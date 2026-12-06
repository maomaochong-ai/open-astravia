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

R2 这一步默认跳过：变量 `ASTRAVIA_WEBSITE_R2_BUCKET` 为空就整体跳过，不拿猜出来的桶名去撞
`AccessDenied` 把每次部署都弄红。启用分两步：

1. 在 Cloudflare 控制台建一个**专用**桶，名字随意（推荐 `astravia-website`）。
2. 在仓库 **Variables** 里加 `ASTRAVIA_WEBSITE_R2_BUCKET`，值填第 1 步的桶名。

凭据是可选配置：不填就回落到下载桶那套 `ASTRAVIA_R2_ACCESS_KEY_ID` /
`ASTRAVIA_R2_SECRET_ACCESS_KEY`（账号 ID 两种情形都复用 `ASTRAVIA_R2_ACCOUNT_ID`）。回落只需
一条前提——那套令牌能写目标桶。R2 令牌分两种授权范围：账号级（能写任何桶）和单桶级
（只能写签名时选的那个桶）。单桶级令牌会在可达性检查上报 `AccessDenied`（R2 不区分「桶不存在」
与「无权」，两种都是 403），这时才需要给目标桶单独发一套 **Object Read & Write** 令牌并填进：

- `ASTRAVIA_WEBSITE_R2_ACCESS_KEY_ID`
- `ASTRAVIA_WEBSITE_R2_SECRET_ACCESS_KEY`

下一次部署就会带上镜像，运行摘要里会写出桶名和对象数。临时换桶可以手动触发工作流并填
`r2_bucket` 输入，它的优先级高于仓库变量。

**不能指向安装包桶的根目录。** 陈旧对象清理按整桶差集删除（远端有、本次产物里没有的都删），
站点写进安装包桶根目录会把 `app/` 与 `client-mobile/` 下的安装包一并删掉。这两个桶名相同时
工作流会直接拒绝并报错：要给站点换个专用桶。

### 为什么不把下载桶令牌换成账号级

让现有发布链保持单桶授权，它自己那条路就更不容易被官网镜像的改动影响：换账号级会让一条已经
在跑的发布链多出一份本不需要的写权限。真正需要账号级时，回落到共用令牌也能跑，但权限边界随之
变大，这个取舍写在仓库变量里而不是写在代码里。

### 配置没生效时的表现

| 现象 | 含义 |
| --- | --- |
| 步骤显示 `Skip R2 mirror (not configured)`，运行摘要里有提示 | `ASTRAVIA_WEBSITE_R2_BUCKET` 没设，镜像被跳过，Pages 正常 |
| `::error::缺少 R2 凭据` | 变量设了，但官网专用令牌与下载桶令牌都没配齐 |
| `::error::R2 桶 <name> 不可达` | 桶名写错、桶不在该账号下，或令牌没有授权到这个桶（单桶级令牌回落到别桶时就是这一条） |
| `::error::目标桶 <name> 同时存放安装包` | 桶名填成了下载桶；站点不能写进安装包桶根目录，换专用桶 |

最后两行会让整个作业失败，而这时 Pages 通常已经更新完成——修好配置重跑即可。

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
