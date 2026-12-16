---
status: accepted
---

# Agent 设置中的视频服务商复用媒体 Provider 注册表

在「设置 → Agent 配置 → 图片」下方新增与图片卡片同款的「视频」圆角卡片，管理大模型视频服务商及其模型。视频能力沿用宿主现有的媒体 Provider / Job / Artifact 合同，不另建一套视频注册表、任务系统或独立的插件 API。

## 背景

- 「设置 → Agent 配置 → 图片」使用 `SettingSection` 圆角卡片，内部提供文生图 / 图生图两个路由下拉，以及自定义 OpenAI 兼容图片服务的列表与内联表单。
- 图片路由保存在桌面配置 `imageGeneration` 中，按模式分别记录 `providerId` 与 `modelId`。自定义图片服务的非机密字段存于桌面应用数据目录，API Key 只存在 `CredentialVault`（命名空间 `image-providers`），列表只返回 `hasApiKey`。
- 宿主媒体协议已经包含视频：`MediaKind` 有 `video`，`MediaGenerationMode` 有 `text-to-video`、`image-to-video`、`video-to-video`、`reference-to-video`；`MediaProviderDescriptor` 支持按模型声明生成方式、画幅、清晰度和时长。`MediaProviderRegistry` 已经能把视频任务交给异步 `getJob` / `cancelJob` 驱动并产出 `video/mp4` 等工件。
- `content-creation` 插件已经有视频生成节点，并通过宿主媒体 Provider 列表提交视频任务。目前缺的是用户侧的「视频服务商配置与模型路由」入口，而不是视频任务执行框架。

### 领域规则

- 服务商账号与可生成模型是两个层次：服务商实例保存一个 Base URL 与一份凭据，实例下挂若干模型；模型声明自己的协议与能力。
- 同一个服务商地址和 API Key 下可以挂多个模型；不同模型可以使用不同协议，例如同一火山方舟账号下 Seedance 2.0 与 2.5 使用各自协议。
- 视频能力需要区分输入角色、素材数量与大小、时长、画幅、清晰度、音频、水印、生成方式与默认生成方式。
- 协议负责创建任务、保存任务 ID、轮询、解析结果与错误；服务商模板只负责预填地址、模型、协议与能力资料。
- 桌面端只承担个人连接配置与模型路由，不承担服务端渠道管理、计费定价、推广期或远程目录运营。

### 术语

- **视频服务实例（video service instance）**：用户保存的一条连接配置，包含名称、Base URL、协议模型清单和一份 API Key。一个实例可以包含多个视频模型，模型可以绑定各自协议。
- **视频模型（video model）**：服务实例下的一个上游模型 ID（如 `doubao-seedance-2-0-260128`），声明支持的生成方式与规格。
- **视频协议（video protocol）**：主进程里的适配器，负责把宿主的 `MediaGenerateInput` 翻译成上游创建任务、轮询、下载结果和归一化错误的请求合同。协议不是用户可见的产品名，也不等同于某个模型。
- **生成方式（generation mode）**：宿主 `MediaGenerationMode` 的四种视频模式：`text-to-video`、`image-to-video`、`reference-to-video`、`video-to-video`。
- **视频路由（video route）**：每个生成方式在设置里选中的 `providerId + modelId`；空表示自动选择当前可用的视频服务。
- **服务商模板（catalog template）**：内置在客户端里的推荐服务商资料（Base URL、模型、协议、能力、获取 Key 的说明）。模板不是已安装实例，保存模板后才创建视频服务实例。

## 决策

### 1. UI 位置与交互

1. 在设置页 `AgentSettingsView` 的 `<ImageGenerationSettingsSection />` 之后新增 `<VideoGenerationSettingsSection />`，继续使用 `SettingSection` / `SettingRow` / `MotionSelect` 与小圆角卡片，不新增独立页面或弹窗向导。
2. 卡片标题为「视频」（`section_agent-video`），内部与图片卡片一致：
   - 上方四行路由选择，分别对应 `文生视频`、`图生视频`、`参考生视频`、`视频转视频`，每行一个 `MotionSelect`；没有任何可用 provider 时仍显示「自动选择」并提示当前没有可用视频服务。
   - 下方为「视频服务」列表与「添加服务」入口；点击后在同一张卡片内展开表单，列表行支持编辑、删除。
3. 添加表单沿用自定义图片服务的布局与字段（名称、Base URL、API Key、模型、占位符），额外提供一个「接口协议」选择器，默认「自动识别（按模型名称，默认 NewAPI 兼容）」；不确定协议的用户可以保持自动识别。内置服务商模板以列表头部的快捷按钮提供，预填 Base URL、模型与协议，不再在表单内重复放一个模板下拉。API Key 不回显，编辑时留空沿用已保存的 Key。
4. 保存后立即注册到媒体 Provider 注册表并发出 `onMediaProvidersChanged`，路由下拉与消费方无需刷新页面；删除时注销 provider 并移除凭据；如果已有路由指向已删除/不可用的模型，下拉保留一个「不可用」占位项，不静默改选其他服务。
5. 「自动选择」不写死 providerId：图片生成消费方优先使用内置 Astravia 图片 Provider，没有时取 Provider 列表中第一个支持该模式的 Provider；视频设置页只保存空路由，由消费方按可用 Provider 列表解析默认项。未配置的插件 Provider 不得出现在可用列表里。

### 2. 配置与领域模型

1. 桌面配置新增 `videoGeneration`，结构与现有 `imageGeneration` 同构，按四种视频模式分别保存 `providerId` / `modelId`：
   - `textToVideoProviderId` / `textToVideoModelId`
   - `imageToVideoProviderId` / `imageToVideoModelId`
   - `referenceToVideoProviderId` / `referenceToVideoModelId`
   - `videoToVideoProviderId` / `videoToVideoModelId`
2. 自定义视频服务的非机密资料存 `custom-video-providers.json`，每条实例包含：
   - `id`、`name`、`baseUrl`
   - `models: [{ modelId, displayName?, protocol, modes, aspectRatios?, resolutions?, defaultResolution?, durationsSeconds?, modeCapabilities? }]`
   - API Key 不进入 JSON、不进入 `desktop-config`、不返回渲染层；只存 `CredentialVault` 的 `video-providers` 命名空间。
3. 模型条目的能力字段直接映射到宿主 `MediaProviderDescriptor` 的视频 `generate` capability，不新增平行于 SDK 的持久化能力协议。
4. 一个视频服务实例注册为一个 `MediaProviderDescriptor`，provider ID 使用固定前缀（如 `custom-video:<instanceId>`）；它包含该实例的所有视频模型，每个模型声明自己的 `modes` 与协议。这样同一账号下可以同时配置 Seedance 2.0 和 2.5，而不用复制 Key。

### 3. 协议适配与服务商模板

1. 新增主进程视频协议边界 `VideoProtocolAdapter`，方法覆盖：创建异步任务、查询任务、解析结果视频、取消（协议支持时）、错误归一化。适配器输出宿主的 `MediaProviderJob`（或后续 `getJob` 结果），不把上游协议细节泄漏给渲染层或插件。
2. 内置适配器覆盖国内与国外公开视频协议：
   - 通用 / 中转：`openai-videos`（OpenAI Videos / Sora）、`newapi-video`（NewAPI Video Generations）
   - MiniMax：`minimax-video`、`minimax-hailuo-video-v2`
   - 火山方舟：`volcengine-ark-video`（Seedance 2.0）、`volcengine-ark-seedance-25`（Seedance 2.5）
   - 阿里云百炼：`dashscope-wan3-video`（Wan 3.0）、`dashscope-minimax-video`（MiniMax H3）
   - 可灵：`kling-v4-official`（Kling 4.0 / 4.0 Flash）
   - 国外协议：`gemini-veo`（Google Veo）、`runway-video`（Runway）、`luma-dream-machine`（Luma）、`pika-via-fal`（Pika via fal.ai）、`vidu-video`（Vidu）
   - `auto` 不是线协议：保存时允许模型不确定协议，运行时按模型名做保守匹配，无法判断时回落到 NewAPI 兼容视频接口；协议选择不再是必须事先知道厂商协议的硬门槛。
3. 内置服务商模板随客户端发布（本地静态数据，不引入远程目录拉取）：至少包含秘塔、火山方舟、阿里云百炼、可灵的服务地址、模型清单、协议、基本能力和获取 Key 的说明。模板只是表单预填数据；不实现定价、加价率、推广期和渠道管理。
4. 自定义服务必须选择上述已支持的协议；不支持的协议不出现在选择器里，避免保存后到生成时才发现无法调用。
5. 服务实例注册时由协议适配器生成 `MediaProviderDescriptor`；所有视频路由只认 `MediaProviderDescriptor` 提供的模型与模式，不在设置页重复维护一份能力表。

### 4. 凭据与安全边界

1. 复用/抽取图片服务已有的非机密配置存储、Base URL 校验与 `CredentialVault` 读写辅助，图片的既有文件路径、schema 与命名空间 `image-providers` 保持不变；视频使用独立文件 `custom-video-providers.json` 与命名空间 `video-providers`。
2. Base URL 仅接受 `http:` / `https:`，不嵌入用户名密码、查询串或片段；更换 origin 时要求重新输入 API Key；保存失败错误与日志不得包含 Key 明文。
3. 上游返回的错误文本进入 `MediaFailure.message` 前要脱敏 Key 并截断；视频输入素材使用宿主 `MediaArtifactStore` 读取并交给协议适配器上传/转公网可读地址，不把本机路径暴露给上游。
4. 视频任务使用现有 `MediaProviderRegistry` 的 `submit` / `getJob` / `cancelJob` 生命周期与 `Jobs` 状态，不新开任务存储。适配器在轮询中保留上游任务 ID，错误按 `unauthenticated`、`invalid-request`、`content-rejected`、`provider-timeout`、`provider-failed` 等现有码映射。
5. 内置插件（如 ComfyUI）的媒体 Provider 只在用户保存过自身配置后注册；未配置时不出现在媒体 Provider 列表，也不参与自动选择，避免把本机未运行的默认地址误当成可用服务。

### 5. 对外消费

1. 渲染层通过 `window.astravia.media.customVideoProviders.{list,save,remove}` 读取/保存视频服务；IPC 入参做结构校验后再进入主进程领域层。
2. `media.listProviders()` 与 `window.astravia.plugins.onMediaProvidersChanged` 自动包含视频服务，`content-creation` 插件的 `HostMediaProvider` 和其他需要视频的插件不需要新增专用 API。
3. 如需让插件读取默认路由，按现有 `agent-settings` 能力面增加 `GET_VIDEO_GENERATION` / `SET_VIDEO_GENERATION` 的 SDK 合同；第一版先服务桌面设置页与宿主视频消费方，不改变图片 API。

### 6. 设置页与图片卡片的关系

1. 图片卡片保持原样，不把视频设置塞进 `imageGeneration` 或 `customImageProviders`；两者共享的是「媒体 Provider 注册表 + 凭据保险库 + 圆角设置卡片」这三件事。
2. 图片自定义服务与视频自定义服务使用各自的管理器与协议实现，避免在一个业务对象里同时维护 `images/*` 与视频任务协议的分支；共享的校验/存储辅助下沉到 `media-generation` 的公共模块。
3. 本次不调整图片的 OpenAI 兼容协议、图片插件市场入口或图片工具体系。

## 备选方案

- **把视频当成图片卡片的第三种模式塞进 `imageGeneration`。** 视频是异步任务，有独立任务 ID、轮询、取消、时长与分辨率，和图片尺寸/同步返回的合同不同；混在一个配置里会让路由、UI 和能力判断都靠字符串分叉。
- **新建视频专用 ProviderRegistry / Job 系统。** SDK 已经有视频 kind、生成模式、模型能力、异步 Job 和产物存储；另建一套会让 `content-creation` 插件、宿主媒体 API 和设置页出现两套能力事实源。
- **只做「自定义 OpenAI 兼容视频」一个表单。** 主流视频服务多数是独立异步协议（MiniMax、Seedance、Wan、可灵），只支持一种通用协议无法覆盖用户实际能购买的服务商。
- **引入远程服务商目录与计费后台。** 桌面端没有多租户后台、渠道计费和推广期职责；把远程目录拉取当基础依赖还会引入可用性、隐私和版本漂移问题。第一版采用随包内置模板，后续需要远程目录再单独评审。
- **每个服务商单独写一套设置页组件。** 服务商数量增加后会复制路由下拉、凭据保存、删除与错误处理；用一个视频服务卡片 + 协议适配器可以保持交互一致。

## 后果

- 用户可以在「设置 → Agent 配置」里直接配置视频服务商、选模型，并在四种视频生成方式上分别指定默认路由；已有的图片设置行为不变。
- 同一服务实例可共享 Base URL 与 API Key 管理多个模型/协议；协议升级或新模型支持主要改适配器和内置模板，不改设置页结构。
- 第一版只支持已实现的协议适配器与内置服务商模板；未支持的协议不会出现在添加表单里。视频服务的实际可用性、配额、价格和内容审核仍以用户的上游账号与服务商为准。
- 视频服务凭据只保存在本机 CredentialVault；删除服务会移除注册与凭据，但不会自动清理用户已通过其他入口保存的旧任务记录。
- 需要新增测试至少覆盖：路由保存/清除/不可用占位、服务实例与凭据隔离、同一实例多模型多协议、协议任务创建/轮询/失败归一化、设置卡片无 provider 状态与添加/编辑/删除流程。
