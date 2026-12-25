# 0004 图片节点对齐上游 ImageNode

- 状态：已接受
- 日期：2026-12-22
- 上游基准：`web/src/components/canvas/nodes/ImageNode.tsx`、`workspace-panels.css`

## 背景

`image-generator` 对应上游 `image` 节点：恒 frameless，空态为「图生图 / 高清放大」两条模式 try（带 `data-active`），非空为 `.otv-media-stage` 的图片预览，右上浮头显示尺寸，工具条提供放大预览。

## 决策

逐项核对后无需修改卡片结构：`ContentNodeSurface` 的 `ModeEmpty` 已渲染两条模式行、`data-active` 由 `data.modeId` 驱动，`upscale` 行按模型能力过滤；预览支持双击打开 `MediaLightbox`；浮头 `eyebrowRight` 输出 `宽 × 高`。保留的插件扩展：`ImageEditWorkspace` 图片编辑（工具条按钮）、参考素材条。

## 与上游一致性

| 项目 | 当前实现 | 上游一致 |
| --- | --- | --- |
| frameless | 恒 frameless | 一致 |
| 空态 | glyph + 两条模式 try，无描述段 | 一致 |
| 非空 | `.otv-media-stage` + `<img>`（`object-fit: contain`） | 视觉一致 |
| 预览 | 双击 / 工具条打开 Lightbox | 一致 |
| 浮头尺寸 | 缩小后 `宽 × 高` | 一致 |
| 视频/图片编辑 | 工具条图片编辑按钮 + 画布内编辑 | 插件扩展 |

## 保留差异

- 节点宽高由 `geometry.ts` 的比例锚点表（与上游 `shared/media-node-layout.ts` 同值）决定，未按图片自然尺寸实时重算 `widthOverride`。
- 图片加载失败显示插件 `.otv-recoverable-media` 重试覆盖层，不使用上游 `RecoverableMedia`（缺宿主原文件校验 API）。

## 验证

- 既有 `test/content-node-surface.test.tsx`（图片预览、重试覆盖层）与 `test/content-node-card-bodies.dom.test.tsx`（尺寸元信息）通过。

## 2026-12-23 复核与落实

- **产出后铺满节点框**：新增 `getMediaNodeWidthForAspect` / `getContentNodeSize(kind, aspectRatio, media)`（`geometry.ts`，移植上游 `shared/media-node-layout.ts` 锚点算法）；`graph-flow-adapters.ts` 根据节点产出素材的 `width/height` 重新计算自动尺寸（未手动缩放时）——生图前空态 420×263，生图后按产出图片真实宽高比选宽度锚点并令高度等于等比，舞台 `.otv-media-stage`（`h-full w-full` + `object-fit: contain`）因此铺满节点框，不再因预设比例不符而留黑边。手动 resize 的节点保持用户尺寸。
- `test/node-geometry.test.ts` 新增按产出素材尺寸计算节点尺寸的用例（1920×1080 → 344×194；1080×1920 → 236×420；无效尺寸回退）。
- 保留差异（不变）：未按图片自然尺寸在浏览器加载回填后二次重算（仅依赖素材元数据）；图片编辑与参考条仍为插件扩展。

## 2026-12-23 二次修复：消除图片节点上下无用空间

- **过期自动尺寸胜出**：`graph-flow-adapters.ts` 的 `resolvedSize` 原逻辑在持久化尺寸不匹配当前空态/内容锚点时保留旧尺寸（例如空态 420×263 或上一次比例的尺寸），导致图片舞台上下留黑。改为只有 `node.manualSize === true`（用户手动缩放）才保留持久化尺寸，其余一律使用当前计算尺寸。
- **缺元数据时的自然尺寸回填**：`ContentNodeSurface` 图片 `onLoad` 读取 `naturalWidth/naturalHeight`，通过 `onAssetNaturalSize` → `actions.onAutoResize` 派发 `node.resize`（`automatic: true`）重算自动节点尺寸（使用同一锚点算法），不标记为手动尺寸。
- 测试：`test/graph-flow-adapters.test.ts` 新增「无名节点回退」+「过期自动尺寸被素材比例覆盖为 344×194」用例；`test/node-geometry.test.ts` 覆盖 1920×1080 / 1080×1920 比例。


