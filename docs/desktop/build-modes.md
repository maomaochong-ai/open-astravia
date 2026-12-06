# 构建模式与环境变量

*[English](./build-modes.en.md)*

Astravia Desktop 有两种发行形态，由构建期开关 `ASTRAVIA_CLOUD_ENABLED` 决定。开发启动时未配置仍按 serv-less 运行；**正式打包必须显式选择 `true` 或 `false`**，前置检查不会再猜测版本类型。

| | **开源版（serv-less）** | **商业版（Astravia Serv）** |
| --- | --- | --- |
| 开关 | `ASTRAVIA_CLOUD_ENABLED=false` | `ASTRAVIA_CLOUD_ENABLED=true` |
| 账号登录 / OAuth | ❌ 代码不进产物 | ✅ |
| Astravia Go 模型渠道 | ❌ | ✅ |
| 订阅 / 积分 / 配额 | ❌ | ✅ |
| 能力广场来源 | GitHub 多源（环境配置或用户添加） | 云市场（Astravia Serv）；可选 GitHub 多源 |
| 远程模型目录下发 | ❌ | ✅ |
| 内置技能 | 不含 `requiresCloud` 标记的 | 全部 |

**两种模式共有**：本地会话、编码 Agent、插件系统、主题、自带 API Key 的模型、IM 旁路、知识库。

云市场与 GitHub 来源相互独立：`ASTRAVIA_CLOUD_ENABLED` 只控制云服务，不启停 GitHub 来源。
商业版默认不包含 GitHub 仓库。两种版本均只在显式配置 `ASTRAVIA_OPEN_MARKETPLACE_REPOSITORY` 时注册内置来源；
未设置、空串或纯空白表示不注册，代码不兜底到官方地址。开源发行版若需默认官方源，也通过环境变量配置。
用户可在「能力 → 市场来源」管理多个 GitHub 仓库，分别启停、自动更新或手动刷新；单源失败不阻断其他来源。
同名能力保留来源身份，实际安装冲突仍需显式处理，不会静默覆盖。

`ASTRAVIA_OPEN_MARKETPLACE_REPOSITORY` 用于声明发行版的内置默认仓库；日常添加来源使用界面，无须重新构建。
移除环境配置不会删除已经保存的来源，也不会卸载能力；已有来源可在界面停用。
默认省略 `ASTRAVIA_OPEN_MARKETPLACE_ARCHIVE_URL`，让它从仓库与分支推导。
修改环境文件后须重启开发进程（仅刷新页面无效）；之后仓库内容更新只需点击刷新。
GitHub 提交不会自动发布到 Astravia Serv 市场。来源与升级语义见 [GitHub 能力市场](../open-marketplace.md)。

> `ASTRAVIA_CLOUD_ENABLED` 是**构建期**开关，经常量折叠写死进产物：开源版里 cloud 模块连同它的 chunk 都不会被打包。**发包之后无法由运行环境重新开启**，切换必须重新构建。

---

## 开源版构建

Windows、macOS、Linux 使用同一个入口；脚本按当前宿主选择平台，关闭 cloud，并通过 `https://dl.astravia.dev/app` 的更新清单更新（安装包和 `latest*.yml` 都在同一个 R2 目录下，客户端不访问 GitHub）。GitHub 能力来源仅取环境配置，不由脚本自动补充。

```bash
cd apps/desktop
bun run dist:opensource
```

需要只生成解压目录用于验证时：

```bash
bun run dist:opensource -- --target dir
```

fork 可在 `apps/desktop/.env.opensource` 覆盖更新源和 Marketplace 坐标；版本类型（`ASTRAVIA_BUILD_ENV`）不能覆盖：

```bash
# 默认把构建产物指向 R2 的公开更新源；换成自己的静态托管或 CDN 根路径即可
ASTRAVIA_UPDATE_URL=https://updates.example.com/app
ASTRAVIA_OPEN_MARKETPLACE_REPOSITORY=your-org/your-marketplace
```

要是把安装包发到自己的 GitHub Release，把 provider 换成 `github` 并给出仓库坐标（这种方式没有稳定的渠道清单目录，所以必须显式覆盖，不会自动继承官方开源版的 R2 更新源）：

```bash
ASTRAVIA_UPDATE_PROVIDER=github
ASTRAVIA_UPDATE_GITHUB_OWNER=your-org
ASTRAVIA_UPDATE_GITHUB_REPO=your-fork
```

开源版**不接受** `ASTRAVIA_SERVER_URL` / `ASTRAVIA_SITE_URL`——登录、官方市场与远程模型目录都不在产物里，它们没有实际消费方。

## 商业版构建

需要一个可用的 Astravia 服务端：

```bash
# apps/desktop/.env.production（本地文件，不提交）
ASTRAVIA_CLOUD_ENABLED=true
ASTRAVIA_SERVER_URL=https://api.example.com/api/v1
ASTRAVIA_SITE_URL=https://www.example.com
```

然后在 `apps/desktop` 执行 `bun run dist:desktop`（或对应的 `dist:win` / `dist:mac` / `dist:linux`）。商业版默认使用 `generic` provider 和官方 stable 更新源；自有部署应显式覆盖 `ASTRAVIA_UPDATE_URL`。

Linux 可以用 `bun run package:linux` 一次生成 AppImage、DEB 和 RPM，也可以用 `package:linux:appimage`、`package:linux:deb`、`package:linux:rpm` 或 `package:linux:tar.gz` 只生成一种格式；相同命令追加 `:test` 即读取测试构建环境。

Windows 可以用 `bun run package:win` 一次生成 Inno、MSI 和 ZIP，也可以用 `package:win:inno`、`package:win:msi`、`package:win:zip` 或 `package:win:portable` 只生成一种格式；这些命令同样提供 `:test` 变体。自动更新清单只引用 Inno，MSI/ZIP 作为额外下载格式发布。

`ASTRAVIA_SERVER_URL` 在商业版下是必填的，生产构建还要求 HTTPS。缺失或非法配置会在清理旧产物、下载依赖和编译之前一次性报出。

`ASTRAVIA_SITE_URL` 可省略，会从 `ASTRAVIA_SERVER_URL` 推导：去掉 `api.` 前缀、端口 `8080` 换 `3000`。

---

## 环境变量文件

`.env.*` 一律不纳入版本控制。`apps/desktop/.env.example` 是变量索引，复制成 `.env.development` 后按需修改。

打包时用 `ASTRAVIA_BUILD_ENV=<mode>` 指定加载哪个 `.env.<mode>`：

```bash
ASTRAVIA_BUILD_ENV=production bun run pack     # 读 .env.production
bun run pack:test                           # 等价于 ASTRAVIA_BUILD_ENV=test
```

优先级：**命令行内联 > 进程环境变量 > `.env.<mode>` > `.env` > 代码默认值**。

### 参考：典型的 `.env.production`

本团队官方发版用的配置，供参考——你的生产端点、更新源、租户大概率不同：

```bash
ASTRAVIA_CLOUD_ENABLED=true
ASTRAVIA_SERVER_URL=https://api.astravia.dev/api/v1
ASTRAVIA_SITE_URL=https://www.astravia.dev
ASTRAVIA_UPDATE_PROVIDER=generic
ASTRAVIA_UPDATE_URL=https://releases.astravia.dev/desktop/stable
ASTRAVIA_R2_BUCKET=astravia-releases
ASTRAVIA_R2_PREFIX=desktop/stable
ASTRAVIA_TENANT=common
ASTRAVIA_SPEECH_INPUT_ENABLED=false
```

### 参考：典型的 `.env.test`

```bash
ASTRAVIA_CLOUD_ENABLED=true
ASTRAVIA_SERVER_URL=http://127.0.0.1:8080/api/v1
# 未配置 provider 时默认使用 stable 更新源；测试专用地址可显式覆盖 ASTRAVIA_UPDATE_URL。
ASTRAVIA_UPDATE_PROVIDER=generic
ASTRAVIA_UPDATE_URL=https://releases.astravia.dev/desktop/test
```

---

## 变量参考

### 模式与服务地址

| 变量 | 说明 |
| --- | --- |
| `ASTRAVIA_CLOUD_ENABLED` | `false` 产出开源版，`true` 产出商业版；正式打包必须显式填写 |
| `ASTRAVIA_SERVER_URL` | 服务端 API 端点。商业版必填，开源版禁止设置 |
| `ASTRAVIA_SITE_URL` | 站点地址，用于 OAuth 登录跳转。缺省从 `ASTRAVIA_SERVER_URL` 推导 |
| `ASTRAVIA_OPEN_MARKETPLACE_REPOSITORY` | 两种版本均生效的可选内置 GitHub 源；留空不注册，没有仓库地址默认值 |
| `ASTRAVIA_OPEN_MARKETPLACE_REF` | 分支或标签，缺省 `main` |
| `ASTRAVIA_OPEN_MARKETPLACE_ARCHIVE_URL` | 直接指定归档地址，省略时由仓库与 REF 推导 |

### 构建期裁剪

| 变量 | 说明 |
| --- | --- |
| `ASTRAVIA_SPEECH_INPUT_ENABLED` | `false` 时不打包语音模型、Sherpa 原生运行时与语音入口。缺省开启；只在 `win32-x64`、`darwin-arm64`、`darwin-x64` 目标上生效，见 [ADR-0070](../adr/0070-windows-local-streaming-speech-input.md) |
| `ASTRAVIA_TENANT` | 系统插件租户，决定打包哪些 preset 插件。取值见 `packages/plugins/tenants.json` |
| `ASTRAVIA_BUILD_ENV` | 指定加载哪个 `.env.<mode>` |

### 开发期开关

| 变量 | 说明 |
| --- | --- |
| `ASTRAVIA_SHOW_UI_THEME` | `true` 时在外观设置里显示「界面主题」区段 |

### 自动更新

| 变量 | 说明 |
| --- | --- |
| `ASTRAVIA_UPDATE_PROVIDER` | `generic`（缺省即此值）；商业版必须是 `generic`。开源版默认 `generic` 指向 R2，也可自行改成 `github` |
| `ASTRAVIA_UPDATE_URL` | `generic` 用，适用于 R2、自建对象存储或任意静态 HTTP/CDN 根路径；开源版缺省为 `https://dl.astravia.dev/app` |
| `ASTRAVIA_UPDATE_GITHUB_OWNER` · `ASTRAVIA_UPDATE_GITHUB_REPO` | `github` 用 |
| `ASTRAVIA_R2_BUCKET` · `ASTRAVIA_R2_PREFIX` | R2 上传目标，仅 `publish:updates:r2` 使用 |

更新源是构建配置，与操作系统无关；切换 provider 无需修改客户端代码。平台细节见 [macOS](./macos-auto-update.md) 与 [Windows](./windows-auto-update.md)。

### 可观测性

| 变量 | 说明 |
| --- | --- |
| `ASTRAVIA_SENTRY_DSN` | 未配置时 Sentry 为 Noop。DSN 会进入构建产物 |
| `ASTRAVIA_SENTRY_RELEASE` | 不可变 release，运行时与 Source Map 上传必须一致。推荐 `astravia-desktop@<version>+<build-id>` |
| `ASTRAVIA_TELEMETRY_ENVIRONMENT` | `development` / `staging` / `production` |
| `ASTRAVIA_SENTRY_TRACES_SAMPLE_RATE` | 0～1，缺省 0 |
| `ASTRAVIA_SENTRY_ORG` · `ASTRAVIA_SENTRY_PROJECT` · `ASTRAVIA_SENTRY_URL` | Source Map 上传（仅 CI），`URL` 仅自托管需要 |
| `ASTRAVIA_MAIN_SOURCEMAP` | 仅本地调试 Main 堆栈时单独生成 Source Map |
| `ASTRAVIA_POSTHOG_KEY` | Project API Key（`phc_` 开头），**不是** Personal API Key。会进入 Renderer 产物 |
| `ASTRAVIA_POSTHOG_HOST` | 缺省 PostHog Cloud US |
| `ASTRAVIA_POSTHOG_REPLAY_ENABLED` · `ASTRAVIA_POSTHOG_REPLAY_SAMPLE_RATE` | Replay 默认关闭 |
| `ASTRAVIA_TRACING` | 设为 `langfuse` 开启 Agent / LLM / 工具调用全链路 trace |
| `ASTRAVIA_TRACING_TRACE_NAME` · `LANGFUSE_PUBLIC_KEY` · `LANGFUSE_BASE_URL` | Langfuse 配置 |
| `LANGFUSE_TRACING_ENVIRONMENT` · `LANGFUSE_RELEASE` · `OTEL_SERVICE_NAME` | 可选元数据 |

---

## 机密变量

**以下变量不要写入任何 `.env` 文件**，只通过 shell 环境或 CI Secret 注入：

- **Cloudflare R2 上传凭据**：`ASTRAVIA_R2_ACCOUNT_ID`、`ASTRAVIA_R2_ACCESS_KEY_ID`、`ASTRAVIA_R2_SECRET_ACCESS_KEY`
- **macOS 签名与公证**：`CSC_LINK`、`CSC_KEY_PASSWORD`、`APPLE_ID`、`APPLE_TEAM_ID`、`APPLE_API_*`
  CI 变体：`MACOS_CERTIFICATE_P12_BASE64`、`MACOS_CERTIFICATE_PASSWORD`、`APPLE_API_KEY_P8_BASE64`、`APPLE_API_KEY_ID`、`APPLE_API_ISSUER`
  一个都不设则产出未签名包；要签名则必须全部齐全。流程见 [apple-code-signing.md](../deploy/apple-code-signing.md)
- **Sentry Source Map 上传**：`ASTRAVIA_SENTRY_AUTH_TOKEN`
- **Langfuse**：`LANGFUSE_SECRET_KEY`

`ASTRAVIA_REQUIRE_MAC_SIGNATURE=1` 仅供 macOS CI 产物校验步骤使用，不是客户端配置。

---

## CI

`.github/workflows/desktop-release.yml` 在 `prepare` job 解析构建配置，并写入 `desktop-production` Environment。优先级：

1. **Actions → desktop-release → Run workflow 表单**（仅 `workflow_dispatch`；选 `default` 或留空表示不覆盖）
2. **Environment / 仓库 Variables**（job 声明了 `environment: desktop-production` 时，Environment 覆盖同名仓库变量）
3. 内置默认：`ASTRAVIA_RELEASE_TARGET=github` 对应开源版，`r2` 对应商业版

GitHub 能力源在两种版本中均读取 `ASTRAVIA_OPEN_MARKETPLACE_REPOSITORY` Variable，手动运行时可由
`marketplace_repository` 表单覆盖；均未配置就不内置 GitHub 源。想随开源包提供官方仓库时，将 Variable
设为 `https://github.com/maomaochong-ai/astravia-official-marketplace`，不用修改代码。商业版未配置时只有云市场。

**fork 不配任何 Variables 就得到开源版构建。** 官方商业版把这些放到 Settings → Environments → `desktop-production` → Environment variables（密钥走 Environment secrets）：

```
ASTRAVIA_CLOUD_ENABLED = true
ASTRAVIA_SERVER_URL    = https://api.example.com/api/v1
ASTRAVIA_SITE_URL      = https://www.example.com
ASTRAVIA_RELEASE_TARGET = r2
ASTRAVIA_UPDATE_URL     = https://releases.example.com/desktop/stable
ASTRAVIA_R2_BUCKET      = astravia-releases
ASTRAVIA_R2_PREFIX      = desktop/stable
```

可选：`ASTRAVIA_UPDATE_URL_TEST` / `ASTRAVIA_R2_PREFIX_TEST`（以及 `_STABLE`）。手动 Run 时把 channel 选成 `test` 会优先用它们；没有的话，若现有 URL/前缀末段是 `stable`/`test`/`beta`/`prod`/`production`，则改写成 `test`。

表单可以覆盖版本形态、服务端地址、租户、语音开关、发布目标和通道；GitHub + 开源版、R2 + 商业版必须成对。**不要在表单里填 R2 key、证书或 DSN**——它们继续走 Secrets。

发布矩阵前会先等待独立质量 Job：根 `bun run check`、质量脚本测试、Desktop packaging 合同测试全部通过后才开始平台构建。每个平台构建后还会校验 updater metadata、hash 和 blockmap（macOS 含签名公证）。

匹配 Desktop 版本的 tag，以及解析后 channel 为 `stable` / `test` 的 `workflow_dispatch` 会进入发布流程；其他手动构建只保留 Actions Artifact。每个平台构建完立即上传安装包，更新清单只放到 R2 的 `pending/<版本>/`，由开发者手动上线。表单定义必须在 GitHub 默认分支上才看得到。失败重跑方法见 [发版下载与失败恢复](./release-ci.md)。
