# ADR-0221：视频生成拆成独立 video-gen 插件并补齐对话预览体验

## 状态

已接受，已实施。取代 ADR-0220 第 5 节中「在 image-gen 内新增 generate_video」的实现决定。

## 背景

- 视频需要独立开关、独立版本和独立发布，不能再和图像生成共用一个插件包。
- 图像生成已经有对话内版本滑动条、点击放大预览、编辑附件、复制与活动页签历史；独立视频插件需要达到同等的预览与历史体验。
- 两个插件都走宿主 `ctx.media` / `ctx.jobs` / `ctx.artifacts` 协议，但插件存储按插件命名空间隔离，不能直接读取对方的 `plugin-blob`。

## 决策

1. **新建系统插件包 `packages/plugins/presets/video-gen`**
   - 插件 id `video-gen`，独立 manifest、locales、ability、版本号与打包制品；同时加入 `packages/plugins/tenants.json` 的 development / production 清单。
   - `image-gen` 恢复为纯图像插件：移除视频工具、视频卡片渲染、视频文案和 `video-gen` 命名空间入口，图像能力与路由行为保持不变。
   - 视频插件独立提供输入栏「视频生成」开关、`generate_video` 工具、`video-gen:preview` 消息卡片和 `history` 生视频历史活动页签。

2. **视频存储与版本模型独立于图像插件**
   - `VideoRepository` 使用 video-gen 自己的 `records/<id>.json` 与插件 Blob 存储。
   - 每条视频记录带 `rootId` / `parent` / `sessionId`；基于已有 `sourceVideoId` 继续生成时继承 `rootId`，形成版本谱系。
   - 因插件 Blob 不能跨插件读取，图生视频只接收本地 `sourceImagePath`，视频续写使用本插件的 `sourceVideoId` 或本地 `sourceVideoPath`；不引入跨插件 Blob 公共合同。

3. **预览卡片与图像体验对齐**
   - 消息卡片横向排列该视频谱系的全部版本（最新在前），提供左右箭头滑动、两端渐隐提示、生成中骨架占位。
   - 点击视频打开宿主全局预览器（经由 `ui.previewFile`，附带同一谱系分组），在媒体查看器中可放大播放并左右切换。
   - hover 操作包含编辑（通过 prompt attachment 绑定 `sourceVideoId`，让 agent 调用 `generate_video` 续写新版本）、复制视频链接与导出。
   - 生视频历史活动页签按会话展示分组的视频版本，支持堆叠缩略图、展开网格、点击预览与刷新。

4. **视频路由继续复用设置页合同**
   - 通过既有官方插件能力 `getVideoGeneration()` 读取 `text-to-video` / `image-to-video` / `video-to-video` 路由；自动选择与显式路由 fail-closed 规则与 ADR-0220 一致。

## 备选方案

- **继续留在 image-gen 内只拆目录。** 实现成本最低，但无法满足独立开关、独立版本与独立发布的要求。
- **拆独立插件但只支持本地文件输入。** 会丢失对话内视频续写与版本滑动条；因此在本插件存储内实现 `sourceVideoId` 版本谱系，跨插件保留本地图片路径作为边界。
- **新增跨插件 Blob 引用 SDK。** 能把图生视频的 `sourceImageId` 也带过去，但属于公共合同与权限边界变化，超出本次独立插件拆分范围。

## 后果

- 视频插件可单独停用、单独升级和单独发布，不再影响图像生成插件。
- 用户在对话里生成视频后可以直接预览、滑动版本、继续编辑、复制/导出，并在活动页签查看生视频历史。
- 图像插件恢复原状，原有图像工具、版本谱系、活动页签和设置路由行为不变。
- 限制：不能在 video-gen 中直接传 image-gen 的生成图片 id；需要图生视频时使用本地图片路径，或在 image-gen 中先导出图片。
