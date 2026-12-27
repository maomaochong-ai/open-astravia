# ADR 0044：剪辑器节点 HUD 自适应与视频首帧参考去重

## 背景

1. 画布上的剪辑器节点在显示成片预览时，底部悬浮 HUD 是一行不换行的 flex 布局：播放按钮、就绪文案、重新合成图标按钮与「打开剪辑工作台」按钮都按自身宽度占位，节点较窄时右侧按钮被卡片裁切。
2. 模板导入的视频节点连接了图片节点且连线角色为首帧（`firstFrame`）时，底部生成器 Dock 报「现有参考素材与当前模型不兼容」。原因是同一条首帧连线同时出现在 `mentionAssets`（连线的参考候选）与 `keyframeReferences`（关键帧参考）里，生成器把同一张图片按同一槽位计了两次，超过 `image-to-video` 首帧槽位上限 1，所有模式都匹配失败。

## 决策

1. **剪辑器 HUD 自适应**：就绪文案改用可变宽的 `.cc-editor-hud-label`（`flex: 1 1 auto`、允许省略号截断），HUD 行允许换行；操作按钮组 `.cc-editor-hud-group` 改为可收缩、内部可换行并右对齐；「打开剪辑工作台」按钮限宽并允许文字截断。普通视频节点的时间文案 `.cc-video-hud-time` 保持不收缩，不影响原有时间显示。
2. **首帧参考去重**：`ContentGeneratorComposer` 在合并连线参考时，跳过已经由 `keyframeReferences` 表示的同一 `slotId + assetId` 组合；首帧仍作为关键帧参考参与槽位分配与模式解析。

## 影响

- 窄剪辑器节点上的全部 HUD 按钮完整可见，不再被裁切；极窄时按钮组换行而不是溢出。
- 通过首帧连线接图的视频节点可正确解析为 `image-to-video` 并可以生成，不再误报素材不兼容；模板导入的此类节点同样恢复可用。

## 验证

- `bunx tsc --noEmit` 通过。
- 新增 `node-editor-interaction.dom.test.tsx` 用例：无显式模型、首帧同时来自连线与关键帧的视频节点不显示不兼容提示，提交时自动解析为 `image-to-video`。
- 扩展 `content-node-card-bodies.dom.test.tsx`：剪辑器 HUD 使用可变宽标签并保留打开剪辑工作台按钮。
- `content-node-card-bodies.dom.test.tsx`、`node-editor-interaction.dom.test.tsx`、`style-contract.test.ts` 共 52 条测试通过。
