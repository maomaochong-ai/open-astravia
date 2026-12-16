# 视频生成（video-gen）

独立于图像生成插件的对话内视频生成系统插件。

## 能力

- **输入栏「视频生成」开关**：独立于图像插件启用或停用；开启后加强本轮引导，让 agent 优先调用 `generate_video`。
- **对话内生成视频**：`generate_video` 按「设置 → Agent 配置 → 视频」里的文生视频 / 图生视频 / 视频转视频路由选择视频服务，支持传本地图片首帧或基于已有生成视频继续生成新版本。
- **消息下方预览卡片**：提供点击放大预览、左右版本滑动条、编辑、复制与导出；生成中显示骨架占位。
- **生视频历史活动页签**：按会话展示全部视频与版本分组，支持预览与展开网格。

## 链路

一律走宿主 `ctx.media` / `ctx.jobs` / `ctx.artifacts` 协议，视频服务由设置页管理，插件不持有任何 API Key。视频字节只落插件本地存储 `~/.astravia/plugin-data/video-gen/`，不进服务端存储，也不进 LLM 上下文（工具结果只回 video id）。

## 架构

插件拥有 `generate_video` 工具、隐藏提示、卡片渲染、持久化记录、视频版本谱系和历史活动页签；desktop 提供受 capability session 约束的媒体、任务、产物与存储能力。视频路由通过官方插件能力读取设置页保存的 `videoGeneration`。

详见 `docs/adr/0220-login-boundary-media-services-and-video-generation-in-conversation.md` 与 `docs/adr/0221-video-generation-standalone-plugin-and-preview-parity.md`。
