# 0006 音频节点对齐上游 AudioNode

- 状态：已接受
- 日期：2026-12-22
- 上游基准：`web/src/components/canvas/nodes/AudioNode.tsx`、`workspace-panels.css`

## 背景

`audio-generator` 对应上游 `audio` 节点：空态 frameless、宽 292，glyph 下显示提示词 `otv-media-empty-prompt`（`data-has-prompt="true"`），try 列表为 3 条模式 + 「音频生视频」；有音频时 framed、宽 400，播放器为波形条 + 透明 Slider 进度 + 时间 + 静音。

## 决策

1. **空态提示词**：`ModeEmpty` 把 `promptText` 从 try 列表移到 `.otv-empty-stage-center` 内、glyph 正下方，并加 `data-has-prompt="true"`，与上游一致。
2. **空态内边距**：删除 `.otv-audio-empty.otv-audio-empty-rich` 覆盖规则，恢复上游 rich empty 的内边距。
3. **播放器**：
   - 时间显示对齐上游 `formatMediaTime(playing ? currentTime : duration, duration)`，`<1s` 显示一位小数。
   - 静音按钮只在音频元数据加载完成（`ready`）后渲染，对齐上游 `{ready && ...}`。
   - 波形条、播放按钮、透明 range 覆盖层、`.otv-audio-player` / `.otv-audio-time` 结构与上游一致（透明 range 即上游 `.otv-audio-scrubber` 的视觉等价）。
4. **浮头元信息**：`模式 · 声线`（TTS 模式且存在 `voice` 时拼上配音名），对应上游 `modeLabel · voiceDisplay`。
5. **宽度**：空态 292 / 有音频 400 由 `geometry.ts` 的 `EMPTY_NODE_SIZES` 与 `DEFAULT_NODE_SIZES` 提供，frameless 仅在空态生效。

## 与上游一致性

| 项目 | 修改前 | 修改后 | 上游一致 |
| --- | --- | --- | --- |
| 空态提示词位置 | try 列表下方 | glyph 下方居中，`data-has-prompt` | 一致 |
| 空态内边距 | 被覆盖为 4px 0 0 | 上游 rich empty 内边距 | 一致 |
| 时间 | 始终 `当前 / 总长` | 未播放显示时长、播放中显示当前 | 一致 |
| 静音控件 | 始终显示 | 元数据就绪后显示 | 一致 |
| 浮头 | 仅模式 | `模式 · 声线` | 一致 |
| 失败重试 | `.otv-recoverable-media` | 不变 | 插件扩展 |

## 保留差异

- 进度控件用原生 `<input type="range">` 覆盖层（opacity 0），视觉与上游 `Slider` 相同，未引入上游 Slider 组件。
- 插件保留音频加载失败重试覆盖层。

## 验证

- `test/content-node-surface.test.tsx`：音频播放器用例更新为「元数据加载前无静音按钮、加载后出现」并通过。
- `test/content-node-card-bodies.dom.test.tsx`：empty 292 → 有音频 framed 的 frameless 矩阵通过。

## 2026-12-23 复核与落实

- 复核波形条、透明进度层、播放/静音/时间与空态提示词位置，与上游 `AudioNode` 仍一致；无障碍/提示文案扫描无占位符或缺失键。
- 共用修改：产出素材比例不影响音频节点（固定 400×248 / 空态 292×248）；Dock 锚点与拖动跟随按 ADR 0012（含本次修订）生效。

