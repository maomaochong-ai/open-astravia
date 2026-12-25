# 0005 视频节点对齐上游 VideoNode

- 状态：已接受
- 日期：2026-12-22
- 上游基准：`web/src/components/canvas/nodes/VideoNode.tsx`（`VideoTransportHud`）、`utils/mediaPlayback.ts`

## 背景

`video-generator` 对应上游 `video` 节点。此前插件播放器与上游差异明显：`<video>` 加了 `pointer-events-none`、不能点击播放、没有 `loop`；HUD 时间是「当前 / 总时长」单段，多一个全屏按钮；舞台缺少 `otv-video-stage` 类；空态本身已与上游一致（3 条模式 try + `data-active`）。

## 决策

重写 `ContentVideoPreview`：

1. 播放器 DOM 对齐 `VideoTransportHud`：播放/暂停按钮 → 当前时间 → `Slider` 进度（`.otv-video-hud-scrubber`）→ 总时长 → 静音按钮；容器保持 `otv-video-hud nodrag nowheel` 并在点击时阻止冒泡。
2. `<video>` 去掉 `pointer-events-none`，支持点击切换播放/暂停，补齐 `loop`、`muted` 状态和 `playsInline`；保留 `preload="metadata"`。
3. 时间格式采用上游 `formatMediaTime`（`<1s` 显示一位小数 `0.5s`）。
4. 移除插件自加的全屏按钮。
5. `ContentNodeSurface` 的视频舞台增加 `otv-video-stage` 类；错误带/浮头时长按 ADR 0002/0005 的元信息规则展示（有素材宽高显示尺寸，否则显示时长）。

## 与上游一致性

| 项目 | 修改前 | 修改后 | 上游一致 |
| --- | --- | --- | --- |
| 视频元素 | `pointer-events-none`，仅按钮可播 | 可点击播放，`loop`/`muted`/`playsInline` | 一致 |
| HUD 结构 | 播放、`当前/总长`、Slider、静音、全屏 | 播放、当前时间、Slider、总时长、静音 | 一致 |
| 空态 | 3 条模式 try + `data-active` | 不变 | 一致 |
| 舞台类 | `.otv-media-stage` | `.otv-media-stage.otv-video-stage` | 一致 |
| 时间格式 | `m:ss` | `m:ss` / `<1s` 小数 | 一致 |

## 保留差异

- 上游视频订单状态块（`video-order-switched` / 待恢复订单）在插件中无 `videoOrders` 领域模型，不渲染。
- 插件保留 `.otv-recoverable-media` 重试覆盖层（由共享层处理）。

## 验证

- `test/content-video-preview.test.tsx`（3 条：可点击/可拖动、播放切换、HUD 布局）通过。
- `test/content-node-surface.test.tsx` 视频控制用例更新为上游行为并通过。

## 2026-12-23 复核与落实

- **产出后铺满节点框**：与 ADR 0004 共用 `getContentNodeSize(..., media)` 方案；视频生成完成后 `graph-flow-adapters.ts` 用产出视频素材宽高比重算自动尺寸（如 1080×1920 → 236×420、1920×1080 → 344×194），`.otv-media-stage.otv-video-stage` 与 `<video>` `h-full w-full` 填充节点框，消除按预设比例尺寸与真实视频比例不一致时的上下/左右留边。
- `test/node-geometry.test.ts` 新增 1080×1920 视频产出比例用例。
- 复核确认播放器/HUD/空态与上游一致；保留差异不变（无 videoOrders 领域模型、保留重试覆盖层）。

## 2026-12-23 二次修复：横向视频左右黑边

- **根因**：视频素材常缺少 `width/height` 元数据，节点只能按配置比例（默认 16:10）定尺寸；同时上一轮前过期的持久化尺寸会胜出，导致横屏视频（如 16:9 放进更宽的盒子）左右出现 `object-contain` 留边。
- **修复**：`ContentVideoPreview` 在 `loadedmetadata` 时读取 `videoWidth/videoHeight` 并通过 `onNaturalSize` → `ContentNodeSurface.onAssetNaturalSize` → `auto` 模式 `node.resize` 按真实视频比例重算自动节点尺寸（不标记手动尺寸，手动缩放过的节点不参与）；与 ADR 0004 的自动尺寸优先级修正共同生效。
- 测试：`test/content-video-preview.test.tsx`、`test/content-node-surface.test.tsx`、`test/node-geometry.test.ts` 通过。

