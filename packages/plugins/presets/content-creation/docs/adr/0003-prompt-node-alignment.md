# 0003 提示词节点（Prompt / Text）对齐上游 TextNode

- 状态：已接受
- 日期：2026-12-22
- 上游基准：`web/src/components/canvas/nodes/TextNode.tsx`、`workspace-panels.css`

## 背景

插件的 `prompt` 节点对应上游 `text` 节点。此前节点卡已改为空态 4 条 try + 非空内联 `textarea.otv-node-clean-textarea`，但「优化稿」用自建 `.otv-node-prompt-note` 小标签展示，参考素材条用 Tailwind 边框类，与上游 `.otv-node-output-note` 文本块合同不一致。

## 决策

1. **输出块**：`promptOptimization` 改用上游 `.otv-node-output-note` 结构渲染（标题 + 优化文本），替换 `.otv-node-prompt-note`。
2. **参考素材条**：保留为插件扩展（上游 text 节点没有引用条），改用 `.otv-node-inputs-strip` / `.otv-node-input-chip` 与 `--otv-border-subtle` / `--otv-text-xs` token，去掉 Tailwind 字面类。
3. **空态/内联编辑/宽度**：沿用既有实现——空态 `otv-media-empty otv-media-empty-rich otv-text-empty-rich` 4 条 try（自己编写内容 / 文生视频 / 图片反推提示词 / 文字生音乐），非空 `<textarea class="otv-node-clean-textarea" rows={5}>`，空态宽 292（`geometry.ts` `EMPTY_NODE_SIZES`）、内容宽 380。

## 与上游一致性

| 项目 | 修改前 | 修改后 | 上游一致 |
| --- | --- | --- | --- |
| 非空主体 | 内联 textarea | 不变 | 一致 |
| 空态 try 列表 | 4 条带图标行 | 不变 | 一致 |
| 优化稿/输出块 | `.otv-node-prompt-note` 胶囊 | `.otv-node-output-note` 文本块 | 一致（语义由 `outputText` 映射为 `promptOptimization`） |
| 参考素材条 | Tailwind 边框 | token 化的插件扩展条 | 位置为扩展，样式 token 一致 |

## 保留差异

- 插件没有上游 `outputText` 字段，输出块展示的是提示词优化稿。
- 上游 `script` 为独立节点，插件已在 ADR 0010（2026-12-23 修订）中新增 `script` 节点，不再把分镜脚本降级为 prompt。

## 验证

- `test/content-node-surface.test.tsx`：新增优化稿输出块用例；既有空态与内联编辑用例通过。
- `test/content-node-card-bodies.dom.test.tsx`：空/非空 prompt 的 frameless 与宽度行为通过。

## 2026-12-23 复核与落实

- 复用 2026-12-23 文案占位符扫描排查：Prompt 节点及共享文案未发现直出 `{{...}}` 或缺失键的残留。
- 复核后未新增视觉/控件差异；此前 ADR 0002/0012 的端口高亮、磁吸、工具条动态 offset、Dock 锚点同样作用于 Prompt 节点。
- 2026-12-23 样式统一（ADR 0018）：移除 `.otv-node-prompt-empty` 的 12px 内边距/固定高度覆盖，提示词空态改用上游 `align-left` 图标、`min-height: 244px` 与富空态 20/24 内边距，并接入空态自动测高。

