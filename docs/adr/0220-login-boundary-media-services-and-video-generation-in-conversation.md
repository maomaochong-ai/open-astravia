# ADR-0220：登录态只约束平台服务，本地媒体服务与对话内视频生成独立可用

## 状态

已接受，已实施；第 5 节中「在既有 image-gen 预设插件内新增视频工具」的实现已由 ADR-0221 取代（视频改为独立 video-gen 插件）。

## 背景

- 内置图片 Provider（`desktop-app:astravia`）在云构建下始终注册，并始终出现在 `media.listProviders()` 里。`image-gen` 的自动路由规则是「优先内置 Provider」，于是未登录账号时自动选中内置 Provider，网关返回 `401 Not signed in`；即使用户已在设置页配置了可用的自定义图片服务，也不会被选中。
- 用户在设置页配置了视频服务（自定义 provider），但 `onMediaProvidersChanged` 事件此前只在插件 Provider 注册/注销时发出。桌面端自定义图片/视频服务保存或删除不会通知渲染层与插件运行时，`content-creation` 等插件的 Provider 清单停留在启动时状态，于是只看到内置图片 Provider，报告「没有任何视频生成模型」。
- 对话里没有直接生成视频的工具与消息卡片。视频只能绕到内容创作画布，生成结果也不会像图片那样展示在对话消息下方。
- 这里混用了两个本应分离的概念：**平台账号登录态**只是内置云端 Provider 的凭据来源；**用户在设置里配置的媒体服务**是独立于账号的本地连接与凭据，不应因为未登录而被跳过。

## 领域模型

- **媒体服务实例（media service instance）**：用户在设置里保存的一条图片或视频连接配置，含 Base URL、模型与本地凭据（`CredentialVault`）。自定义图片服务、自定义视频服务、插件 Provider 都属于这一层；是否可用只取决于是否已配置、凭据是否存在、能力是否支持当前生成方式，与平台账号登录无关。
- **平台账号服务（platform account provider）**：内置的 `desktop-app:astravia` 图片 Provider，由当前账号登录态与订阅权益提供凭据。登录态只决定它是否可用，不影响任何其他 Provider。
- **Provider 可用性（provider availability）**：Provider 是否对用户当前可调用。平台账号服务依赖登录态；自定义/插件服务依赖自身配置与凭据。可用性不是静态描述符的一部分，而是宿主在列出 Provider 时按当前账号状态计算的结果。
- **生成路由（generation route）**：每种生成方式（文生图 / 图生图 / 文生视频 / 图生视频 / 参考生视频 / 视频转视频）保存的 `providerId + modelId`；空值表示「自动选择」。
- **生成卡片（generation card）**：工具在对话消息下渲染的产物卡；图片是 `image-gen:preview`，视频是 `video-gen:preview`。

## 决策

### 1. 登录态只影响平台账号 Provider 是否出现在可用列表

- `MediaProviderRegistry` 支持在列出 Provider 时执行可用性过滤。桌面运行时传入的过滤规则只有一条：`desktop-app:astravia` 仅当 `CloudBridge.isSignedIn()` 为真时列出；其他 Provider 一律不检查登录态。
- lite 构建本来就不注册该 Provider；云构建通过 `CloudBridge` 暴露 `isSignedIn()`，宿主代码不直接 import `cloud/` 内部实现，保持构建期隔离。
- 未登录且没有配置任何自定义/插件 Provider 时，列表为空，工具返回「没有可用媒体服务」的 `provider-unavailable` 结论，而不是让内置 Provider 发出必然 401 的请求。

### 2. 自动路由只从可用 Provider 中选择；显式路由失败不回退

- 自动选择：优先内置 Astravia Provider（它出现在列表里就说明当前登录可用），否则取列表中第一个支持该生成方式的 Provider。因此未登录时自动选择会选中用户已配置的自定义图片/视频服务；已登录且存在内置服务时保持原有优先顺序。
- 显式选择：仍按保存的 `providerId / modelId` 精确匹配；不存在或不支持对应模式时返回 `provider-unavailable`，不静默改选其他服务，避免用户以为用的是 A 实际调用了 B。
- 自定义服务自身返回的 `unauthenticated`（例如其 API Key 失效）保持原样，与平台登录态无关。

### 3. Provider 清单变化统一广播

- 桌面端自定义图片/视频服务保存与删除、账号登录与登出，都通过现有 `PLUGIN_MEDIA_CHANNELS.CHANGED` 向所有窗口广播。
- 渲染层设置页与插件运行时（`content-creation` 等）继续复用同一个事件：设置页重新拉取路由选项，插件重新执行 `media.listProviders()` 并重建能力目录。这样保存视频服务后，不需要重启即可在对话生成中使用。

### 4. 视频设置的官方 SDK 合同

- 在 `agent-settings` 领域能力与官方插件 SDK 中增加 `GET_VIDEO_GENERATION` / `SET_VIDEO_GENERATION`，字段与桌面配置 `videoGeneration` 同构（四种视频模式各自的 `providerId / modelId`）。
- 只有 official 插件获授这两个能力；普通插件仍拿不到宿主设置。

### 5. 对话内视频生成工具与消息卡片

- 在既有的 `image-gen` 预设插件中新增 `generate_video` 工具，沿用同一套 `ctx.media` / `ctx.jobs` / `ctx.artifacts` / `ctx.storage` 协议，不新建插件包、不新增 Provider 注册表。
- 工具参数支持提示词、画幅、分辨率、时长，以及可选的来源图片（`sourceImageId` 或 `sourceImagePath`）：有来源图片时走 `image-to-video`，否则走 `text-to-video`；按模式读取 `getVideoGeneration()` 路由并做自动选择。
- 视频产物经 `artifact → plugin-blob` 持久化到插件存储，记录带 `sessionId` 与 `providerId`；工具结果返回 `<astravia-videos>` 引用标记与 `video-gen:preview` 卡片描述符。
- 新增 `video-gen:preview` 卡片渲染器：生成中显示与图片卡片同一套流动骨架的「视频生成中」占位，完成后在消息下方显示带播放控件的 `<video>` 预览和导出按钮。
- 失败映射与图片工具一致：额度用尽、档位不含、无可用服务都返回 `retryable: false` 的可操作结论；视频模型通常耗时较长，工具超时放宽到 30 分钟。

## 备选方案

- **把登录判断放进插件，由插件跳过内置 Provider。** 会让账号概念渗入插件 SDK，并且每个消费方都要重复实现；可用性是宿主拥有的运行时事实，应在宿主列出 Provider 时收口。
- **未登录时自动回退到自定义服务，即使显式选中了不可用平台服务。** 会掩盖「路由指向的服务已不可用」的配置错误，用户无法知道实际调用了哪个服务。显式路由保持 fail-closed。
- **只通过内容创作画布生成视频。** 画布适合多节点工作流，但普通「生成一段视频」请求没有消息卡片，也不符合图片生成的对话体验。
- **新建独立的 `video-gen` 插件包。** 需要重复插件清单、打包租户配置、预览骨架与持久化基础设施，而图片/视频生成共享同一个媒体协议；先在 `image-gen` 内扩展，保持工具与卡片协议一致。

## 后果

- 未登录账号时，只要设置里配置了可用的自定义图片或视频服务，对话生成会直接走该服务；平台账号登录后内置 Astravia 图片服务恢复为自动首选。
- Provider 列表会随登录/登出和设置保存实时变化，插件不再读取过期清单。
- 新增官方 SDK 合同属于向后兼容的新增能力；旧插件不调用即可。桌面配置格式不变。
- 对话内生成视频统一走自定义视频服务或插件视频 Provider；未配置任何视频服务时工具返回明确的无可用服务结论，不再出现「只有一个图片模型」的误判。
- 验证覆盖：未登录过滤内置 Provider、自定义服务保留；Provider 变更广播；视频路由读写；`generate_video` 路由选择、产物持久化与失败映射；视频卡片在消息下方的渲染与图片卡片互不干扰。
