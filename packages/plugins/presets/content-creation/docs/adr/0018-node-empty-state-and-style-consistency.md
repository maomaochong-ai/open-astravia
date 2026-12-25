# 0018 节点空态判定、富空态结构与样式一致性

- 状态：已接受
- 日期：2026-12-23
- 上游基准：`web/src/components/canvas/nodes/TextNode.tsx`、`ScriptNode.tsx`、`AudioNode.tsx`、`dock-semantics.css`

## 背景

节点卡片出现三类互相叠加的样式问题：

1. `node.update` 只在 `promptDocument === undefined` 时重建提示词文档。调用方以 `onUpdate({ ...nodeData, prompt })` 更新时会把旧的空 `promptDocument` 一起写回，导致 `contentPromptTextFromData` 读不到文本。结果是已有文字的 `prompt` / `script` 节点仍被判为空态，进入 `frameless`（`padding: 0`），文本与空态试填列表（负外边距）直接贴边并被 `overflow: hidden` 裁切，节点宽度也停留在空态 292px。
2. 空态判据在不同消费方不一致：`geometry.isContentNodeEmpty`、`ContentNodeCard`、`ScriptCardBody` 对 `outputText` 的处理不同。
3. 提示词空态与音频空态的 DOM/CSS 偏离上游：`.otv-node-prompt-empty` 覆盖了富空态的 `padding: 20/24` 与高度（改为 12px、`height: 100%`），且节点固定 248px 高，无法像上游 `TextNode` / `AudioNode` 那样按内容自动撑高；音频空态额外包在 `.otv-media-stage` 中，同样无法测高。

## 决策

1. **陈旧文档兜底**：`contentPromptOriginalTextFromData` 在 `promptDocument` 存在但文本为空时回退到 `data.prompt.trim()`，修复已存在的项目数据。
2. **写入时修复**：`node.update` 收到 `prompt` 时，比较传入 `promptDocument` 的文本与 `prompt.trim()`；文档缺失或不一致则按新 `prompt` 重建（保留输入绑定），一致则保留（保留 `prompt-reference` / `asset-reference` 段）。
3. **统一空态判据**：`geometry.isContentNodeEmpty` 的 `script` 分支同时检查 `prompt`、`outputText` 与 `scriptShots`；`ContentNodeCard` 与 `ScriptCardBody` 统一调用该函数。
4. **统一富空态结构**：
   - 提示词与音频空态直接作为 `.otv-node-surface` 的子项（与上游一致），不再包一层 `h-full` 容器；提示词空态使用上游同款对齐图标（`align-left`）与 `min-height: 244px`。
   - 删除 `.otv-node-prompt-empty` 对 `padding` / 高度 / `justify-content` 的覆盖，恢复 `.otv-media-empty.otv-media-empty-rich` 的 `20/24` 内边距与 `space-between` 排布。
5. **空态自动测高**：节点自动测高从导演/脚本扩展到空态的 `prompt` 与 `audio-generator`；适配器在空态下读取持久化自动高度并暴露 `onAutoResizeHeight`，内容非空后回到固定默认尺寸。手动调整尺寸仍优先。

## 与上游一致性

| 项目 | 修改前 | 修改后 | 上游一致 |
| --- | --- | --- | --- |
| 有文字的 prompt/script 节点 | 误判空态、frameless、padding 0、宽度 292、内容裁切 | 判为有内容、带 20px 内边距、正常宽度 | 一致 |
| 提示词空态内边距/排布 | 12px / 居中 | 20/24 / space-between | 一致 |
| 提示词空态图标 | `file-text` 流体尺寸 | `align-left` 44px | 一致 |
| 音频空态 DOM | 包在 `.otv-media-stage h-full` 内 | surface 直接子项、`min-height: 244px` | 一致 |
| 空态高度 | 固定 248px，内容可能裁切 | 按内容测量并回写 | 一致 |

## 保留差异

- 媒体空态（图片/视频）仍保留 `.otv-media-stage` 包装与会话式容器查询图标尺寸，这是插件既有的比例适配实现，不影响空态内容完整显示。
- 插件中文提示词/试填项由本地化键提供，上游为内联文本文案。

## 验证

- `test/prompt-document.test.ts`：空文档回退到 `prompt`。
- `test/commands.test.ts`：展开旧节点数据写入 `prompt` 时重建陈旧文档；一致的 `promptDocument`（含素材引用）保持原样。
- `test/graph-flow-adapters.test.ts`：空态 prompt / audio 保留自动高度并暴露回调；有内容的 prompt 回到固定尺寸且不暴露回调。
- `test/content-node-card-bodies.dom.test.tsx`：陈旧空文档 + 有文字的脚本节点不再 frameless；提示词/音频空态作为 surface 直接子项并带 `min-height: 244px`。
- 既有 `content-node-surface`、`node-geometry`、`style-contract`、`canvas-alignment-contract` 通过。
